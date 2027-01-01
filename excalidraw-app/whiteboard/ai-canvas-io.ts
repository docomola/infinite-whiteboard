/**
 * AI 画板导出 / 导入（作品 JSON）。
 * 导出文件包含完整节点、连线、提示词与图片 dataURL（可直接迁移到另一台设备 / 浏览器再导入）；
 * 导入兼容本项目导出的文件，也兼容只有 { nodes, edges } 的精简画板数据。
 */

import { normalizeAiCanvas } from "./ai-canvas";

import type { AiCanvasData } from "./ai-canvas";

export const AI_CANVAS_EXPORT_FORMAT = "infinite-whiteboard-ai-canvas";

export interface AiCanvasViewState {
  x: number;
  y: number;
  k: number;
}

export interface AiCanvasExportPayload {
  format: string;
  version: number;
  name: string;
  exportedAt: number;
  view?: AiCanvasViewState;
  canvas: AiCanvasData;
}

export function buildAiCanvasExport(name: string, data: AiCanvasData, view?: AiCanvasViewState | null): string {
  const canvas = normalizeAiCanvas(data) || data;
  const payload: AiCanvasExportPayload = {
    format: AI_CANVAS_EXPORT_FORMAT,
    version: 1,
    name: name || "AI画板",
    exportedAt: Date.now(),
    ...(view ? { view: { x: Math.round(view.x), y: Math.round(view.y), k: Math.round(view.k * 1000) / 1000 } } : {}),
    canvas,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseAiCanvasImport(text: string): { canvas: AiCanvasData; name?: string; view?: AiCanvasViewState } {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("不是有效的 JSON 文件");
  }
  if (!raw || typeof raw !== "object") {
    throw new Error("文件内容为空或格式不正确");
  }
  const src = raw.canvas && typeof raw.canvas === "object" ? raw.canvas : raw;
  const canvas = normalizeAiCanvas(src);
  if (!canvas) {
    throw new Error("文件里没有找到 AI 画板数据（缺少 nodes 数组）");
  }
  const v = raw.view;
  const view: AiCanvasViewState | undefined =
    v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.k) && v.k > 0
      ? { x: v.x, y: v.y, k: Math.max(0.2, Math.min(3, v.k)) }
      : undefined;
  return {
    canvas,
    ...(typeof raw.name === "string" && raw.name.trim() ? { name: raw.name.trim().slice(0, 80) } : {}),
    ...(view ? { view } : {}),
  };
}
