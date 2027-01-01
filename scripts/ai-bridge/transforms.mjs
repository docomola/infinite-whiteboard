/**
 * AI 共享纯转换函数（零依赖，浏览器与 Node 离线模式完全共用同一份实现）：
 *  - 模型输出提取：extractJson / extractMermaid / stripOuterCodeFence
 *  - 骨架清洗与箭头几何修正：normalizeSkeletonList
 *  - 脑图：parseOutlineTree / treeToMindMapData / mindMapDataToOutline / mergeMindMaps / findMindMapNodeByText
 *  - 笔记：upsertNote / extractNoteTitle
 */

let counter = 0;
function shortId(prefix = "m") {
  counter = (counter + 1) % 1296;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

// ---------------------------------------------------------------------------
// 文本提取与宽松解析
// ---------------------------------------------------------------------------

export function stripOuterCodeFence(text, lang = "") {
  const raw = String(text ?? "").trim();
  const m = raw.match(/^```([^\n`]*)\n([\s\S]*?)\n?```\s*$/);
  if (m) {
    const fenceLang = (m[1] || "").trim().toLowerCase();
    if (!lang || fenceLang === lang.toLowerCase() || fenceLang === "markdown" || fenceLang === "md" || fenceLang === "") {
      return m[2].trim();
    }
  }
  return raw;
}

export function extractJson(text) {
  const raw = stripOuterCodeFence(text).replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  const candidates = [raw];
  const firstObj = raw.indexOf("{");
  const lastObj = raw.lastIndexOf("}");
  if (firstObj >= 0 && lastObj > firstObj) {
    candidates.push(raw.slice(firstObj, lastObj + 1));
  }
  const firstArr = raw.indexOf("[");
  const lastArr = raw.lastIndexOf("]");
  if (firstArr >= 0 && lastArr > firstArr) {
    candidates.push(raw.slice(firstArr, lastArr + 1));
  }
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      // try trailing-comma cleanup
    }
    try {
      const cleaned = c
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
        .replace(/,\s*([}\]])/g, "$1");
      return JSON.parse(cleaned);
    } catch {
      // keep trying
    }
  }
  throw new Error("模型返回的内容无法解析为 JSON（已尝试剥离代码围栏与尾逗号）");
}

/**
 * 容错恢复被截断的骨架 JSON：模型输出超过长度上限（finish_reason=length）或中途断开时，
 * 逐个扫描 "elements" 数组里已经写完整的图元对象，丢弃尾部残缺项并重建 { summary, elements }。
 * 仅用于正常解析失败后的兜底恢复；返回 null 表示无法恢复（调用方应重试）。
 */
export function recoverTruncatedSkeletonJson(text) {
  const raw = String(text ?? "");
  if (!raw.trim()) {
    return null;
  }
  const keyMatch = raw.match(/"elements"\s*:\s*\[/);
  if (!keyMatch) {
    return null;
  }
  let summary = "";
  const sm = raw.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (sm) {
    try {
      summary = JSON.parse(`"${sm[1]}"`);
    } catch {
      summary = sm[1];
    }
  }
  const elements = [];
  let i = keyMatch.index + keyMatch[0].length;
  while (i < raw.length) {
    while (i < raw.length && raw[i] !== "{" && raw[i] !== "]") {
      i++;
    }
    if (i >= raw.length || raw[i] === "]") {
      break;
    }
    // 扫描一个花括号配对完整的对象（正确处理字符串与转义）
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let j = i; j < raw.length; j++) {
      const ch = raw[j];
      if (inStr) {
        if (esc) {
          esc = false;
        } else if (ch === "\\") {
          esc = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }
    if (end < 0) {
      break; // 尾部对象被截断，丢弃
    }
    const chunk = raw.slice(i, end + 1);
    i = end + 1;
    try {
      const cleaned = chunk
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
        .replace(/,\s*([}\]])/g, "$1");
      elements.push(JSON.parse(cleaned));
    } catch {
      // 跳过无法解析的单个图元，继续看后面
    }
  }
  return { summary, elements };
}

const MERMAID_HEAD_RE =
  /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|mindmap|journey|timeline|gitGraph|quadrantChart|xychart-beta|block-beta|C4Context)\b/;

export function extractMermaid(text) {
  const raw = String(text ?? "").trim();
  const fence = raw.match(/```(?:mermaid)?\s*\n([\s\S]*?)```/i);
  if (fence) {
    const inner = fence[1].trim();
    if (MERMAID_HEAD_RE.test(inner) || fence[0].toLowerCase().includes("mermaid")) {
      return inner;
    }
  }
  const lines = raw.split("\n");
  const idx = lines.findIndex((l) => MERMAID_HEAD_RE.test(l.trim()));
  if (idx >= 0) {
    return lines
      .slice(idx)
      .join("\n")
      .replace(/```\s*$/, "")
      .trim();
  }
  return raw;
}

// ---------------------------------------------------------------------------
// 骨架元素清洗（输出官方 convertToExcalidrawElements 可安全消费的骨架）
// ---------------------------------------------------------------------------

const SKELETON_TYPES = new Set(["rectangle", "ellipse", "diamond", "text", "arrow", "line"]);
const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|transparent|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\))$/i;

const clampNum = (v, def, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) {
    return def;
  }
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
};

const safeColor = (v, fallback) =>
  typeof v === "string" && COLOR_RE.test(v.trim()) ? v.trim() : fallback;

function normalizePointLike(v) {
  if (!v) {
    return { kind: "none" };
  }
  if (typeof v === "string") {
    return v.trim() ? { kind: "id", id: v.trim() } : { kind: "none" };
  }
  if (Array.isArray(v) && v.length >= 2) {
    const x = Number(v[0]);
    const y = Number(v[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return { kind: "point", x, y };
    }
    return { kind: "none" };
  }
  if (typeof v === "object") {
    if (typeof v.id === "string" && v.id.trim()) {
      return { kind: "id", id: v.id.trim() };
    }
    const x = Number(v.x);
    const y = Number(v.y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return { kind: "point", x, y };
    }
  }
  return { kind: "none" };
}

function centerOfNode(el) {
  return { cx: el.x + (el.width || 0) / 2, cy: el.y + (el.height || 0) / 2 };
}

/**
 * 把模型或 Agent 传入的骨架数组清洗成官方骨架：
 *  - 兼容 label: "文本" / label: {text} / text: "文本"（容器）
 *  - 兼容 from/to、字符串 id、坐标点 [x,y] / {x,y}
 *  - 预计算箭头 points，避免默认 100x100 斜箭头错位
 */
export function normalizeSkeletonList(input, opts = {}) {
  const maxCount = opts.maxCount || 300;
  const rawList = Array.isArray(input)
    ? input
    : Array.isArray(input?.elements)
    ? input.elements
    : Array.isArray(input?.shapes)
    ? input.shapes
    : [];
  if (!rawList.length) {
    throw new Error("骨架 elements 为空或不是数组");
  }

  const byLogicalId = new Map();
  const cleaned = [];

  for (const raw of rawList.slice(0, maxCount)) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const type = SKELETON_TYPES.has(raw.type) ? raw.type : null;
    if (!type) {
      continue;
    }
    const logicalId =
      typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : undefined;
    const x = clampNum(raw.x, 0, -100000, 100000);
    const y = clampNum(raw.y, 0, -100000, 100000);

    const common = { type, x, y };
    if (logicalId) {
      common.id = logicalId;
    }
    if (raw.strokeColor) {
      common.strokeColor = safeColor(raw.strokeColor, undefined);
    }
    if (raw.backgroundColor) {
      common.backgroundColor = safeColor(raw.backgroundColor, undefined);
    }
    if (raw.fillStyle && ["solid", "hachure", "cross-hatch"].includes(raw.fillStyle)) {
      common.fillStyle = raw.fillStyle;
    }
    if (raw.strokeWidth !== undefined) {
      common.strokeWidth = clampNum(raw.strokeWidth, 2, 1, 8);
    }
    if (raw.strokeStyle && ["solid", "dashed", "dotted"].includes(raw.strokeStyle)) {
      common.strokeStyle = raw.strokeStyle;
    }
    common.roughness = raw.roughness !== undefined ? clampNum(raw.roughness, 1, 0, 2) : (opts.roughness ?? 1);
    if (raw.opacity !== undefined) {
      common.opacity = clampNum(raw.opacity, 100, 0, 100);
    }
    const groupName = typeof raw.group === "string" && raw.group.trim() ? raw.group.trim() : null;

    if (type === "text") {
      const labelText =
        typeof raw.label === "string"
          ? raw.label
          : typeof raw.label?.text === "string"
          ? raw.label.text
          : undefined;
      common.text = String(labelText ?? raw.text ?? "文本").slice(0, 500);
      common.fontSize = clampNum(raw.fontSize ?? raw.label?.fontSize, 20, 10, 96);
      if (raw.textAlign && ["left", "center", "right"].includes(raw.textAlign)) {
        common.textAlign = raw.textAlign;
      }
      if (common.strokeColor === undefined) {
        delete common.strokeColor;
      }
    } else if (type === "line") {
      let pts = null;
      if (Array.isArray(raw.points) && raw.points.length >= 2) {
        const cleanedPts = raw.points
          .filter((p) => Array.isArray(p) && p.length >= 2)
          .map((p) => [clampNum(p[0], 0, -5000, 5000), clampNum(p[1], 0, -5000, 5000)]);
        if (cleanedPts.length >= 2) {
          pts = cleanedPts;
        }
      }
      if (pts) {
        // 折线：points 为相对起点 (x, y) 的连续折点，宽高按包围盒计算（支持多折点手绘线稿）
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const spanW = Math.max(...xs) - Math.min(...xs);
        const spanH = Math.max(...ys) - Math.min(...ys);
        common.points = pts;
        common.width = clampNum(spanW, 10, 10, 4000);
        common.height = clampNum(spanH, 0, 0, 4000);
      } else {
        common.width = clampNum(raw.width, 160, 10, 4000);
        common.height = clampNum(raw.height, 0, -4000, 4000);
      }
    } else if (type === "arrow") {
      common.endArrowhead = raw.endArrowhead !== undefined ? raw.endArrowhead : "arrow";
      if (raw.startArrowhead !== undefined) {
        common.startArrowhead = raw.startArrowhead;
      }
      const startRaw = raw.start ?? raw.from;
      const endRaw = raw.end ?? raw.to;
      const sInfo = normalizePointLike(startRaw);
      const eInfo = normalizePointLike(endRaw);

      let sx = x;
      let sy = y;
      let ex = x + clampNum(raw.width, 160, -4000, 4000);
      let ey = y + clampNum(raw.height, 0, -4000, 4000);

      if (sInfo.kind === "point") {
        sx = sInfo.x;
        sy = sInfo.y;
      } else if (sInfo.kind === "id" && byLogicalId.has(sInfo.id)) {
        const c = centerOfNode(byLogicalId.get(sInfo.id));
        sx = c.cx;
        sy = c.cy;
        common.start = { id: sInfo.id };
      }

      if (eInfo.kind === "point") {
        ex = eInfo.x;
        ey = eInfo.y;
      } else if (eInfo.kind === "id" && byLogicalId.has(eInfo.id)) {
        const c = centerOfNode(byLogicalId.get(eInfo.id));
        ex = c.cx;
        ey = c.cy;
        common.end = { id: eInfo.id };
      }

      // 若 id 在当前位置之后才定义（前向引用），延后二次回填
      common.__deferred = {
        sId: sInfo.kind === "id" && !byLogicalId.has(sInfo.id) ? sInfo.id : null,
        eId: eInfo.kind === "id" && !byLogicalId.has(eInfo.id) ? eInfo.id : null,
      };
      common.x = sx;
      common.y = sy;
      common.points = [
        [0, 0],
        [Math.abs(ex - sx) < 2 && Math.abs(ey - sy) < 2 ? 40 : ex - sx, ey - sy],
      ];
      const labelObj =
        typeof raw.label === "string"
          ? { text: raw.label }
          : raw.label && typeof raw.label.text === "string"
          ? { text: raw.label.text }
          : null;
      if (labelObj) {
        common.label = { ...labelObj, text: labelObj.text.slice(0, 200), fontSize: clampNum(raw.label?.fontSize, 16, 10, 48) };
      }
    } else {
      // rectangle / ellipse / diamond
      const hasLabel =
        raw.label || typeof raw.text === "string";
      common.width = clampNum(raw.width, 180, 20, 4000);
      common.height = clampNum(raw.height, 80, 20, 4000);
      if (hasLabel) {
        const labelText =
          typeof raw.label === "string"
            ? raw.label
            : typeof raw.label?.text === "string"
            ? raw.label.text
            : String(raw.text);
        common.label = {
          text: String(labelText).slice(0, 200),
          fontSize: clampNum(raw.fontSize ?? raw.label?.fontSize, 20, 10, 64),
        };
        if (raw.label?.color) {
          common.label.color = safeColor(raw.label.color, undefined);
          if (!common.label.color) {
            delete common.label.color;
          }
        }
      } else if (raw.width === undefined) {
        common.width = 180;
      }
      if (raw.roundness === false || raw.roundness === null || raw.sharp === true) {
        common.roundness = null;
      }
    }

    if (groupName) {
      common.groupIds = [groupName.replace(/[^\w-]/g, "_").slice(0, 40) || "g1"];
    }
    cleaned.push(common);
    if (logicalId && !byLogicalId.has(logicalId)) {
      byLogicalId.set(logicalId, common);
    }
  }

  // 二次处理箭头前向引用与最终坐标对齐
  for (const el of cleaned) {
    if (el.type !== "arrow") {
      continue;
    }
    const d = el.__deferred || {};
    if (d.sId && byLogicalId.has(d.sId)) {
      el.start = { id: d.sId };
      const c = centerOfNode(byLogicalId.get(d.sId));
      el.x = c.cx;
      el.y = c.cy;
    }
    if (d.eId && byLogicalId.has(d.eId)) {
      el.end = { id: d.eId };
    }
    if (el.start?.id && byLogicalId.has(el.start.id)) {
      const c = centerOfNode(byLogicalId.get(el.start.id));
      el.x = c.cx;
      el.y = c.cy;
    }
    let target = null;
    if (el.end?.id && byLogicalId.has(el.end.id)) {
      target = centerOfNode(byLogicalId.get(el.end.id));
    }
    if (target) {
      const dx = target.cx - el.x;
      const dy = target.cy - el.y;
      el.points = [
        [0, 0],
        [Math.abs(dx) < 2 && Math.abs(dy) < 2 ? 40 : dx, dy],
      ];
    }
    delete el.__deferred;
  }

  if (!cleaned.length) {
    throw new Error("骨架中没有可识别的合法图形（支持 rectangle/ellipse/diamond/text/arrow/line）");
  }
  return cleaned;
}

// ---------------------------------------------------------------------------
// 思维脑图转换（MindMapData 兼容结构，version=1）
// ---------------------------------------------------------------------------

const MAX_MM_NODES = 2000;

/** 把 Markdown 大纲（# 标题 + 缩进 - 列表）解析为嵌套树 { text, children } */
export function parseOutlineTree(markdown, fallbackRootText = "中心主题") {
  const src = String(markdown ?? "")
    .replace(/```[\s\S]*?```/g, "") // 去掉代码块，避免 # 注释被当成标题
    .replace(/\r\n?/g, "\n");
  const lines = src.split("\n");

  // 先收集列表缩进宽度以估算 unit（2 或 4）
  const indents = [];
  for (const line of lines) {
    const m = line.match(/^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/);
    if (m) {
      const w = m[1].replace(/\t/g, "  ").length;
      if (w > 0) {
        indents.push(w);
      }
    }
  }
  let unit = 2;
  if (indents.length) {
    const sorted = [...new Set(indents)].sort((a, b) => a - b);
    unit = sorted[0] >= 4 ? 4 : sorted[0];
  }

  const hasAnyHeading = lines.some((l) => /^\s{0,3}#{1,6}\s+\S/.test(l));
  const roots = [];
  const stack = []; // stack[d] = 深度 d 最近的节点
  let headingDepth = -1;
  let listMinIndent = null;

  const pushNode = (depth, text) => {
    const clean = String(text)
      .replace(/^[-*+]\s+/, "")
      .replace(/^\[([ xX])\]\s+/, "")
      .replace(/\*\*/g, "")
      .replace(/^`|`$/g, "")
      .trim()
      .slice(0, 500);
    if (!clean) {
      return;
    }
    const node = { text: clean, children: [] };
    const d = Math.max(0, Math.min(20, depth));
    if (d === 0 || stack.length === 0) {
      roots.push(node);
    } else {
      const parentIdx = Math.min(d - 1, stack.length - 1);
      stack[parentIdx].children.push(node);
    }
    stack.length = d;
    stack[d] = node;
  };

  for (const rawLine of lines) {
    if (!rawLine.trim()) {
      continue;
    }
    const heading = rawLine.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length; // 1..6
      headingDepth = level - 1;
      listMinIndent = null;
      pushNode(level - 1, heading[2]);
      continue;
    }
    const item = rawLine.match(/^(\s*)([-*+]|\d{1,9}[.)])\s+(.+)$/);
    if (item) {
      const indent = item[1].replace(/\t/g, "  ").length;
      if (listMinIndent === null || indent < listMinIndent) {
        listMinIndent = indent;
      }
      const base = headingDepth >= 0 ? headingDepth + 1 : 0;
      const rel = Math.max(0, Math.round((indent - listMinIndent) / unit));
      pushNode(base + rel, item[3]);
      continue;
    }
    // 其他非空文本（例如没写 # 的第一行主题，或引用行）。
    // 若文中存在 Markdown 标题，忽略第一个标题之前的引导语（如「好的，以下是脑图大纲：」），防止抢占根节点。
    const plain = rawLine.replace(/^\s*>\s?/, "").trim();
    if (plain && headingDepth < 0 && stack.length === 0 && roots.length === 0 && !hasAnyHeading) {
      pushNode(0, plain.replace(/^#+\s*/, ""));
      headingDepth = 0;
    }
  }

  let root;
  if (!roots.length) {
    root = { text: fallbackRootText || "中心主题", children: [] };
  } else if (roots.length === 1) {
    root = roots[0];
  } else {
    root = {
      text: roots[0].text,
      children: [...roots[0].children, ...roots.slice(1)],
    };
  }
  return root;
}

export function treeToMindMapData(tree, structure = "mindmap") {
  const struct = ["mindmap", "logic", "org"].includes(structure) ? structure : "mindmap";
  const nodes = {};
  let count = 0;

  const makeId = () => {
    let id = shortId("m");
    while (nodes[id]) {
      id = shortId("m");
    }
    return id;
  };

  const rootId = makeId();
  nodes[rootId] = {
    id: rootId,
    text: String(tree?.text ?? "中心主题").slice(0, 500) || "中心主题",
    children: [],
  };

  const addChildren = (parentId, children, depth) => {
    if (!Array.isArray(children)) {
      return;
    }
    children.forEach((child, idx) => {
      if (count >= MAX_MM_NODES || !child) {
        return;
      }
      const text =
        typeof child === "string"
          ? child
          : String(child.text ?? child.title ?? child.label ?? "子主题");
      const id = makeId();
      count++;
      const node = {
        id,
        text: text.slice(0, 500) || "子主题",
        children: [],
      };
      if (depth === 0) {
        // 一级分支循环分配 8 色索引
        node.color = idx % 8;
      } else if (typeof child.color === "number" && child.color >= 0 && child.color < 8) {
        node.color = Math.round(child.color);
      }
      nodes[id] = node;
      nodes[parentId].children.push(id);
      if (typeof child !== "string") {
        addChildren(id, child.children || child.items || [], depth + 1);
      }
    });
  };

  addChildren(rootId, tree?.children || [], 0);
  return { version: 1, rootId, nodes, structure: struct };
}

export function outlineToMindMapData(markdown, structure = "mindmap", fallbackRootText) {
  return treeToMindMapData(parseOutlineTree(markdown, fallbackRootText), structure);
}

export function mindMapDataToOutline(mm) {
  if (!mm || !mm.nodes || !mm.rootId || !mm.nodes[mm.rootId]) {
    return "";
  }
  const lines = [];
  const visited = new Set();
  const walk = (id, depth) => {
    if (visited.has(id)) {
      return;
    }
    visited.add(id);
    const node = mm.nodes[id];
    if (!node) {
      return;
    }
    if (depth === 0) {
      lines.push(`# ${node.text}`);
    } else {
      lines.push(`${"  ".repeat(depth - 1)}- ${node.text}`);
    }
    for (const childId of node.children || []) {
      walk(childId, depth + 1);
    }
  };
  walk(mm.rootId, 0);
  return lines.join("\n");
}

export function countMindMapNodes(mm) {
  if (!mm || !mm.nodes) {
    return 0;
  }
  let n = 0;
  const visited = new Set();
  const walk = (id) => {
    if (visited.has(id) || !mm.nodes[id]) {
      return;
    }
    visited.add(id);
    n++;
    for (const c of mm.nodes[id].children || []) {
      walk(c);
    }
  };
  walk(mm.rootId);
  return n;
}

export function findMindMapNodeByText(mm, text) {
  if (!mm || !text) {
    return null;
  }
  const target = String(text).trim().toLowerCase();
  const found = Object.values(mm.nodes || {}).find(
    (n) => n && String(n.text).trim().toLowerCase() === target,
  );
  return found ? found.id : null;
}

/** 合并两个脑图数据（深拷贝 addition 子树并重新分配 id，避免冲突） */
export function mergeMindMaps(base, addition, targetParentId = null) {
  if (!base || !base.nodes) {
    return addition;
  }
  const result = JSON.parse(JSON.stringify(base));
  const additionData = JSON.parse(JSON.stringify(addition));
  const parentId =
    targetParentId && result.nodes[targetParentId]
      ? targetParentId
      : result.rootId;

  const idMap = new Map();
  const cloneNode = (oldId, depth) => {
    const src = additionData.nodes[oldId];
    if (!src) {
      return null;
    }
    let newId = shortId("m");
    while (result.nodes[newId]) {
      newId = shortId("m");
    }
    idMap.set(oldId, newId);
    const node = {
      id: newId,
      text: src.text,
      children: [],
    };
    if (src.color !== undefined && src.color !== null) {
      node.color = src.color;
    } else if (depth === 1) {
      node.color = result.nodes[parentId].children.length % 8;
    }
    result.nodes[newId] = node;
    for (const cid of src.children || []) {
      const childNewId = cloneNode(cid, depth + 1);
      if (childNewId) {
        node.children.push(childNewId);
      }
    }
    return newId;
  };

  const sameRoot =
    additionData.nodes[additionData.rootId]?.text === result.nodes[parentId]?.text;
  const sourceChildren = sameRoot
    ? additionData.nodes[additionData.rootId].children || []
    : [additionData.rootId];

  sourceChildren.forEach((cid) => {
    const newId = cloneNode(cid, 1);
    if (newId) {
      result.nodes[parentId].children.push(newId);
    }
  });
  if (result.structure !== additionData.structure && base.structure) {
    result.structure = base.structure;
  }
  return result;
}

// ---------------------------------------------------------------------------
// 笔记工具函数
// ---------------------------------------------------------------------------

function noteNewId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function extractNoteTitle(markdown, fallback = "未命名笔记") {
  const lines = String(markdown ?? "").replace(/```[\s\S]*?```/g, "").split("\n");
  for (const line of lines) {
    const t = line
      .replace(/^\s*#{1,6}\s+/, "")
      .replace(/^\s*[-*+>]\s+/, "")
      .replace(/\*\*/g, "")
      .replace(/`/g, "")
      .trim();
    if (t) {
      return t.slice(0, 60);
    }
  }
  return fallback;
}

export function emptyNotebook() {
  return { version: 2, folders: [], notes: [], activeNoteId: null };
}

/**
 * 新建或更新一篇笔记（纯函数，返回新的 NotebookData，不修改入参）。
 */
export function upsertNote(notebookRaw, options = {}) {
  const base = notebookRaw && Array.isArray(notebookRaw.notes) && Array.isArray(notebookRaw.folders)
    ? JSON.parse(JSON.stringify(notebookRaw))
    : emptyNotebook();

  const folders = base.folders;
  let notes = base.notes;
  const markdown = String(options.markdown ?? "").slice(0, 200000);

  // 定位目标分组
  let folderId = null;
  if (options.folderId && folders.some((f) => f.id === options.folderId)) {
    folderId = options.folderId;
  } else if (options.folderTitle && String(options.folderTitle).trim()) {
    const title = String(options.folderTitle).trim().slice(0, 60);
    let folder = folders.find((f) => f.title.toLowerCase() === title.toLowerCase());
    if (!folder) {
      folder = { id: noteNewId("f"), title, emoji: options.folderEmoji || "📒", collapsed: false };
      folders.push(folder);
    }
    folderId = folder.id;
  } else if (!notebookRaw || !folders.length) {
    const folder = { id: noteNewId("f"), title: "记事板", emoji: "📒", collapsed: false };
    folders.push(folder);
    folderId = folder.id;
  }

  // 查找要更新的笔记
  const action = options.action || (options.noteId ? "rewrite" : "create");
  let targetNote = null;
  if (action !== "create") {
    const wantedId = options.noteId || base.activeNoteId;
    if (wantedId) {
      targetNote = notes.find((n) => n.id === wantedId) || null;
    }
    if (!targetNote && !options.noteId && notes.length === 1) {
      targetNote = notes[0];
    }
  } else if (options.noteId) {
    targetNote = notes.find((n) => n.id === options.noteId) || null;
  }

  const title =
    options.title && String(options.title).trim()
      ? String(options.title).trim().slice(0, 120)
      : targetNote && targetNote.title
      ? targetNote.title
      : extractNoteTitle(markdown);

  if (targetNote) {
    targetNote.title = title;
    targetNote.markdown = markdown;
    if (options.emoji) {
      targetNote.emoji = String(options.emoji).slice(0, 8);
    }
    if (folderId !== null) {
      targetNote.folderId = folderId;
    }
    return {
      notebook: { version: 2, folders, notes, activeNoteId: targetNote.id },
      noteId: targetNote.id,
      title,
      created: false,
      action: "updated",
    };
  }

  const note = {
    id: noteNewId("n"),
    folderId,
    title,
    emoji: options.emoji ? String(options.emoji).slice(0, 8) : "📝",
    markdown,
  };
  notes = [note, ...notes].slice(0, 300);
  return {
    notebook: { version: 2, folders, notes, activeNoteId: note.id },
    noteId: note.id,
    title,
    created: true,
    action: "created",
  };
}

// ---------------------------------------------------------------------------
// 颜色对比度自适应（深色/浅色画布通用，绝不修改已有高对比度颜色与显式彩色）
// ---------------------------------------------------------------------------

function parseCssColor(input) {
  if (typeof input !== "string") {
    return null;
  }
  const s = input.trim().toLowerCase();
  if (!s || s === "transparent" || s === "none") {
    return null;
  }
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a };
    }
    return null;
  }
  const m = s.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (!m) {
    return null;
  }
  return {
    r: Number(m[1]),
    g: Number(m[2]),
    b: Number(m[3]),
    a: m[4] !== undefined ? Number(m[4]) : 1,
  };
}

function relativeLuminance(rgb) {
  const f = (v) => {
    const c = Math.min(255, Math.max(0, v)) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(rgb.r) + 0.7152 * f(rgb.g) + 0.0722 * f(rgb.b);
}

function contrastRatioColor(c1, c2) {
  const a = typeof c1 === "string" ? parseCssColor(c1) : c1;
  const b = typeof c2 === "string" ? parseCssColor(c2) : c2;
  if (!a || !b) {
    return Infinity; // 无法解析的颜色（如 CSS 命名色）保持原样不干预
  }
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function bestNeutralOn(bg) {
  const light = { r: 0xec, g: 0xec, b: 0xf1 };
  return contrastRatioColor(light, bg) >= contrastRatioColor("#1e1e1e", bg) ? "#ececf1" : "#1e1e1e";
}

function isOpaqueFill(color) {
  if (!color || color === "transparent" || color === "none") {
    return false;
  }
  const p = parseCssColor(color);
  return !!p && p.a >= 0.5;
}

/**
 * 按项目定制渲染规则（packages/excalidraw/renderer/helpers.ts）计算画布实际显示底色：
 * 深色主题且存储底色为默认纯白（#ffffff/#fff）时，屏幕实际涂成 #15151a（元素颜色不反转）；
 * 其余情况返回存储的 viewBackgroundColor。
 */
export function resolveEffectiveCanvasBackground(viewBackgroundColor, theme) {
  const bg = String(viewBackgroundColor || "#ffffff").trim() || "#ffffff";
  const lower = bg.toLowerCase();
  const isDefaultWhite = lower === "#ffffff" || lower === "#fff";
  return theme === "dark" && isDefaultWhite ? "#15151a" : bg;
}

/**
 * 让 AI 生成的一批新元素在目标画布背景色上保持可读：
 * - 箭头/透明底图形描边与画布背景对比度 < 2.2 / 2.0 时换成高对比中性色（深色底 #ececf1、浅色底 #1e1e1e）；
 * - 独立文字与箭头文字按画布底色判断，绑定在带实色填充容器内的文字按容器填充色判断（对比度阈值 3.0）；
 * - 已是高对比度颜色、彩色强调色（如 #1971c2 / #74c0fc）与非 hex/rgb 写法一律保持不变；函数幂等。
 */
export function adaptElementsForBackground(elements, backgroundColor = "#ffffff") {
  if (!Array.isArray(elements) || !elements.length) {
    return Array.isArray(elements) ? elements : [];
  }
  const bg = parseCssColor(backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
  const byId = new Map();
  for (const el of elements) {
    if (el && el.id) {
      byId.set(el.id, el);
    }
  }
  return elements.map((el) => {
    if (!el || typeof el !== "object") {
      return el;
    }
    const stroke = el.strokeColor || "#1e1e1e";
    if (el.type === "text") {
      const container = el.containerId ? byId.get(el.containerId) : null;
      const backdrop = container && isOpaqueFill(container.backgroundColor) ? container.backgroundColor : bg;
      if (contrastRatioColor(stroke, backdrop) < 3) {
        return { ...el, strokeColor: bestNeutralOn(backdrop) };
      }
      return el;
    }
    if (el.type === "arrow" || el.type === "line") {
      if (contrastRatioColor(stroke, bg) < 2.2) {
        return { ...el, strokeColor: bestNeutralOn(bg) };
      }
      return el;
    }
    if (!isOpaqueFill(el.backgroundColor)) {
      if (contrastRatioColor(stroke, bg) < 2) {
        return { ...el, strokeColor: bestNeutralOn(bg) };
      }
    } else if (contrastRatioColor(stroke, el.backgroundColor) < 1.4) {
      return { ...el, strokeColor: bestNeutralOn(el.backgroundColor) };
    }
    return el;
  });
}
