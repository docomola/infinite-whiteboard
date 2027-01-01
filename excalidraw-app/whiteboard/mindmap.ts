/**
 * 万象工坊：思维脑图模式的数据模型、树操作与自动布局（纯函数，无 React 依赖）。
 *
 * 数据结构是一棵扁平的树：
 *   { rootId, nodes: { [id]: { id, text, children: [id], collapsed?, color? } }, structure }
 * 这样既方便持久化到云端文档（随页面一起保存），也方便撤销 / 重做时整体快照。
 */

export type MindMapStructure = "mindmap" | "logic" | "org";

export interface MindMapNode {
  id: string;
  text: string;
  children: string[];
  collapsed?: boolean;
  /** 分支颜色索引（BRANCH_COLORS），作用于该节点及其后代 */
  color?: number | null;
}

export interface MindMapData {
  version: number;
  rootId: string;
  nodes: Record<string, MindMapNode>;
  structure: MindMapStructure;
}

/** 内部剪贴板用的子树结构（不含 id，粘贴时重新生成） */
export interface MindMapClipboardNode {
  text: string;
  color?: number | null;
  collapsed?: boolean;
  children: MindMapClipboardNode[];
}

export const MINDMAP_VERSION = 1;
export const DEFAULT_ROOT_TEXT = "中心主题";
export const DEFAULT_NODE_TEXT = "子主题";
export const MAX_NODE_TEXT = 500;

export const STRUCTURES: {
  id: MindMapStructure;
  label: string;
  title: string;
}[] = [
  { id: "mindmap", label: "思维导图", title: "中心主题向左右两侧发散" },
  { id: "logic", label: "逻辑图", title: "从左到右单向展开" },
  { id: "org", label: "组织图", title: "自上而下层级展开" },
];

export interface BranchColor {
  key: string;
  label: string;
  main: string;
}

/** 一级主题 / 分支使用的配色（白字对比度足够） */
export const BRANCH_COLORS: BranchColor[] = [
  { key: "indigo", label: "靛蓝", main: "#4c6ef5" },
  { key: "teal", label: "青绿", main: "#0ca678" },
  { key: "orange", label: "橙色", main: "#e8590c" },
  { key: "rose", label: "玫红", main: "#e64980" },
  { key: "blue", label: "天蓝", main: "#1c7ed6" },
  { key: "violet", label: "紫罗兰", main: "#7048e8" },
  { key: "green", label: "草绿", main: "#2f9e44" },
  { key: "cyan", label: "青蓝", main: "#0c8599" },
];

const STRUCTURE_IDS: MindMapStructure[] = ["mindmap", "logic", "org"];

let idCounter = 0;

function genNodeId(existing?: Record<string, MindMapNode>): string {
  let id = "";
  do {
    idCounter++;
    id = `m${idCounter.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  } while (existing && existing[id]);
  return id;
}

// ---------------------------------------------------------------------------
// 基础构造 / 规范化
// ---------------------------------------------------------------------------

export function createDefaultMindMap(
  rootText: string = DEFAULT_ROOT_TEXT,
): MindMapData {
  const rootId = genNodeId();
  return {
    version: MINDMAP_VERSION,
    rootId,
    nodes: { [rootId]: { id: rootId, text: rootText, children: [] } },
    structure: "mindmap",
  };
}

/** 把云端 / 草稿里读出来的任意数据修复成合法的脑图数据（去掉孤儿、环、重复子节点） */
export function normalizeMindMap(raw: any): MindMapData | null {
  if (
    !raw ||
    typeof raw !== "object" ||
    !raw.nodes ||
    typeof raw.nodes !== "object" ||
    Array.isArray(raw.nodes)
  ) {
    return null;
  }
  const rawNodes = raw.nodes as Record<string, any>;
  const keys = Object.keys(rawNodes).filter(
    (k) => rawNodes[k] && typeof rawNodes[k] === "object",
  );
  if (!keys.length) {
    return null;
  }
  const rootId =
    typeof raw.rootId === "string" && rawNodes[raw.rootId]
      ? raw.rootId
      : keys[0];
  const structure: MindMapStructure = STRUCTURE_IDS.includes(raw.structure)
    ? raw.structure
    : "mindmap";
  const clean: Record<string, MindMapNode> = {};
  const assigned = new Set<string>([rootId]);

  const visit = (id: string) => {
    const src = rawNodes[id];
    if (!src) {
      return;
    }
    let text = typeof src.text === "string" ? src.text.slice(0, MAX_NODE_TEXT) : "";
    text = text.replace(/\r\n?/g, "\n");
    if (!text.trim()) {
      text = id === rootId ? DEFAULT_ROOT_TEXT : DEFAULT_NODE_TEXT;
    }
    const node: MindMapNode = { id, text, children: [] };
    if (src.collapsed === true) {
      node.collapsed = true;
    }
    if (typeof src.color === "number" && isFinite(src.color)) {
      const len = BRANCH_COLORS.length;
      node.color = ((Math.round(src.color) % len) + len) % len;
    }
    clean[id] = node;
    const rawChildren: unknown[] = Array.isArray(src.children) ? src.children : [];
    for (const cid of rawChildren) {
      if (
        typeof cid !== "string" ||
        cid === id ||
        !rawNodes[cid] ||
        assigned.has(cid)
      ) {
        continue;
      }
      assigned.add(cid);
      visit(cid);
      if (clean[cid]) {
        node.children.push(cid);
      }
    }
  };
  visit(rootId);
  if (!clean[rootId]) {
    return null;
  }
  return { version: MINDMAP_VERSION, rootId, nodes: clean, structure };
}

function withNodes(
  data: MindMapData,
  nodes: Record<string, MindMapNode>,
): MindMapData {
  return { ...data, nodes };
}

// ---------------------------------------------------------------------------
// 树查询
// ---------------------------------------------------------------------------

export function getParentId(data: MindMapData, id: string): string | null {
  if (id === data.rootId) {
    return null;
  }
  for (const node of Object.values(data.nodes)) {
    if (node.children.includes(id)) {
      return node.id;
    }
  }
  return null;
}

export function isDescendant(
  data: MindMapData,
  ancestorId: string,
  nodeId: string,
): boolean {
  if (ancestorId === nodeId) {
    return true;
  }
  let cur: string | null = getParentId(data, nodeId);
  let guard = 0;
  while (cur && guard++ < 10000) {
    if (cur === ancestorId) {
      return true;
    }
    cur = getParentId(data, cur);
  }
  return false;
}

/** 统计某个节点下面所有后代数量（含被折叠隐藏的） */
export function countDescendants(data: MindMapData, id: string): number {
  const node = data.nodes[id];
  if (!node) {
    return 0;
  }
  let total = 0;
  const seen = new Set<string>([id]);
  const walk = (nid: string) => {
    const n = data.nodes[nid];
    if (!n) {
      return;
    }
    for (const cid of n.children) {
      if (seen.has(cid) || !data.nodes[cid]) {
        continue;
      }
      seen.add(cid);
      total++;
      walk(cid);
    }
  };
  walk(id);
  return total;
}

/** 深度优先的可见节点顺序（折叠的分支不展开） */
export function getVisibleNodeIds(data: MindMapData): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    const n = data.nodes[id];
    if (!n || seen.has(id)) {
      return;
    }
    seen.add(id);
    out.push(id);
    if (n.collapsed) {
      return;
    }
    for (const cid of n.children) {
      walk(cid);
    }
  };
  walk(data.rootId);
  return out;
}

/** 向上的「一级主题」祖先（中心主题返回 null） */
export function getTopBranchAncestor(
  data: MindMapData,
  id: string,
): string | null {
  if (!data.nodes[id] || id === data.rootId) {
    return null;
  }
  let cur = id;
  let parent = getParentId(data, cur);
  let guard = 0;
  while (parent && parent !== data.rootId && guard++ < 10000) {
    cur = parent;
    parent = getParentId(data, cur);
  }
  return parent === data.rootId ? cur : null;
}

// ---------------------------------------------------------------------------
// 树编辑（全部返回新对象，不修改入参）
// ---------------------------------------------------------------------------

export function addChild(
  data: MindMapData,
  parentId: string,
  text: string = DEFAULT_NODE_TEXT,
): { data: MindMapData; id: string } | null {
  const parent = data.nodes[parentId];
  if (!parent) {
    return null;
  }
  const id = genNodeId(data.nodes);
  const nextParent: MindMapNode = {
    ...parent,
    children: [...parent.children, id],
  };
  delete nextParent.collapsed;
  const nodes = {
    ...data.nodes,
    [parentId]: nextParent,
    [id]: { id, text, children: [] } as MindMapNode,
  };
  return { data: withNodes(data, nodes), id };
}

export function addSibling(
  data: MindMapData,
  nodeId: string,
  text: string = DEFAULT_NODE_TEXT,
): { data: MindMapData; id: string } | null {
  const node = data.nodes[nodeId];
  if (!node) {
    return null;
  }
  const parentId = getParentId(data, nodeId);
  if (!parentId) {
    return addChild(data, nodeId, text);
  }
  const parent = data.nodes[parentId];
  const id = genNodeId(data.nodes);
  const children = [...parent.children];
  const idx = children.indexOf(nodeId);
  children.splice(idx < 0 ? children.length : idx + 1, 0, id);
  const nodes = {
    ...data.nodes,
    [parentId]: { ...parent, children },
    [id]: { id, text, children: [] } as MindMapNode,
  };
  return { data: withNodes(data, nodes), id };
}

export function setNodeText(
  data: MindMapData,
  id: string,
  rawText: string,
): MindMapData {
  const node = data.nodes[id];
  if (!node) {
    return data;
  }
  let text = String(rawText ?? "")
    .replace(/\r\n?/g, "\n")
    .slice(0, MAX_NODE_TEXT);
  if (!text.trim()) {
    text = id === data.rootId ? DEFAULT_ROOT_TEXT : DEFAULT_NODE_TEXT;
  }
  if (text === node.text) {
    return data;
  }
  return withNodes(data, { ...data.nodes, [id]: { ...node, text } });
}

/** 删除节点及其整棵子树；中心主题不可删，返回 null */
export function deleteNode(data: MindMapData, id: string): MindMapData | null {
  if (!data.nodes[id] || id === data.rootId) {
    return null;
  }
  const parentId = getParentId(data, id);
  if (!parentId) {
    return null;
  }
  const nodes = { ...data.nodes };
  const remove = (nid: string, guard: Set<string>) => {
    const n = nodes[nid];
    if (!n || guard.has(nid)) {
      return;
    }
    guard.add(nid);
    for (const cid of n.children) {
      remove(cid, guard);
    }
    delete nodes[nid];
  };
  remove(id, new Set());
  const parent = nodes[parentId];
  if (!parent) {
    return null;
  }
  nodes[parentId] = {
    ...parent,
    children: parent.children.filter((cid) => cid !== id),
  };
  return withNodes(data, nodes);
}

export function toggleCollapsed(data: MindMapData, id: string): MindMapData {
  const node = data.nodes[id];
  if (!node || !node.children.some((cid) => data.nodes[cid])) {
    return data;
  }
  const next: MindMapNode = { ...node };
  if (node.collapsed) {
    delete next.collapsed;
  } else {
    next.collapsed = true;
  }
  return withNodes(data, { ...data.nodes, [id]: next });
}

export function setStructure(
  data: MindMapData,
  structure: MindMapStructure,
): MindMapData {
  if (data.structure === structure || !STRUCTURE_IDS.includes(structure)) {
    return data;
  }
  return { ...data, structure };
}

/** 设置分支颜色：写到所属「一级主题」上，整条分支统一换色 */
export function setBranchColor(
  data: MindMapData,
  id: string,
  colorIndex: number | null,
): MindMapData {
  const topId = getTopBranchAncestor(data, id);
  if (!topId) {
    return data;
  }
  const top = data.nodes[topId];
  const next: MindMapNode = { ...top };
  if (colorIndex == null) {
    delete next.color;
  } else {
    const len = BRANCH_COLORS.length;
    next.color = ((Math.round(colorIndex) % len) + len) % len;
  }
  if (next.color === top.color) {
    return data;
  }
  return withNodes(data, { ...data.nodes, [topId]: next });
}

/** 拖拽调整层级：把 nodeId 挂到 targetId 下面（成为其最后一个子主题）。非法时返回 null */
export function moveNode(
  data: MindMapData,
  nodeId: string,
  targetId: string,
): MindMapData | null {
  if (
    !data.nodes[nodeId] ||
    !data.nodes[targetId] ||
    nodeId === data.rootId ||
    nodeId === targetId
  ) {
    return null;
  }
  if (isDescendant(data, nodeId, targetId)) {
    return null;
  }
  const parentId = getParentId(data, nodeId);
  if (!parentId || parentId === targetId) {
    return null;
  }
  const parent = data.nodes[parentId];
  const target = data.nodes[targetId];
  const nextParent: MindMapNode = {
    ...parent,
    children: parent.children.filter((cid) => cid !== nodeId),
  };
  const nextTarget: MindMapNode = {
    ...target,
    children: [...target.children, nodeId],
  };
  delete nextTarget.collapsed;
  return withNodes(data, {
    ...data.nodes,
    [parentId]: nextParent,
    [targetId]: nextTarget,
  });
}

// ---------------------------------------------------------------------------
// 复制 / 粘贴 / 复制一份
// ---------------------------------------------------------------------------

export function cloneSubtreeForClipboard(
  data: MindMapData,
  id: string,
): MindMapClipboardNode | null {
  const node = data.nodes[id];
  if (!node) {
    return null;
  }
  const clone = (nid: string, guard: Set<string>): MindMapClipboardNode => {
    const n = data.nodes[nid];
    const out: MindMapClipboardNode = {
      text: n?.text ?? DEFAULT_NODE_TEXT,
      children: [],
    };
    if (n && typeof n.color === "number") {
      out.color = n.color;
    }
    if (n?.collapsed) {
      out.collapsed = true;
    }
    guard.add(nid);
    for (const cid of n?.children ?? []) {
      if (data.nodes[cid] && !guard.has(cid)) {
        out.children.push(clone(cid, guard));
      }
    }
    guard.delete(nid);
    return out;
  };
  return clone(id, new Set());
}

function cloneInto(
  nodes: Record<string, MindMapNode>,
  clip: MindMapClipboardNode,
): string {
  const id = genNodeId(nodes);
  const text =
    typeof clip.text === "string" && clip.text.trim()
      ? clip.text.slice(0, MAX_NODE_TEXT)
      : DEFAULT_NODE_TEXT;
  const node: MindMapNode = { id, text, children: [] };
  if (typeof clip.color === "number" && isFinite(clip.color)) {
    const len = BRANCH_COLORS.length;
    node.color = ((Math.round(clip.color) % len) + len) % len;
  }
  if (clip.collapsed) {
    node.collapsed = true;
  }
  nodes[id] = node;
  for (const child of clip.children || []) {
    node.children.push(cloneInto(nodes, child));
  }
  return id;
}

/** 把剪贴板子树粘贴成 parentId 的最后一个子主题（展开被折叠的父节点） */
export function pasteSubtree(
  data: MindMapData,
  parentId: string,
  clip: MindMapClipboardNode,
): { data: MindMapData; id: string } | null {
  const parent = data.nodes[parentId];
  if (!parent || !clip) {
    return null;
  }
  const nodes: Record<string, MindMapNode> = { ...data.nodes };
  const newId = cloneInto(nodes, clip);
  const nextParent: MindMapNode = {
    ...parent,
    children: [...parent.children, newId],
  };
  delete nextParent.collapsed;
  nodes[parentId] = nextParent;
  return { data: withNodes(data, nodes), id: newId };
}

/** 复制一份：非中心主题插在原节点后面作为同级；中心主题则复制成它的子主题 */
export function duplicateNode(
  data: MindMapData,
  id: string,
): { data: MindMapData; id: string } | null {
  const node = data.nodes[id];
  if (!node) {
    return null;
  }
  const clip = cloneSubtreeForClipboard(data, id);
  if (!clip) {
    return null;
  }
  const parentId = getParentId(data, id);
  if (!parentId) {
    return pasteSubtree(data, id, clip);
  }
  const parent = data.nodes[parentId];
  const nodes: Record<string, MindMapNode> = { ...data.nodes };
  const newId = cloneInto(nodes, clip);
  const children = [...parent.children];
  const idx = children.indexOf(id);
  children.splice(idx < 0 ? children.length : idx + 1, 0, newId);
  nodes[parentId] = { ...parent, children };
  return { data: withNodes(data, nodes), id: newId };
}

// ---------------------------------------------------------------------------
// 节点尺寸测量与换行
// ---------------------------------------------------------------------------

// 与 mindmap.scss 的 .wbm-root 字体栈保持一致：默认字体为鸿蒙黑体
export const MINDMAP_FONT_STACK =
  '"鸿蒙黑体", system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

export interface MindMapNodeStyle {
  fontSize: number;
  lineHeight: number;
  fontWeight: number;
  padX: number;
  padY: number;
  maxWidth: number;
  minWidth: number;
}

export function getNodeStyle(depth: number): MindMapNodeStyle {
  if (depth <= 0) {
    return {
      fontSize: 20,
      lineHeight: 28,
      fontWeight: 700,
      padX: 24,
      padY: 13,
      maxWidth: 300,
      minWidth: 120,
    };
  }
  if (depth === 1) {
    return {
      fontSize: 15,
      lineHeight: 22,
      fontWeight: 600,
      padX: 16,
      padY: 9,
      maxWidth: 260,
      minWidth: 84,
    };
  }
  return {
    fontSize: 14,
    lineHeight: 21,
    fontWeight: 400,
    padX: 12,
    padY: 7,
    maxWidth: 240,
    minWidth: 52,
  };
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtx === undefined) {
    try {
      measureCtx =
        typeof document !== "undefined"
          ? document.createElement("canvas").getContext("2d")
          : null;
    } catch {
      measureCtx = null;
    }
  }
  return measureCtx;
}

export function measureLine(
  text: string,
  fontSize: number,
  fontWeight: number,
): number {
  const ctx = getMeasureCtx();
  if (!ctx) {
    let w = 0;
    for (const ch of text) {
      w += ch.charCodeAt(0) > 255 ? fontSize : fontSize * 0.56;
    }
    return w;
  }
  ctx.font = `${fontWeight} ${fontSize}px ${MINDMAP_FONT_STACK}`;
  return ctx.measureText(text).width;
}

export function wrapText(
  text: string,
  maxWidth: number,
  fontSize: number,
  fontWeight: number,
): string[] {
  const lines: string[] = [];
  const paragraphs = String(text).replace(/\r\n?/g, "\n").split("\n");
  for (const para of paragraphs) {
    if (para === "") {
      lines.push("");
      continue;
    }
    let line = "";
    for (const ch of para) {
      const candidate = line + ch;
      if (line && measureLine(candidate, fontSize, fontWeight) > maxWidth) {
        const space = line.lastIndexOf(" ");
        if (space > 0 && /[A-Za-z0-9]/.test(ch)) {
          lines.push(line.slice(0, space));
          line = line.slice(space + 1) + ch;
        } else {
          lines.push(line);
          line = ch === " " ? "" : ch;
        }
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines.length ? lines : [""];
}

interface MeasuredNode {
  width: number;
  height: number;
  lines: string[];
  style: MindMapNodeStyle;
}

const measureCache = new Map<string, MeasuredNode>();

/** 字体加载完成后清空测量缓存，让节点宽度按真实字体重新计算 */
export function resetMindmapMeasureCache() {
  measureCache.clear();
}

function measureNode(text: string, depth: number): MeasuredNode {
  const style = getNodeStyle(depth);
  const key = `${depth}\u0001${text}`;
  const cached = measureCache.get(key);
  if (cached) {
    return cached;
  }
  const content =
    text.trim() === ""
      ? depth === 0
        ? DEFAULT_ROOT_TEXT
        : DEFAULT_NODE_TEXT
      : text;
  const lines = wrapText(
    content,
    style.maxWidth - style.padX * 2,
    style.fontSize,
    style.fontWeight,
  );
  let maxLine = 0;
  for (const line of lines) {
    maxLine = Math.max(
      maxLine,
      measureLine(line, style.fontSize, style.fontWeight),
    );
  }
  const width = Math.round(
    Math.min(
      style.maxWidth,
      Math.max(style.minWidth, maxLine + style.padX * 2 + 4),
    ),
  );
  const height = Math.round(lines.length * style.lineHeight + style.padY * 2);
  const measured: MeasuredNode = { width, height, lines, style };
  if (measureCache.size > 4000) {
    measureCache.clear();
  }
  measureCache.set(key, measured);
  return measured;
}

// ---------------------------------------------------------------------------
// 自动布局
// ---------------------------------------------------------------------------

export type NodeSide = "root" | "right" | "left" | "down";

export interface PositionedNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  lines: string[];
  depth: number;
  side: NodeSide;
  colorIndex: number;
  color: string;
  hasChildren: boolean;
  hiddenCount: number;
  fontSize: number;
  lineHeight: number;
  fontWeight: number;
  padX: number;
  padY: number;
}

export interface MindMapEdge {
  id: string;
  from: string;
  to: string;
  d: string;
  color: string;
  width: number;
}

export interface MindMapLayout {
  nodes: PositionedNode[];
  byId: Record<string, PositionedNode>;
  edges: MindMapEdge[];
  bounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
  };
}

interface NodeMeta extends MeasuredNode {
  depth: number;
  colorIndex: number;
  color: string;
  visibleChildren: string[];
  hasChildren: boolean;
  hiddenCount: number;
}

const V_GAP = 18;
const H_GAP_ROOT = 76;
const H_GAP_CHILD = 48;
const ORG_V_GAP = 58;
const ORG_H_GAP = 22;

const round1 = (n: number) => Math.round(n * 10) / 10;

export function layoutMindMap(data: MindMapData): MindMapLayout {
  const rootNode = data.nodes[data.rootId];
  if (!rootNode) {
    return {
      nodes: [],
      byId: {},
      edges: [],
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
    };
  }

  const parent: Record<string, string> = {};
  for (const node of Object.values(data.nodes)) {
    for (const cid of node.children) {
      if (data.nodes[cid] && !parent[cid]) {
        parent[cid] = node.id;
      }
    }
  }

  const rootChildren = rootNode.children.filter((cid) => data.nodes[cid]);
  const colCount = BRANCH_COLORS.length;

  const resolveColor = (id: string): { idx: number; color: string } => {
    let cur: string | null = id;
    let top: string | null = null;
    let guard = 0;
    while (cur && cur !== data.rootId && guard++ < 10000) {
      const n = data.nodes[cur];
      if (n && typeof n.color === "number" && isFinite(n.color)) {
        const idx = ((Math.round(n.color) % colCount) + colCount) % colCount;
        return { idx, color: BRANCH_COLORS[idx].main };
      }
      top = cur;
      cur = parent[cur] ?? null;
    }
    const fallback =
      top && rootChildren.indexOf(top) >= 0 ? rootChildren.indexOf(top) : 0;
    const idx = ((fallback % colCount) + colCount) % colCount;
    return { idx, color: BRANCH_COLORS[idx].main };
  };

  const meta: Record<string, NodeMeta> = {};
  const buildMeta = (id: string, depth: number) => {
    if (meta[id] || !data.nodes[id]) {
      return;
    }
    const node = data.nodes[id];
    const measured = measureNode(node.text, depth);
    const col = id === data.rootId ? { idx: -1, color: "" } : resolveColor(id);
    const visibleChildren = node.collapsed
      ? []
      : node.children.filter((cid) => data.nodes[cid]);
    meta[id] = {
      ...measured,
      depth,
      colorIndex: col.idx,
      color: col.color,
      visibleChildren,
      hasChildren: node.children.some((cid) => data.nodes[cid]),
      hiddenCount: node.collapsed ? countDescendants(data, id) : 0,
    };
    for (const cid of visibleChildren) {
      buildMeta(cid, depth + 1);
    }
  };
  buildMeta(data.rootId, 0);

  const pos: Record<string, { x: number; y: number }> = {};
  const sideMap: Record<string, NodeSide> = { [data.rootId]: "root" };
  const rootM = meta[data.rootId];

  if (data.structure === "mindmap" || data.structure === "logic") {
    pos[data.rootId] = { x: -rootM.width / 2, y: -rootM.height / 2 };

    const heightCache: Record<string, number> = {};
    const blockHeight = (id: string): number => {
      if (heightCache[id] != null) {
        return heightCache[id];
      }
      const m = meta[id];
      let h = m.height;
      const kids = m.visibleChildren;
      if (kids.length) {
        let total = 0;
        for (const cid of kids) {
          total += blockHeight(cid);
        }
        total += V_GAP * (kids.length - 1);
        h = Math.max(h, total);
      }
      heightCache[id] = h;
      return h;
    };

    const placeHorizontal = (
      id: string,
      side: "right" | "left",
      x: number,
      top: number,
    ) => {
      const m = meta[id];
      const blockH = blockHeight(id);
      pos[id] = { x, y: top + blockH / 2 - m.height / 2 };
      sideMap[id] = side;
      const kids = m.visibleChildren;
      if (!kids.length) {
        return;
      }
      let total = 0;
      for (const cid of kids) {
        total += blockHeight(cid);
      }
      total += V_GAP * (kids.length - 1);
      let cursor = top + (blockH - total) / 2;
      const gap = m.depth === 0 ? H_GAP_ROOT : H_GAP_CHILD;
      for (const cid of kids) {
        const cm = meta[cid];
        const childX =
          side === "right" ? x + m.width + gap : x - gap - cm.width;
        placeHorizontal(cid, side, childX, cursor);
        cursor += blockHeight(cid) + V_GAP;
      }
    };

    const placeForest = (list: string[], side: "right" | "left") => {
      if (!list.length) {
        return;
      }
      let total = 0;
      for (const cid of list) {
        total += blockHeight(cid);
      }
      total += V_GAP * (list.length - 1);
      let cursor = -total / 2;
      for (const cid of list) {
        const cm = meta[cid];
        const childX =
          side === "right"
            ? rootM.width / 2 + H_GAP_ROOT
            : -rootM.width / 2 - H_GAP_ROOT - cm.width;
        placeHorizontal(cid, side, childX, cursor);
        cursor += blockHeight(cid) + V_GAP;
      }
    };

    if (data.structure === "mindmap") {
      const right: string[] = [];
      const left: string[] = [];
      let rightH = 0;
      let leftH = 0;
      for (const cid of rootM.visibleChildren) {
        const h = blockHeight(cid) + V_GAP;
        if (rightH <= leftH) {
          right.push(cid);
          rightH += h;
        } else {
          left.push(cid);
          leftH += h;
        }
      }
      placeForest(right, "right");
      placeForest(left, "left");
    } else {
      placeForest(rootM.visibleChildren, "right");
    }
  } else {
    // 组织图：自上而下
    const widthCache: Record<string, number> = {};
    const blockWidth = (id: string): number => {
      if (widthCache[id] != null) {
        return widthCache[id];
      }
      const m = meta[id];
      let w = m.width;
      const kids = m.visibleChildren;
      if (kids.length) {
        let total = 0;
        for (const cid of kids) {
          total += blockWidth(cid);
        }
        total += ORG_H_GAP * (kids.length - 1);
        w = Math.max(w, total);
      }
      widthCache[id] = w;
      return w;
    };

    const placeDown = (id: string, left: number, top: number) => {
      const m = meta[id];
      const blockW = blockWidth(id);
      pos[id] = { x: left + (blockW - m.width) / 2, y: top };
      sideMap[id] = "down";
      const kids = m.visibleChildren;
      if (!kids.length) {
        return;
      }
      let total = 0;
      for (const cid of kids) {
        total += blockWidth(cid);
      }
      total += ORG_H_GAP * (kids.length - 1);
      let cursor = left + (blockW - total) / 2;
      const childTop = top + m.height + ORG_V_GAP;
      for (const cid of kids) {
        placeDown(cid, cursor, childTop);
        cursor += blockWidth(cid) + ORG_H_GAP;
      }
    };

    const rootBlockW = blockWidth(data.rootId);
    placeDown(data.rootId, -rootBlockW / 2, -rootM.height / 2);
  }

  // 组装节点
  const nodes: PositionedNode[] = [];
  const byId: Record<string, PositionedNode> = {};
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const emit = (id: string) => {
    const m = meta[id];
    const p = pos[id];
    if (!m || !p) {
      return;
    }
    const node: PositionedNode = {
      id,
      x: p.x,
      y: p.y,
      width: m.width,
      height: m.height,
      lines: m.lines,
      depth: m.depth,
      side: sideMap[id] || (m.depth === 0 ? "root" : "right"),
      colorIndex: m.colorIndex,
      color: m.color,
      hasChildren: m.hasChildren,
      hiddenCount: m.hiddenCount,
      fontSize: m.style.fontSize,
      lineHeight: m.style.lineHeight,
      fontWeight: m.style.fontWeight,
      padX: m.style.padX,
      padY: m.style.padY,
    };
    nodes.push(node);
    byId[id] = node;
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.width);
    maxY = Math.max(maxY, node.y + node.height);
    for (const cid of m.visibleChildren) {
      emit(cid);
    }
  };
  emit(data.rootId);

  if (!isFinite(minX)) {
    minX = minY = maxX = maxY = 0;
  }

  // 组装连线
  const edges: MindMapEdge[] = [];
  for (const node of nodes) {
    const m = meta[node.id];
    if (!m) {
      continue;
    }
    for (const cid of m.visibleChildren) {
      const c = byId[cid];
      const cm = meta[cid];
      if (!c || !cm) {
        continue;
      }
      const side = sideMap[cid] || "right";
      let d = "";
      if (side === "down") {
        const sx = node.x + node.width / 2;
        const sy = node.y + node.height;
        const ex = c.x + c.width / 2;
        const ey = c.y;
        const dy = Math.max(24, ey - sy);
        d = `M ${round1(sx)} ${round1(sy)} C ${round1(sx)} ${round1(
          sy + dy * 0.45,
        )}, ${round1(ex)} ${round1(ey - dy * 0.45)}, ${round1(ex)} ${round1(ey)}`;
      } else if (side === "left") {
        const sx = node.x;
        const sy = node.y + node.height / 2;
        const ex = c.x + c.width;
        const ey = c.y + c.height / 2;
        const dx = Math.max(24, sx - ex);
        d = `M ${round1(sx)} ${round1(sy)} C ${round1(
          sx - dx * 0.5,
        )} ${round1(sy)}, ${round1(ex + dx * 0.5)} ${round1(ey)}, ${round1(
          ex,
        )} ${round1(ey)}`;
      } else {
        const sx = node.x + node.width;
        const sy = node.y + node.height / 2;
        const ex = c.x;
        const ey = c.y + c.height / 2;
        const dx = Math.max(24, ex - sx);
        d = `M ${round1(sx)} ${round1(sy)} C ${round1(
          sx + dx * 0.5,
        )} ${round1(sy)}, ${round1(ex - dx * 0.5)} ${round1(ey)}, ${round1(
          ex,
        )} ${round1(ey)}`;
      }
      const depth = node.depth;
      edges.push({
        id: `${node.id}->${cid}`,
        from: node.id,
        to: cid,
        d,
        color: cm.color,
        width: depth === 0 ? 3 : depth === 1 ? 2.4 : 1.8,
      });
    }
  }

  return {
    nodes,
    byId,
    edges,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    },
  };
}
