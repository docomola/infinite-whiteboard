/**
 * 万象工坊 · AI 画板模式（第 4 模式）的数据模型与纯函数工具。
 *
 * 核心能力参考 MIT 开源的 basketikun/infinite-canvas（无限画布）：
 * 无限画布、生图节点、参考图编辑、节点连线、小地图、撤销重做、导入导出、提示词库、画布助手。
 * 这里以原生数据结构融入本项目的页面文档（page.aicanvas），与白板 / 脑图 / 笔记共用保存、30 秒自动保存、
 * 30 个历史快照、备份与云端文件链路。
 */

export const AI_CANVAS_VERSION = 1;

/** 节点卡片在画布世界坐标中的固定宽度（高度随内容自适应；连线锚点固定在卡片标题栏两侧） */
export const AC_NODE_WIDTH = 340;
export const AC_MAX_NODES = 60;
export const AC_MAX_NODE_IMAGES = 24;
export const AC_MAX_NODE_REFS = 4;
export const AC_MAX_COUNT = 4;
export const AC_DEFAULT_MODEL = "minimax-h3-image-highspeed";
export const AC_DEFAULT_SIZE = "1024x1024";
export const AC_DEFAULT_COUNT = 1;

let idSeq = 0;
export function acId(prefix = "n"): string {
  idSeq = (idSeq + 1) % 100000;
  return `${prefix}_${Date.now().toString(36)}${idSeq.toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export type AiCanvasNodeStatus = "idle" | "queued" | "running" | "done" | "error";

export interface AiCanvasImage {
  id: string;
  /** 资源库 id（内容哈希，同一张图去重；历史快照按 assetId 还原原图） */
  assetId: string;
  /** 原图 dataURL（实时文档 / 云端保存带；快照中剥离） */
  dataUrl?: string;
  width: number;
  height: number;
  mime: string;
  bytes: number;
  /** 生成时使用的提示词 */
  prompt?: string;
  /** 服务商改写后的提示词（部分模型返回） */
  revisedPrompt?: string;
  model?: string;
  size?: string;
  createdAt: number;
}

/** 节点上直接上传的参考图（图生图 / 参考图编辑）；连线传入的参考图不放在这里 */
export interface AiCanvasRef {
  id: string;
  assetId: string;
  dataUrl?: string;
  width: number;
  height: number;
  mime: string;
  bytes: number;
  name?: string;
}

export interface AiCanvasNode {
  id: string;
  /** 世界坐标（卡片左上角） */
  x: number;
  y: number;
  prompt: string;
  model: string;
  /** 出图尺寸，如 1024x1024 / 768x1024 */
  size: string;
  /** 每次生成的张数 1–4 */
  count: number;
  status: AiCanvasNodeStatus;
  error?: string;
  images: AiCanvasImage[];
  /** 当前作为「输出」（供下游连线当作参考图、发送到白板等默认使用）的图片 id */
  activeImageId?: string;
  refs: AiCanvasRef[];
  createdAt: number;
  updatedAt: number;
}

/** 有向连线 from → to：把上游节点的当前输出图作为下游节点的参考图（图生图） */
export interface AiCanvasEdge {
  id: string;
  from: string;
  to: string;
}

export interface AiCanvasData {
  version: number;
  nodes: AiCanvasNode[];
  edges: AiCanvasEdge[];
  updatedAt?: number;
}

export interface AiCanvasCounts {
  nodes: number;
  edges: number;
  images: number;
}

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isDataImageUrl(v: unknown): v is string {
  return typeof v === "string" && /^data:image\/[a-z0-9.+-]+;base64,/i.test(v);
}

function normalizeImages(raw: any): AiCanvasImage[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: AiCanvasImage[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, AC_MAX_NODE_IMAGES)) {
    if (!r || typeof r !== "object") {
      continue;
    }
    const dataUrl = isDataImageUrl(r.dataUrl) ? r.dataUrl : undefined;
    const assetId = typeof r.assetId === "string" && r.assetId ? r.assetId : "";
    if (!assetId && !dataUrl) {
      continue;
    }
    let id = typeof r.id === "string" && r.id ? r.id : acId("img");
    while (seen.has(id)) {
      id = acId("img");
    }
    seen.add(id);
    out.push({
      id,
      assetId,
      ...(dataUrl ? { dataUrl } : {}),
      width: Number.isFinite(r.width) && r.width > 0 ? Math.round(r.width) : 1024,
      height: Number.isFinite(r.height) && r.height > 0 ? Math.round(r.height) : 1024,
      mime: typeof r.mime === "string" && r.mime ? r.mime : "image/png",
      bytes: Number.isFinite(r.bytes) && r.bytes > 0 ? Math.round(r.bytes) : dataUrl ? Math.round((dataUrl.length * 3) / 4) : 0,
      ...(typeof r.prompt === "string" && r.prompt ? { prompt: r.prompt.slice(0, 4000) } : {}),
      ...(typeof r.revisedPrompt === "string" && r.revisedPrompt ? { revisedPrompt: r.revisedPrompt.slice(0, 4000) } : {}),
      ...(typeof r.model === "string" && r.model ? { model: r.model.slice(0, 120) } : {}),
      ...(typeof r.size === "string" && r.size ? { size: r.size.slice(0, 40) } : {}),
      createdAt: Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
    });
  }
  return out;
}

function normalizeRefs(raw: any): AiCanvasRef[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: AiCanvasRef[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, AC_MAX_NODE_REFS)) {
    if (!r || typeof r !== "object") {
      continue;
    }
    const dataUrl = isDataImageUrl(r.dataUrl) ? r.dataUrl : undefined;
    const assetId = typeof r.assetId === "string" && r.assetId ? r.assetId : "";
    if (!assetId && !dataUrl) {
      continue;
    }
    let id = typeof r.id === "string" && r.id ? r.id : acId("ref");
    while (seen.has(id)) {
      id = acId("ref");
    }
    seen.add(id);
    out.push({
      id,
      assetId,
      ...(dataUrl ? { dataUrl } : {}),
      width: Number.isFinite(r.width) && r.width > 0 ? Math.round(r.width) : 1024,
      height: Number.isFinite(r.height) && r.height > 0 ? Math.round(r.height) : 1024,
      mime: typeof r.mime === "string" && r.mime ? r.mime : "image/png",
      bytes: Number.isFinite(r.bytes) && r.bytes > 0 ? Math.round(r.bytes) : 0,
      ...(typeof r.name === "string" && r.name ? { name: r.name.slice(0, 120) } : {}),
    });
  }
  return out;
}

/** 空 AI 画板数据 */
export function createEmptyAiCanvas(): AiCanvasData {
  return {
    version: AI_CANVAS_VERSION,
    nodes: [],
    edges: [],
    updatedAt: Date.now(),
  };
}

export function createAiCanvasNode(partial?: Partial<AiCanvasNode> & { x?: number; y?: number }): AiCanvasNode {
  const now = Date.now();
  const size = typeof partial?.size === "string" && /^\d+x\d+$/i.test(partial.size) ? partial.size : AC_DEFAULT_SIZE;
  return {
    id: partial?.id && typeof partial.id === "string" ? partial.id : acId("n"),
    x: Number.isFinite(partial?.x) ? (partial!.x as number) : 0,
    y: Number.isFinite(partial?.y) ? (partial!.y as number) : 0,
    prompt: typeof partial?.prompt === "string" ? partial.prompt.slice(0, 4000) : "",
    model: typeof partial?.model === "string" && partial.model.trim() ? partial.model.trim() : AC_DEFAULT_MODEL,
    size,
    count: clampNum(Math.round(Number(partial?.count) || AC_DEFAULT_COUNT), 1, AC_MAX_COUNT),
    status: "idle",
    images: Array.isArray(partial?.images) ? normalizeImages(partial!.images) : [],
    ...(typeof partial?.activeImageId === "string" ? { activeImageId: partial.activeImageId } : {}),
    refs: Array.isArray(partial?.refs) ? normalizeRefs(partial!.refs) : [],
    createdAt: now,
    updatedAt: now,
  };
}

/** 归一化从云端 / 草稿 / 快照 / 导入文件读到的 AI 画板数据（容错 + 收敛脏数据） */
export function normalizeAiCanvas(raw: any): AiCanvasData | null {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.nodes)) {
    return null;
  }
  const nodes: AiCanvasNode[] = [];
  const used = new Set<string>();
  for (const r of raw.nodes.slice(0, AC_MAX_NODES)) {
    if (!r || typeof r !== "object") {
      continue;
    }
    let id = typeof r.id === "string" && r.id ? r.id : acId("n");
    while (used.has(id)) {
      id = acId("n");
    }
    used.add(id);
    const images = normalizeImages(r.images);
    // 重新打开文档时，上次保存时还在「排队 / 生成中」的节点恢复为空闲，避免永远转圈
    const status: AiCanvasNodeStatus =
      r.status === "done" || r.status === "error" ? r.status : images.length ? "done" : "idle";
    const size = typeof r.size === "string" && /^\d+x\d+$/i.test(r.size) ? r.size : AC_DEFAULT_SIZE;
    const activeImageId =
      typeof r.activeImageId === "string" && images.some((i) => i.id === r.activeImageId) ? r.activeImageId : undefined;
    nodes.push({
      id,
      x: Number.isFinite(r.x) ? r.x : 0,
      y: Number.isFinite(r.y) ? r.y : 0,
      prompt: typeof r.prompt === "string" ? r.prompt.slice(0, 4000) : "",
      model: typeof r.model === "string" && r.model.trim() ? r.model.trim().slice(0, 120) : AC_DEFAULT_MODEL,
      size,
      count: clampNum(Math.round(Number(r.count) || AC_DEFAULT_COUNT), 1, AC_MAX_COUNT),
      status,
      ...(status === "error" && typeof r.error === "string" && r.error ? { error: r.error.slice(0, 500) } : {}),
      images,
      ...(activeImageId ? { activeImageId } : {}),
      refs: normalizeRefs(r.refs),
      createdAt: Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
      updatedAt: Number.isFinite(r.updatedAt) ? r.updatedAt : Date.now(),
    });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const edges: AiCanvasEdge[] = [];
  const seenEdge = new Set<string>();
  for (const e of Array.isArray(raw.edges) ? raw.edges : []) {
    if (!e || typeof e !== "object") {
      continue;
    }
    const from = typeof e.from === "string" ? e.from : "";
    const to = typeof e.to === "string" ? e.to : "";
    if (!ids.has(from) || !ids.has(to) || from === to) {
      continue;
    }
    const k = `${from}>${to}`;
    if (seenEdge.has(k)) {
      continue;
    }
    seenEdge.add(k);
    edges.push({ id: typeof e.id === "string" && e.id ? e.id : acId("e"), from, to });
  }
  return {
    version: AI_CANVAS_VERSION,
    nodes,
    edges,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}

/** 忽略 dataURL 的稳定签名（文档变更检测用：大图 base64 不参与逐字符哈希） */
export function aiCanvasSignature(data: AiCanvasData): string {
  return JSON.stringify({
    n: data.nodes.map((n) => [
      n.id,
      Math.round(n.x),
      Math.round(n.y),
      n.prompt,
      n.model,
      n.size,
      n.count,
      n.status,
      n.error || "",
      n.activeImageId || "",
      n.images.map((i) => [i.id, i.assetId, i.prompt || "", i.revisedPrompt || "", i.model || "", i.createdAt]),
      n.refs.map((r) => [r.id, r.assetId, r.name || ""]),
    ]),
    e: data.edges.map((e) => [e.id, e.from, e.to]),
  });
}

export function aiCanvasCounts(data: AiCanvasData | null | undefined): AiCanvasCounts {
  if (!data || !Array.isArray(data.nodes)) {
    return { nodes: 0, edges: 0, images: 0 };
  }
  let images = 0;
  for (const n of data.nodes) {
    images += Array.isArray(n.images) ? n.images.length : 0;
  }
  return { nodes: data.nodes.length, edges: Array.isArray(data.edges) ? data.edges.length : 0, images };
}

/** 节点当前输出图：优先 activeImageId，其次最新一张 */
export function getNodeActiveImage(node: AiCanvasNode | null | undefined): AiCanvasImage | null {
  if (!node || !Array.isArray(node.images) || !node.images.length) {
    return null;
  }
  if (node.activeImageId) {
    const hit = node.images.find((i) => i.id === node.activeImageId);
    if (hit) {
      return hit;
    }
  }
  return node.images[node.images.length - 1];
}

/** 取节点全部上游（直接连线）的节点 id */
export function getIncomingNodeIds(data: AiCanvasData, nodeId: string): string[] {
  return data.edges.filter((e) => e.to === nodeId).map((e) => e.from);
}

export function getOutgoingNodeIds(data: AiCanvasData, nodeId: string): string[] {
  return data.edges.filter((e) => e.from === nodeId).map((e) => e.to);
}

/** 添加连线会形成环（或自连 / 重复 / 节点不存在）时返回原因，否则返回空串 */
export function validateNewEdge(data: AiCanvasData, from: string, to: string): string {
  if (!from || !to) {
    return "缺少节点";
  }
  if (from === to) {
    return "不能连接到自身";
  }
  const ids = new Set(data.nodes.map((n) => n.id));
  if (!ids.has(from) || !ids.has(to)) {
    return "节点不存在";
  }
  if (data.edges.some((e) => e.from === from && e.to === to)) {
    return "两个节点已经连线";
  }
  // 检查是否已存在 to → … → from 的路径（加入 from → to 就会成环）
  const adj = new Map<string, string[]>();
  for (const e of data.edges) {
    const arr = adj.get(e.from) || [];
    arr.push(e.to);
    adj.set(e.from, arr);
  }
  const stack = [to];
  const visited = new Set<string>([to]);
  while (stack.length) {
    const cur = stack.pop() as string;
    if (cur === from) {
      return "连线会形成循环引用";
    }
    for (const nxt of adj.get(cur) || []) {
      if (!visited.has(nxt)) {
        visited.add(nxt);
        stack.push(nxt);
      }
    }
  }
  return "";
}

/** 构造发给生图接口的参考图列表：上游节点当前输出图 + 节点上传的参考图（去重、最多 6 张） */
export function collectReferenceDataUrls(data: AiCanvasData, nodeId: string, max = 6): string[] {
  const out: string[] = [];
  const push = (url: string | undefined) => {
    if (url && out.length < max && !out.includes(url)) {
      out.push(url);
    }
  };
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  for (const e of data.edges) {
    if (e.to !== nodeId) {
      continue;
    }
    const src = byId.get(e.from);
    const img = getNodeActiveImage(src);
    push(img?.dataUrl);
  }
  const self = byId.get(nodeId);
  if (self) {
    for (const ref of self.refs || []) {
      push(ref.dataUrl);
    }
  }
  return out;
}

/** 生成面向提示词的可读摘要（画布助手上下文用） */
export function describeAiCanvas(data: AiCanvasData, selectedId?: string | null): string {
  const lines: string[] = [];
  lines.push(`画布共有 ${data.nodes.length} 个生图节点、${data.edges.length} 条连线。`);
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  data.nodes.forEach((n, idx) => {
    const no = idx + 1;
    const imgs = n.images.length;
    const refsFrom = data.edges.filter((e) => e.to === n.id).map((e) => {
      const src = byId.get(e.from);
      return src ? `节点${data.nodes.indexOf(src) + 1}` : "";
    }).filter(Boolean);
    const mark = n.id === selectedId ? "（当前选中）" : "";
    const prompt = n.prompt.trim() ? n.prompt.trim().replace(/\s+/g, " ").slice(0, 160) : "（空提示词）";
    lines.push(`- 节点${no}${mark}：提示词「${prompt}」，模型 ${n.model}，尺寸 ${n.size}，已生成 ${imgs} 张${refsFrom.length ? `，参考图来自 ${refsFrom.join("、")}` : ""}`);
  });
  return lines.join("\n");
}
