/**
 * 无限白板：多页面文档的数据模型（仅前端使用，不依赖 Excalidraw 内部实现）。
 */

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";

import type { AiCanvasData } from "./ai-canvas";
import type { MindMapData } from "./mindmap";
import type { NotebookData } from "./notebook";

export const WB_FORMAT = "infinite-whiteboard";
export const WB_VERSION = 1;

/** 工作模式：普通白板 / 思维脑图 / 笔记本 / AI 画板 */
export type WhiteboardMode = "whiteboard" | "mindmap" | "notebook" | "ai-canvas";

export type WhiteboardZoom = { value: number };

export interface WhiteboardViewport {
  scrollX: number;
  scrollY: number;
  zoom: WhiteboardZoom;
}

export interface WhiteboardPage {
  id: string;
  name: string;
  elements: readonly ExcalidrawElement[];
  /** 只保存本页元素引用到的二进制文件（图片），避免多页面重复存储 */
  files: BinaryFiles;
  appState: {
    viewBackgroundColor: string;
  };
  viewport: WhiteboardViewport;
  /** 思维脑图模式的数据（与白板图形共存于同一页，可随文件一起保存） */
  mindmap?: MindMapData;
  /** 笔记本模式的数据（Markdown 文字笔记，与白板 / 脑图共存于同一页，随文件一起保存） */
  notebook?: NotebookData;
  /** AI 画板模式的数据（生图节点 / 连线 / 图片资源，与白板 / 脑图 / 笔记共存于同一页，随文件一起保存） */
  aicanvas?: AiCanvasData;
}

export interface WhiteboardDoc {
  version: number;
  /** 云端文件 id；null 表示尚未保存到云端 */
  id: string | null;
  name: string;
  activePageId: string;
  pages: WhiteboardPage[];
  createdAt: number;
  updatedAt: number;
}

export interface CloudFileEntry {
  id: string;
  name: string;
  remoteFileName: string;
  size: number;
  mtime: number | null;
}
