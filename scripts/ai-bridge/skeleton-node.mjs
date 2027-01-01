/**
 * 纯 Node 环境下的骨架元素构造器（离线文件模式与无浏览器 Mermaid 兜底使用）。
 * 在线实时模式下前端优先使用官方 convertToExcalidrawElements 与 parseMermaidToExcalidraw，
 * 这里生成的元素字段齐全，同样能被浏览器 restoreElements 正常加载与编辑。
 */

import { normalizeSkeletonList } from "./transforms.mjs";

const randomInt = () => Math.floor(Math.random() * 2_000_000_000) + 1;

function rid() {
  return (
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 8)
  );
}

function estimateTextSize(text, fontSize = 20) {
  const lines = String(text || " ").split("\n");
  let maxUnits = 1;
  for (const line of lines) {
    let units = 0;
    for (const ch of line) {
      units += ch.charCodeAt(0) > 255 ? 1 : 0.56;
    }
    maxUnits = Math.max(maxUnits, units);
  }
  return {
    width: Math.max(fontSize, Math.ceil(maxUnits * fontSize + 4)),
    height: Math.ceil(lines.length * fontSize * 1.25),
  };
}

function baseElement(type, props) {
  const now = Date.now();
  return {
    id: rid(),
    type,
    x: 0,
    y: 0,
    width: 100,
    height: 60,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: null,
    roundness: { type: type === "arrow" || type === "line" ? 2 : 3 },
    seed: randomInt(),
    version: 1,
    versionNonce: randomInt(),
    isDeleted: false,
    boundElements: null,
    updated: now,
    created: now,
    link: null,
    locked: false,
    ...props,
  };
}

/**
 * 把清洗后的骨架数组转换为完整 Excalidraw 元素（含 label 绑定文字与箭头绑定）。
 * @returns {{ elements: any[], files: Record<string, any> }}
 */
export function buildElementsFromSkeletonOffline(rawSkeletons) {
  const skeletons = normalizeSkeletonList(rawSkeletons);
  const byLogicalId = new Map();
  const idToElement = new Map();
  const out = [];

  // 第一遍：非箭头元素（含文字）
  for (const sk of skeletons) {
    if (sk.type === "arrow" || sk.type === "line") {
      continue;
    }
    if (sk.type === "text") {
      const fontSize = sk.fontSize || 20;
      const size = estimateTextSize(sk.text, fontSize);
      const el = baseElement("text", {
        ...sk,
        width: size.width,
        height: size.height,
        fontSize,
        fontFamily: sk.fontFamily || 5,
        textAlign: sk.textAlign || "left",
        verticalAlign: "top",
        containerId: null,
        originalText: sk.text,
        autoResize: true,
        lineHeight: 1.25,
        strokeColor: sk.strokeColor || "#1e1e1e",
      });
      out.push(el);
      idToElement.set(el.id, el);
      if (sk.id) {
        byLogicalId.set(sk.id, el);
      }
      continue;
    }

    const el = baseElement(sk.type, {
      x: sk.x,
      y: sk.y,
      width: sk.width,
      height: sk.height,
      strokeColor: sk.strokeColor || "#1e1e1e",
      backgroundColor: sk.backgroundColor || "transparent",
      fillStyle: sk.fillStyle || "solid",
      strokeWidth: sk.strokeWidth || 2,
      strokeStyle: sk.strokeStyle || "solid",
      roughness: sk.roughness ?? 1,
      opacity: sk.opacity ?? 100,
      groupIds: sk.groupIds || [],
      roundness: sk.roundness === null ? null : { type: 3 },
      boundElements: [],
    });
    out.push(el);
    idToElement.set(el.id, el);
    if (sk.id) {
      byLogicalId.set(sk.id, el);
    }

    if (sk.label?.text) {
      const fontSize = sk.label.fontSize || 20;
      const size = estimateTextSize(sk.label.text, fontSize);
      const textEl = baseElement("text", {
        x: el.x + el.width / 2 - size.width / 2,
        y: el.y + el.height / 2 - size.height / 2,
        width: size.width,
        height: size.height,
        text: sk.label.text,
        fontSize,
        fontFamily: 5,
        textAlign: "center",
        verticalAlign: "middle",
        containerId: el.id,
        originalText: sk.label.text,
        autoResize: true,
        lineHeight: 1.25,
        strokeColor: sk.label.color || el.strokeColor || "#1e1e1e",
      });
      out.push(textEl);
      el.boundElements.push({ id: textEl.id, type: "text" });
    }
  }

  // 第二遍：箭头与线
  for (const sk of skeletons) {
    if (sk.type !== "arrow" && sk.type !== "line") {
      continue;
    }
    const sId = sk.start?.id;
    const eId = sk.end?.id;
    const sEl = sId ? byLogicalId.get(sId) : null;
    const eEl = eId ? byLogicalId.get(eId) : null;
    let sx = sEl ? sEl.x + sEl.width / 2 : sk.x;
    let sy = sEl ? sEl.y + sEl.height / 2 : sk.y;
    const dx = eEl ? eEl.x + eEl.width / 2 - sx : sk.points?.[1]?.[0] ?? sk.width ?? 160;
    const dy = eEl ? eEl.y + eEl.height / 2 - sy : sk.points?.[1]?.[1] ?? sk.height ?? 0;
    let points = [[0, 0], [dx, dy]];
    let width = Math.abs(dx);
    let height = Math.abs(dy);
    // 折线（自由多折点，线稿插画通道常用）：points 为相对起点的连续偏移，按其包围盒定宽高
    if (
      sk.type === "line" &&
      !sEl &&
      !eEl &&
      Array.isArray(sk.points) &&
      sk.points.length > 2
    ) {
      const pts = sk.points.map((p) => [Number(p?.[0]) || 0, Number(p?.[1]) || 0]);
      const minX = Math.min(0, ...pts.map((p) => p[0]));
      const minY = Math.min(0, ...pts.map((p) => p[1]));
      const maxX = Math.max(0, ...pts.map((p) => p[0]));
      const maxY = Math.max(0, ...pts.map((p) => p[1]));
      points = pts.map(([px, py]) => [px - minX, py - minY]);
      sx += minX;
      sy += minY;
      width = Math.max(maxX - minX, 1);
      height = Math.max(maxY - minY, 1);
    }

    const el = baseElement(sk.type, {
      x: sx,
      y: sy,
      width,
      height,
      points,
      strokeColor: sk.strokeColor || "#1e1e1e",
      strokeWidth: sk.strokeWidth || 2,
      strokeStyle: sk.strokeStyle || "solid",
      roughness: sk.roughness ?? 1,
      opacity: sk.opacity ?? 100,
      groupIds: sk.groupIds || [],
      startArrowhead: sk.startArrowhead ?? null,
      endArrowhead: sk.type === "arrow" ? sk.endArrowhead ?? "arrow" : null,
      startBinding: sEl ? { elementId: sEl.id, focus: 0, gap: 4 } : null,
      endBinding: eEl ? { elementId: eEl.id, focus: 0, gap: 4 } : null,
      lastCommittedPoint: null,
      boundElements: [],
    });
    if (sEl) {
      sEl.boundElements = sEl.boundElements || [];
      sEl.boundElements.push({ id: el.id, type: "arrow" });
    }
    if (eEl) {
      eEl.boundElements = eEl.boundElements || [];
      eEl.boundElements.push({ id: el.id, type: "arrow" });
    }
    out.push(el);
    if (sk.label?.text) {
      const fontSize = sk.label.fontSize || 16;
      const size = estimateTextSize(sk.label.text, fontSize);
      const midX = sx + dx / 2 - size.width / 2;
      const midY = sy + dy / 2 - size.height / 2;
      const textEl = baseElement("text", {
        x: midX,
        y: midY,
        width: size.width,
        height: size.height,
        text: sk.label.text,
        fontSize,
        fontFamily: 5,
        textAlign: "center",
        verticalAlign: "middle",
        containerId: el.id,
        originalText: sk.label.text,
        autoResize: true,
        lineHeight: 1.25,
        strokeColor: sk.label.color || "#1e1e1e",
      });
      out.push(textEl);
      el.boundElements.push({ id: textEl.id, type: "text" });
    }
  }

  return { elements: out, files: {} };
}

/**
 * 无浏览器时的简易 Mermaid flowchart 解析兜底（支持 flowchart/graph TD|LR|TB|RL + 常用节点/连线语法）。
 * 复杂图（时序图等）在无在线浏览器时抛出明确错误提示打开白板页面。
 */
export function parseSimpleFlowchartOffline(code) {
  const text = String(code || "").trim();
  const firstLine = text.split("\n")[0] || "";
  if (!/^\s*(flowchart|graph)\b/i.test(firstLine)) {
    throw new Error(
      "当前没有打开的浏览器画布，离线模式暂不支持该 Mermaid 图类型（请打开白板页面后重试，浏览器在线时可完整支持时序图/ER图等全部类型）",
    );
  }
  const dirMatch = firstLine.match(/\b(TD|TB|LR|RL|BT)\b/i);
  const dir = (dirMatch ? dirMatch[1] : "TD").toUpperCase();
  const horizontal = dir === "LR" || dir === "RL";

  const nodes = new Map(); // id -> { id, label, shape }
  const edges = []; // { from, to, label }
  const order = [];

  const ensureNode = (rawToken) => {
    const token = rawToken.trim().replace(/;$/, "");
    if (!token) {
      return null;
    }
    const m = token.match(
      /^([\w\u4e00-\u9fa5-]+)(?:\[([^\]]*)\]|\{([^}]*)\}|\(\(([^)]*)\)\)|\(([^)]*)\))?$/,
    );
    if (m) {
      const id = m[1];
      const labelRaw = m[2] ?? m[3] ?? m[4] ?? m[5] ?? "";
      const label = labelRaw.replace(/^["']|["']$/g, "").replace(/<br\s*\/?>/gi, "\n");
      const shape = m[3] !== undefined ? "diamond" : m[4] !== undefined ? "ellipse" : "rectangle";
      if (!nodes.has(id)) {
        nodes.set(id, { id, label: label || id, shape });
        order.push(id);
      } else if (label) {
        nodes.get(id).label = label;
        nodes.get(id).shape = shape;
      }
      return id;
    }
    const id = token.replace(/[^\w\u4e00-\u9fa5-]/g, "");
    if (!id) {
      return null;
    }
    if (!nodes.has(id)) {
      nodes.set(id, { id, label: id, shape: "rectangle" });
      order.push(id);
    }
    return id;
  };

  for (const rawLine of text.split("\n").slice(1)) {
    const line = rawLine.replace(/%%.*$/, "").trim();
    if (
      !line ||
      /^subgraph\b/i.test(line) ||
      line === "end" ||
      /^classDef\b|^class\b|^style\b|^linkStyle\b/i.test(line)
    ) {
      continue;
    }
    const normalized = line.replace(/--\s+([^>-][^>]*?)\s+-->/g, "-->|$1|");
    const tokens = normalized
      .split(/(-->|-\.->|==>|---|---|==)/g)
      .map((s) => s.trim())
      .filter((s) => s && !/^(?:-->|[-.=]{3,}|==>)$/.test(s));
    let prev = null;
    let pendingLabel = "";
    for (const tok of tokens) {
      const pipe = tok.match(/^\|([^|]+)\|\s*([\s\S]*)$/);
      if (pipe) {
        pendingLabel = pipe[1];
        if (pipe[2].trim()) {
          const nid = ensureNode(pipe[2]);
          if (nid && prev) {
            edges.push({ from: prev, to: nid, label: pendingLabel });
          }
          prev = nid || prev;
        }
        continue;
      }
      const nid = ensureNode(tok);
      if (nid) {
        if (prev && prev !== nid) {
          edges.push({ from: prev, to: nid, label: pendingLabel });
        }
        prev = nid;
      }
      pendingLabel = "";
    }
  }

  if (!order.length) {
    throw new Error("未能从该 Mermaid 代码中解析出节点，请在浏览器在线时重试");
  }

  // BFS 分层布局
  const adj = new Map(order.map((id) => [id, []]));
  for (const e of edges) {
    if (adj.has(e.from) && !adj.get(e.from).includes(e.to)) {
      adj.get(e.from).push(e.to);
    }
  }
  const indeg = new Map(order.map((id) => [id, 0]));
  for (const e of edges) {
    indeg.set(e.to, (indeg.get(e.to) || 0) + 1);
  }
  let roots = order.filter((id) => (indeg.get(id) || 0) === 0);
  if (!roots.length) {
    roots = [order[0]];
  }
  const layer = new Map(roots.map((id) => [id, 0]));
  const queue = [...roots];
  const seen = new Set(queue);
  while (queue.length) {
    const cur = queue.shift();
    for (const nxt of adj.get(cur) || []) {
      if ((layer.get(nxt) ?? 0) < (layer.get(cur) ?? 0) + 1) {
        layer.set(nxt, (layer.get(cur) ?? 0) + 1);
      }
      if (!seen.has(nxt)) {
        seen.add(nxt);
        queue.push(nxt);
      }
    }
  }
  order.forEach((id) => {
    if (!layer.has(id)) {
      layer.set(id, 0);
    }
  });
  const layers = new Map();
  for (const id of order) {
    const l = layer.get(id);
    if (!layers.has(l)) {
      layers.set(l, []);
    }
    layers.get(l).push(id);
  }

  const skeletons = [];
  for (const [l, ids] of [...layers.entries()].sort((a, b) => a[0] - b[0])) {
    ids.forEach((id, idx) => {
      const n = nodes.get(id);
      const w = n.shape === "diamond" ? 200 : 180;
      const h = n.shape === "diamond" ? 100 : 72;
      const x = horizontal ? l * 270 : idx * 250 - ((ids.length - 1) * 250) / 2;
      const y = horizontal ? idx * 130 - ((ids.length - 1) * 130) / 2 : l * 150;
      skeletons.push({
        id: n.id,
        type: n.shape === "ellipse" ? "ellipse" : n.shape,
        x,
        y,
        width: w,
        height: h,
        label: { text: n.label, fontSize: 18 },
      });
    });
  }
  for (const e of edges) {
    skeletons.push({
      type: "arrow",
      start: { id: e.from },
      end: { id: e.to },
      ...(e.label ? { label: { text: e.label, fontSize: 14 } } : {}),
    });
  }
  return buildElementsFromSkeletonOffline(skeletons);
}
