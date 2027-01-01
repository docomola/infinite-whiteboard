import { MERMAID_TO_EXCALIDRAW_CONFIG } from "./mermaid";

/**
 * 懒加载 @excalidraw/mermaid-to-excalidraw 并解析为骨架元素。
 * 从 @excalidraw/excalidraw 包内部导出，供 excalidraw-app 的 AI 模块复用，
 * 避免依赖未提升到 excalidraw-app/node_modules 的问题，同时保持按需加载。
 */
export const parseMermaidToExcalidrawLazy = async (definition: string) => {
  const api = await import("@excalidraw/mermaid-to-excalidraw");
  return api.parseMermaidToExcalidraw(definition, MERMAID_TO_EXCALIDRAW_CONFIG);
};
