/**
 * 万象工坊：跨模式定位（全局搜索 / 命令面板 → 白板文字 / 脑图节点 / 笔记段落）。
 *
 * 脑图与笔记模式是独立挂载的组件：切模式时组件可能还没挂载，
 * 所以目标先暂存在模块变量里，组件挂载或收到自定义事件时再消费。
 */

export interface NotebookFocusTarget {
  noteId: string;
  /** 命中内容在 Markdown 原文中的行号（0 起始） */
  line: number;
  /** 搜索关键词（用于预览里高亮） */
  query?: string;
}

export const MINDMAP_FOCUS_EVENT = "wb:focus-mindmap-node";
export const NOTEBOOK_FOCUS_EVENT = "wb:focus-notebook-location";

let pendingMindmap: string | null = null;
let pendingNotebook: NotebookFocusTarget | null = null;

export function requestMindmapFocus(nodeId: string): void {
  pendingMindmap = nodeId;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(MINDMAP_FOCUS_EVENT));
  }
}

export function consumeMindmapFocus(): string | null {
  const id = pendingMindmap;
  pendingMindmap = null;
  return id;
}

export function requestNotebookFocus(target: NotebookFocusTarget): void {
  pendingNotebook = { ...target };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(NOTEBOOK_FOCUS_EVENT));
  }
}

export function consumeNotebookFocus(): NotebookFocusTarget | null {
  const target = pendingNotebook;
  pendingNotebook = null;
  return target;
}

// ---------------------------------------------------------------------------
// 命令面板 → 当前模式内的动作（导出 / 查找 / 大纲 / 字号）
// ---------------------------------------------------------------------------

export const MINDMAP_EXPORT_EVENT = "wb:mindmap-export";
export type MindMapExportFormat = "md" | "xmind" | "png";

export function requestMindmapExport(format: MindMapExportFormat): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(MINDMAP_EXPORT_EVENT, { detail: format }),
    );
  }
}

export const NOTEBOOK_ACTION_EVENT = "wb:notebook-action";
export type NotebookAction =
  | "find"
  | "toggle-outline"
  | "font-up"
  | "font-down"
  | "font-reset"
  | "export-md"
  | "export-pdf"
  | "ai-open";

let pendingNotebookAction: NotebookAction | null = null;

export function requestNotebookAction(action: NotebookAction): void {
  // 组件可能尚未挂载（例如刚从其它模式切过来）：暂存动作，挂载后立即补执行
  pendingNotebookAction = action;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(NOTEBOOK_ACTION_EVENT, { detail: action }));
  }
}

/** 取出尚未被消费的动作；已被监听者消费时返回 null */
export function consumeNotebookAction(): NotebookAction | null {
  const action = pendingNotebookAction;
  pendingNotebookAction = null;
  return action;
}

// ---------------------------------------------------------------------------
// AI 画板：命令面板 → 动作（新建节点 / 提示词库 / 画布助手 / 适应画布 / 导出导入）与节点定位
// ---------------------------------------------------------------------------

export const AICANVAS_ACTION_EVENT = "wb:aicanvas-action";
export type AiCanvasAction =
  | "new-node"
  | "prompt-library"
  | "toggle-assistant"
  | "fit"
  | "export-json"
  | "import-json";

let pendingAiCanvasAction: AiCanvasAction | null = null;

/** 新建节点动作的可选参数（AI 生成面板按当前模式生图时携带提示词与尺寸） */
export interface AiCanvasActionPayload {
  prompt?: string;
  size?: string;
  autoGenerate?: boolean;
}

let pendingAiCanvasPayload: AiCanvasActionPayload | null = null;

export function requestAiCanvasAction(
  action: AiCanvasAction,
  payload?: AiCanvasActionPayload,
): void {
  pendingAiCanvasAction = action;
  pendingAiCanvasPayload = payload ? { ...payload } : null;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AICANVAS_ACTION_EVENT, { detail: action }));
  }
}

/** 取出尚未被消费的动作；已被监听者消费时返回 null */
export function consumeAiCanvasAction(): AiCanvasAction | null {
  const action = pendingAiCanvasAction;
  pendingAiCanvasAction = null;
  return action;
}

/** 取出动作附带参数（仅消费一次；无参数时返回 null） */
export function consumeAiCanvasActionPayload(): AiCanvasActionPayload | null {
  const payload = pendingAiCanvasPayload;
  pendingAiCanvasPayload = null;
  return payload;
}

export const AICANVAS_FOCUS_EVENT = "wb:focus-aicanvas-node";

let pendingAiCanvasNode: string | null = null;

export function requestAiCanvasFocus(nodeId: string): void {
  pendingAiCanvasNode = nodeId;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AICANVAS_FOCUS_EVENT));
  }
}

export function consumeAiCanvasFocus(): string | null {
  const id = pendingAiCanvasNode;
  pendingAiCanvasNode = null;
  return id;
}
