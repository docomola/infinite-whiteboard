/**
 * 浏览器端 AI 工具执行器（AI 面板、SSE 桥接命令、window.WBAI 共用）。
 * 所有写入走 store.ts 现有链路，保证草稿保存、云端保存与 Ctrl+Z 撤销行为一致。
 */

import {
  convertToExcalidrawElements,
  exportScene,
  getCommonBounds,
  parseMermaidToExcalidrawLazy,
} from "@excalidraw/excalidraw";

import {
  assertValidJsonSchema,
} from "../../../scripts/ai-bridge/json-schema.mjs";
import {
  TOOLS_MANIFEST,
  getToolMeta,
} from "../../../scripts/ai-bridge/tools-manifest.mjs";
import {
  adaptElementsForBackground,
  countMindMapNodes,
  emptyNotebook,
  extractMermaid,
  findMindMapNodeByText,
  mergeMindMaps,
  mindMapDataToOutline,
  normalizeSkeletonList,
  outlineToMindMapData,
  resolveEffectiveCanvasBackground,
  treeToMindMapData,
  upsertNote,
} from "../../../scripts/ai-bridge/transforms.mjs";

import * as WB from "../store";
import { getNativeMenus } from "../native";
import { normalizeMindMap } from "../mindmap";
import { normalizeNotebook } from "../notebook";

import type { ExcalidrawElement, NonDeletedExcalidrawElement } from "@excalidraw/element/types";
import type { MindMapData, MindMapStructure } from "../mindmap";
import type { NotebookData } from "../notebook";

let idCounter = 0;
function newId(prefix = "e"): string {
  idCounter = (idCounter + 1) % 10000;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

/** 深拷贝并重生成所有 id，重映射内部引用，防止多次应用预览产生重复 id */
function reidentifyElements(elements: readonly any[]): any[] {
  const idMap = new Map<string, string>();
  for (const el of elements) {
    if (el?.id && !idMap.has(el.id)) {
      idMap.set(el.id, newId("el"));
    }
  }
  const remap = (id: string | null | undefined) =>
    id && idMap.has(id) ? idMap.get(id)! : id ?? null;

  return elements.map((el) => {
    const copy: any = JSON.parse(JSON.stringify(el));
    copy.id = remap(el.id);
    copy.seed = Math.floor(Math.random() * 2_000_000_000) + 1;
    copy.versionNonce = Math.floor(Math.random() * 2_000_000_000) + 1;
    copy.version = 1;
    copy.updated = Date.now();
    if (copy.containerId !== undefined) {
      copy.containerId = remap(copy.containerId);
    }
    if (copy.frameId !== undefined) {
      copy.frameId = remap(copy.frameId);
    }
    if (Array.isArray(copy.boundElements)) {
      copy.boundElements = copy.boundElements
        .filter((b: any) => b && b.id)
        .map((b: any) => ({ ...b, id: remap(b.id) }));
    }
    if (copy.startBinding?.elementId) {
      copy.startBinding = { ...copy.startBinding, elementId: remap(copy.startBinding.elementId) };
    }
    if (copy.endBinding?.elementId) {
      copy.endBinding = { ...copy.endBinding, elementId: remap(copy.endBinding.elementId) };
    }
    return copy;
  });
}

function translateElements(elements: readonly any[], dx: number, dy: number): any[] {
  return elements.map((el) => ({
    ...el,
    x: el.x + dx,
    y: el.y + dy,
  }));
}

function getPageLiveElements(pageId: string): readonly any[] {
  const api = WB.getWhiteboardApi();
  const st = WB.getWhiteboardState();
  if (api && pageId === st.doc.activePageId) {
    return api.getSceneElements().filter((e) => !e.isDeleted);
  }
  const page = st.doc.pages.find((p) => p.id === pageId);
  return (page?.elements || []).filter((e: any) => !e.isDeleted);
}

export function getEffectiveCanvasBackgroundForPage(
  page?: { id?: string; appState?: { viewBackgroundColor?: string } } | null,
  overrideBg?: string,
): string {
  const st = WB.getWhiteboardState();
  const target = page || st.doc.pages.find((p) => p.id === st.doc.activePageId) || null;
  const isActive = !target?.id || target.id === st.doc.activePageId;
  const liveApp = isActive ? WB.getWhiteboardApi()?.getAppState() : null;
  const domTheme = typeof document !== "undefined" ? document.querySelector("[data-wb-theme]")?.getAttribute("data-wb-theme") : "";
  const natTheme = getNativeMenus()?.appTheme;
  const theme = String(
    liveApp?.theme ||
      (domTheme === "dark" || domTheme === "light" ? domTheme : "") ||
      (natTheme === "dark" || natTheme === "light" ? natTheme : "light"),
  );
  const rawBg = overrideBg || (isActive && liveApp?.viewBackgroundColor) || target?.appState?.viewBackgroundColor || "#ffffff";
  return resolveEffectiveCanvasBackground(rawBg, theme);
}

function getViewportSize(): { w: number; h: number } {
  const canvas = document.querySelector(".excalidraw__canvas");
  const w = (canvas as HTMLCanvasElement | null)?.clientWidth || window.innerWidth || 1280;
  const h = (canvas as HTMLCanvasElement | null)?.clientHeight || window.innerHeight - 60 || 720;
  return { w: Math.max(320, w), h: Math.max(240, h) };
}

/**
 * 计算画布上未被左侧工具栏、右侧 AI 面板和右侧属性栏遮挡的安全可视矩形（屏幕像素，相对画布左上角）。
 */
function getSafeViewportRegion(viewW: number, viewH: number) {
  const canvas = document.querySelector(".excalidraw__canvas") as HTMLCanvasElement | null;
  const cr = canvas?.getBoundingClientRect();
  const originX = cr?.left || 0;
  const originY = cr?.top || 0;

  let left = viewW >= 900 ? 96 : 24;
  const top = 64;
  let right = viewW - 16;
  const bottom = viewH - 24;

  for (const selector of [".wb-right-dock-region", ".wb-ai-panel"]) {
    const nodes = document.querySelectorAll(selector);
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i] as HTMLElement;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") {
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 200) {
        continue;
      }
      const localLeft = r.left - originX;
      const localRight = r.right - originX;
      // 右侧面板：左边缘在画布右半部且与右侧区域相交
      if (localLeft > viewW * 0.35 && localLeft < right && localRight > viewW * 0.5) {
        right = localLeft - 12;
      }
    }
  }

  const minSafeW = Math.min(280, viewW - 32);
  if (right - left < minSafeW) {
    left = 16;
    right = viewW - 16;
  }
  const safeW = Math.max(160, right - left);
  const safeH = Math.max(160, bottom - top);
  return {
    left,
    right: left + safeW,
    top,
    bottom: top + safeH,
    width: safeW,
    height: safeH,
    centerX: left + safeW / 2,
    centerY: top + safeH / 2,
  };
}

/**
 * 计算放置后的元素与视口参数：
 * - append：追加到现有内容右侧 80px（页面为空则放视口中心），超出视野时平移视口跟随
 * - replace：替换当前页图形并缩放居中
 */
function computePlacement(
  freshElements: any[],
  existingElements: readonly any[],
  mode: "append" | "replace" | "newPage",
  page: { viewport?: { scrollX: number; scrollY: number; zoom: { value: number } } },
) {
  if (!freshElements.length) {
    return { elements: [] as any[], viewport: undefined as any, selectedIds: {} as Record<string, boolean> };
  }
  const [minX, minY, maxX, maxY] = getCommonBounds(freshElements as any);
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const curScrollX = typeof page.viewport?.scrollX === "number" && Number.isFinite(page.viewport.scrollX) ? page.viewport.scrollX : 0;
  const curScrollY = typeof page.viewport?.scrollY === "number" && Number.isFinite(page.viewport.scrollY) ? page.viewport.scrollY : 0;
  const rawZoom = page.viewport?.zoom?.value;
  const curZoom = typeof rawZoom === "number" && Number.isFinite(rawZoom) && rawZoom > 0 ? rawZoom : 1;
  const { w: viewW, h: viewH } = getViewportSize();
  const safe = getSafeViewportRegion(viewW, viewH);

  const selectedIds: Record<string, boolean> = {};
  for (const el of freshElements) {
    selectedIds[el.id] = true;
  }

  if (mode === "append") {
    const alive = existingElements.filter((e: any) => !e.isDeleted);
    let dx = 0;
    let dy = 0;
    if (alive.length) {
      let exMaxX = -Infinity;
      let exMinY = Infinity;
      for (const el of alive) {
        exMaxX = Math.max(exMaxX, el.x + (el.width || 0));
        exMinY = Math.min(exMinY, el.y);
      }
      dx = exMaxX + 80 - minX;
      dy = exMinY - minY;
    } else {
      const vx = safe.centerX / curZoom - curScrollX;
      const vy = safe.centerY / curZoom - curScrollY;
      dx = vx - centerX;
      dy = vy - centerY;
    }
    const moved = translateElements(freshElements, dx, dy);
    const movedCenterX = centerX + dx;
    const movedCenterY = centerY + dy;

    // 判断目标是否完整落在未被面板遮挡的安全可视区内；screenX = (sceneX + scrollX) * zoom
    const visibleLeft = safe.left / curZoom - curScrollX;
    const visibleRight = safe.right / curZoom - curScrollX;
    const visibleTop = safe.top / curZoom - curScrollY;
    const visibleBottom = safe.bottom / curZoom - curScrollY;
    const inView =
      minX + dx >= visibleLeft + 16 &&
      maxX + dx <= visibleRight - 16 &&
      minY + dy >= visibleTop + 16 &&
      maxY + dy <= visibleBottom - 16;

    if (inView) {
      return { elements: moved, viewport: undefined, selectedIds };
    }
    return {
      elements: moved,
      viewport: {
        scrollX: safe.centerX / curZoom - movedCenterX,
        scrollY: safe.centerY / curZoom - movedCenterY,
        zoom: curZoom,
      },
      selectedIds,
    };
  }

  // replace 或 newPage：平移到包围盒中心为原点，再缩放居中到未被面板遮挡的安全区域
  const centered = translateElements(freshElements, -centerX, -centerY);
  const zoom = Math.min(1.5, Math.max(0.08, Math.min((safe.width - 64) / width, (safe.height - 64) / height)));
  return {
    elements: centered,
    viewport: { scrollX: safe.centerX / zoom, scrollY: safe.centerY / zoom, zoom },
    selectedIds,
  };
}

function resolvePageId(args: any): string {
  const st = WB.getWhiteboardState();
  if (args?.pageId) {
    const byId = st.doc.pages.find((p) => p.id === args.pageId);
    if (byId) {
      return byId.id;
    }
    const byNameFallback = st.doc.pages.find((p) => p.name === args.pageId);
    if (byNameFallback) {
      return byNameFallback.id;
    }
    throw new Error(`找不到页面 pageId=${args.pageId}`);
  }
  if (args?.pageName) {
    const p = st.doc.pages.find((pg) => pg.name === args.pageName);
    if (!p) {
      throw new Error(`找不到页面「${args.pageName}」`);
    }
    return p.id;
  }
  return st.doc.activePageId;
}

async function placeElementsOnTarget(
  elements: any[],
  files: Record<string, any> | undefined,
  args: any,
) {
  const st = WB.getWhiteboardState();
  let mode: "append" | "replace" | "newPage" = "append";
  if (args.mode === "replace" || args.mode === "newPage") {
    mode = args.mode;
  } else if (args.mode === "current") {
    mode = "append";
  }

  const bg = typeof args.backgroundColor === "string" && args.backgroundColor.trim() ? args.backgroundColor.trim() : undefined;
  if (mode === "newPage") {
    const storedBg = bg || "#ffffff";
    const effectiveBg = getEffectiveCanvasBackgroundForPage(st.doc.pages.find((p) => p.id === st.doc.activePageId), storedBg);
    const adaptedNewPageElements = adaptElementsForBackground(elements, effectiveBg);
    const pageId = await WB.aiCreatePage({
      name: args.pageName || "AI 生成图形",
      activate: true,
      backgroundColor: storedBg,
    });
    // 新建页初始为空，直接放置全部新元素（以原点居中缩放显示，可 Ctrl+Z 撤回这批元素）
    const placement = computePlacement(adaptedNewPageElements, [], "newPage", {
      viewport: { scrollX: 0, scrollY: 0, zoom: { value: 1 } },
    });
    WB.aiWritePageElements(pageId, placement.elements, {
      files: files || {},
      backgroundColor: storedBg,
      viewport: placement.viewport,
      selectedElementIds: placement.selectedIds,
      captureUndo: true,
    });
    if (
      WB.getWhiteboardState().doc.activePageId === pageId &&
      WB.getWhiteboardState().mode !== "whiteboard"
    ) {
      WB.setMode("whiteboard");
    }
    return { ok: true, pageId, added: placement.elements.length, mode, pageName: WB.getWhiteboardState().doc.pages.find((p) => p.id === pageId)?.name };
  }

  const pageId = resolvePageId(args);
  // 非活跃页写元素时，为确保看到效果且触发正确撤销记录，切换到目标页（若用户显式指定了非当前页）
  if (pageId !== st.doc.activePageId && mode !== "append") {
    await WB.switchPage(pageId);
    await sleep(80);
  }

  const existing = getPageLiveElements(pageId);
  const targetPageBefore = WB.getWhiteboardState().doc.pages.find((p) => p.id === pageId) || st.doc.pages[0];
  const effectiveBg = bg ? getEffectiveCanvasBackgroundForPage(targetPageBefore, bg) : getEffectiveCanvasBackgroundForPage(targetPageBefore);
  const adaptedElements = adaptElementsForBackground(elements, effectiveBg);
  const liveApp = pageId === WB.getWhiteboardState().doc.activePageId ? WB.getWhiteboardApi()?.getAppState() : null;
  const placementPage = liveApp
    ? {
        ...targetPageBefore,
        viewport: { scrollX: liveApp.scrollX, scrollY: liveApp.scrollY, zoom: { value: liveApp.zoom?.value || 1 } },
      }
    : targetPageBefore;
  // 同时保留页面上已被标记删除的历史元素？updateScene 直接以非删除元素为准即可，保留原有非删除即可
  const placement = computePlacement(adaptedElements, existing, mode, placementPage);
  const existingAll =
    pageId === st.doc.activePageId && WB.getWhiteboardApi()
      ? WB.getWhiteboardApi()!.getSceneElements().filter((e) => !e.isDeleted)
      : existing;

  const finalElements =
    mode === "replace"
      ? placement.elements
      : [...existingAll, ...placement.elements];

  const page = WB.getWhiteboardState().doc.pages.find((p) => p.id === pageId)!;
  WB.aiWritePageElements(pageId, finalElements, {
    files: files || page.files || {},
    ...(bg ? { backgroundColor: bg } : {}),
    ...(placement.viewport ? { viewport: placement.viewport } : {}),
    selectedElementIds: placement.selectedIds,
    captureUndo: true,
  });
  if (
    WB.getWhiteboardState().doc.activePageId === pageId &&
    WB.getWhiteboardState().mode !== "whiteboard"
  ) {
    WB.setMode("whiteboard");
  }
  emitAiEvent("ai:applied", { kind: "shapes", pageId, count: placement.elements.length, mode });
  return {
    ok: true,
    pageId,
    pageName: page.name,
    added: placement.elements.length,
    totalElements: finalElements.length,
    mode,
    undoHint: "已写入画布，可按 Ctrl+Z 撤销本次生成",
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function convertSkeletonToElements(skeletonsRaw: any[]) {
  const cleaned = normalizeSkeletonList(skeletonsRaw, { roughness: 1 });
  const elements = convertToExcalidrawElements(cleaned as any, { regenerateIds: true });
  return { elements: elements as readonly any[], files: {} as Record<string, any> };
}

async function convertMermaidToElements(codeRaw: string) {
  const code = extractMermaid(codeRaw);
  const { elements: skeletons, files = {} } = await parseMermaidToExcalidrawLazy(code);
  const elements = convertToExcalidrawElements(skeletons as any, { regenerateIds: true }) as readonly any[];
  return { elements, files, mermaid: code };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("读取图片失败"));
    reader.readAsDataURL(blob);
  });
}

// ---------------------------------------------------------------------------
// 事件发射（供 window.WBAI.on 使用）
// ---------------------------------------------------------------------------

type AiEventListener = (payload: any) => void;
const eventListeners = new Map<string, Set<AiEventListener>>();

export function onAiEvent(event: string, cb: AiEventListener): () => void {
  if (!eventListeners.has(event)) {
    eventListeners.set(event, new Set());
  }
  eventListeners.get(event)!.add(cb);
  return () => offAiEvent(event, cb);
}

export function offAiEvent(event: string, cb: AiEventListener): void {
  eventListeners.get(event)?.delete(cb);
}

export function emitAiEvent(event: string, payload: any): void {
  for (const cb of [...(eventListeners.get(event) || [])]) {
    try {
      cb(payload);
    } catch {
      // ignore listener errors
    }
  }
}

// ---------------------------------------------------------------------------
// 浏览器工具主分发
// ---------------------------------------------------------------------------

export async function executeBrowserTool(rawName: string, args: any = {}): Promise<any> {
  const toolName = rawName;
  const meta = getToolMeta(toolName);

  // 内部工具（仅供桥接内部转换/读取调用）
  if (toolName === "__wb_convert") {
    if (args.kind === "mermaid") {
      const out = await convertMermaidToElements(String(args.code || ""));
      return { elements: out.elements, files: out.files };
    }
    const out = await convertSkeletonToElements(Array.isArray(args.skeletons) ? args.skeletons : []);
    return { elements: out.elements, files: out.files };
  }

  if (toolName === "__wb_read_note") {
    const pageId = resolvePageId(args);
    const page = WB.getWhiteboardState().doc.pages.find((p) => p.id === pageId)!;
    const nb = page.notebook || emptyNotebook();
    const note = nb.notes.find((n: any) => n.id === (args.noteId || nb.activeNoteId)) || nb.notes[0];
    return note
      ? { noteId: note.id, title: note.title, markdown: note.markdown || "", emoji: note.emoji }
      : { noteId: null, title: "", markdown: "" };
  }

  if (!meta) {
    throw new Error(`未知工具：${toolName}`);
  }
  assertValidJsonSchema(meta.inputSchema, args, toolName);

  switch (toolName) {
    case "wb_status": {
      const st = WB.getWhiteboardState();
      const active = st.doc.pages.find((p) => p.id === st.doc.activePageId) || st.doc.pages[0];
      return {
        ok: true,
        live: true,
        booted: st.booted,
        mode: st.mode,
        docId: st.doc.id,
        name: st.doc.name,
        activePageId: st.doc.activePageId,
        activePageName: active?.name,
        pageCount: st.doc.pages.length,
        viewBackgroundColor: getEffectiveCanvasBackgroundForPage(active),
        backgroundColor: getEffectiveCanvasBackgroundForPage(active),
        elementCount: (active?.elements || []).filter((e: any) => !e.isDeleted).length,
        saving: st.saving,
        dirty: st.dirty,
      };
    }

    case "wb_list_pages": {
      const st = WB.getWhiteboardState();
      return {
        docId: st.doc.id,
        name: st.doc.name,
        mode: st.mode,
        activePageId: st.doc.activePageId,
        pageCount: st.doc.pages.length,
        pages: st.doc.pages.map((p, index) => ({
          index: index + 1,
          id: p.id,
          name: p.name,
          elements: (p.elements || []).filter((e: any) => !e.isDeleted).length,
          hasMindmap: !!(p.mindmap && p.mindmap.rootId && p.mindmap.nodes?.[p.mindmap.rootId]),
          hasNotebook: !!(p.notebook && p.notebook.notes?.length),
          isActive: p.id === st.doc.activePageId,
        })),
      };
    }

    case "wb_create_page": {
      const pageId = await WB.aiCreatePage({
        name: args.name,
        activate: args.activate !== false,
        backgroundColor: args.backgroundColor,
      });
      const p = WB.getWhiteboardState().doc.pages.find((pg) => pg.id === pageId);
      return { ok: true, pageId, name: p?.name, activePageId: WB.getWhiteboardState().doc.activePageId };
    }

    case "wb_switch_page": {
      const pageId = resolvePageId(args);
      await WB.switchPage(pageId);
      return { ok: true, activePageId: WB.getWhiteboardState().doc.activePageId, pageId };
    }

    case "wb_rename_page": {
      const pageId = resolvePageId(args);
      WB.renamePage(pageId, args.name);
      const p = WB.getWhiteboardState().doc.pages.find((pg) => pg.id === pageId);
      return { ok: true, pageId, name: p?.name };
    }

    case "wb_get_canvas": {
      const pageId = resolvePageId(args);
      const page = WB.getWhiteboardState().doc.pages.find((p) => p.id === pageId)!;
      const alive = getPageLiveElements(pageId);
      const byId = new Map<string, any>(alive.map((el: any) => [el.id, el]));
      const elements = alive.map((el: any) => {
        if (args.detail === "full") {
          return el;
        }
        const boundTexts = (el.boundElements || [])
          .filter((b: any) => b.type === "text")
          .map((b: any) => byId.get(b.id)?.text)
          .filter(Boolean);
        const text = el.type === "text" ? el.text : boundTexts.join(" ") || undefined;
        const out: any = {
          id: el.id,
          type: el.type,
          x: Math.round(el.x),
          y: Math.round(el.y),
          width: Math.round(el.width || 0),
          height: Math.round(el.height || 0),
        };
        if (text) {
          out.text = String(text).slice(0, 120);
        }
        return out;
      });
      const liveAppForVp = pageId === WB.getWhiteboardState().doc.activePageId ? WB.getWhiteboardApi()?.getAppState() : null;
      const res: any = {
        pageId,
        pageName: page.name,
        count: elements.length,
        elements,
        viewBackgroundColor: getEffectiveCanvasBackgroundForPage(page),
        ...(liveAppForVp
          ? {
              zoom: liveAppForVp.zoom?.value || 1,
              viewport: {
                scrollX: liveAppForVp.scrollX,
                scrollY: liveAppForVp.scrollY,
                zoom: liveAppForVp.zoom?.value || 1,
              },
            }
          : {}),
      };
      if (args.includeMindmap && page.mindmap) {
        res.mindmapOutline = mindMapDataToOutline(page.mindmap as any);
      }
      if (args.includeNotes && page.notebook) {
        res.notes = (page.notebook.notes || []).map((n: any) => ({ id: n.id, title: n.title, chars: (n.markdown || "").length }));
      }
      return res;
    }

    case "wb_draw_shapes": {
      let elements: any[] = [];
      let files: Record<string, any> = args.files || {};
      if (Array.isArray(args.convertedElements) && args.convertedElements.length) {
        elements = reidentifyElements(args.convertedElements);
      } else if (Array.isArray(args.elements) && args.elements.length) {
        const conv = await convertSkeletonToElements(args.elements);
        elements = conv.elements as any[];
        files = { ...files, ...conv.files };
      } else {
        throw new Error("请提供 elements 骨架数组（或改用 prompt 让模型生成）");
      }
      const res = await placeElementsOnTarget(elements, files, args);
      return { ...res, sourceType: "skeleton" };
    }

    case "wb_insert_mermaid": {
      if (!args.code && !args.mermaid) {
        throw new Error("请提供 Mermaid code（或使用 prompt 生成）");
      }
      const conv = await convertMermaidToElements(args.code || args.mermaid);
      const res = await placeElementsOnTarget(conv.elements as any[], conv.files, args);
      return { ...res, sourceType: "mermaid" };
    }

    case "wb_update_elements": {
      const pageId = resolvePageId(args);
      const existing = getPageLiveElements(pageId);
      const patches = new Map<string, any>((args.patches || []).map((p: any) => [p.id, p]));
      let matched = 0;
      const next = (existing as any[]).map((el) => {
        const p = patches.get(el.id);
        if (!p) {
          return el;
        }
        matched++;
        const out: any = { ...el, version: (el.version || 1) + 1, versionNonce: Math.floor(Math.random() * 2_000_000_000) + 1, updated: Date.now() };
        for (const k of ["x", "y", "width", "height", "opacity", "strokeWidth"]) {
          if (typeof p[k] === "number") {
            out[k] = p[k];
          }
        }
        for (const k of ["strokeColor", "backgroundColor"]) {
          if (typeof p[k] === "string") {
            out[k] = p[k];
          }
        }
        if (typeof p.text === "string") {
          if (out.type === "text") {
            out.text = p.text;
            out.originalText = p.text;
          } else {
            out.__pendingText = p.text;
          }
        }
        return out;
      });
      const textUpdates = new Map<string, string>();
      for (const el of next) {
        if (el.__pendingText !== undefined) {
          const tb = (el.boundElements || []).find((b: any) => b.type === "text");
          if (tb) {
            textUpdates.set(tb.id, el.__pendingText);
          }
          delete el.__pendingText;
        }
      }
      const finalEls = next.map((el) =>
        textUpdates.has(el.id)
          ? { ...el, text: textUpdates.get(el.id)!, originalText: textUpdates.get(el.id)! }
          : el,
      );
      WB.aiWritePageElements(pageId, finalEls, { captureUndo: true });
      return { ok: true, pageId, updated: matched };
    }

    case "wb_delete_elements": {
      const pageId = resolvePageId(args);
      const existing = getPageLiveElements(pageId) as any[];
      const removeIds = new Set<string>(args.ids || []);
      for (const el of existing) {
        if (removeIds.has(el.id)) {
          for (const b of el.boundElements || []) {
            if (b.type === "text") removeIds.add(b.id);
          }
        }
      }
      const remaining = existing
        .filter((e) => !removeIds.has(e.id))
        .map((el) =>
          Array.isArray(el.boundElements)
            ? { ...el, boundElements: el.boundElements.filter((b: any) => !removeIds.has(b.id)) }
            : el,
        );
      WB.aiWritePageElements(pageId, remaining, { captureUndo: true });
      return { ok: true, pageId, deleted: existing.length - remaining.length, remaining: remaining.length };
    }

    case "wb_clear_page": {
      if (args.confirm !== true) {
        throw new Error("清空画布需要显式传 confirm=true");
      }
      const pageId = resolvePageId(args);
      WB.aiWritePageElements(pageId, [], { captureUndo: true });
      return { ok: true, pageId, cleared: true };
    }

    case "wb_get_mindmap": {
      const pageId = resolvePageId(args);
      const page = WB.getWhiteboardState().doc.pages.find((p) => p.id === pageId)!;
      const mm = page.mindmap || null;
      return {
        pageId,
        pageName: page.name,
        structure: mm?.structure || "mindmap",
        nodeCount: mm ? countMindMapNodes(mm as any) : 0,
        ...(args.format === "json" ? { mindmap: mm } : { outline: mm ? mindMapDataToOutline(mm as any) : "" }),
      };
    }

    case "wb_set_mindmap": {
      const structure: MindMapStructure = (["mindmap", "logic", "org"].includes(args.structure) ? args.structure : "mindmap") as MindMapStructure;
      let pageId: string;
      if (args.mode === "new") {
        pageId = await WB.aiCreatePage({ name: args.pageName || "AI 思维脑图", activate: true });
      } else {
        pageId = resolvePageId(args);
      }
      const page = WB.getWhiteboardState().doc.pages.find((p) => p.id === pageId)!;
      let nextMm: MindMapData;
      if (args.tree) {
        nextMm = treeToMindMapData(args.tree, structure) as any;
      } else {
        nextMm = outlineToMindMapData(args.outline || "", structure, args.rootText) as any;
      }
      if (args.merge && page.mindmap?.nodes) {
        const parentId = args.parentText ? findMindMapNodeByText(page.mindmap as any, args.parentText) : null;
        nextMm = mergeMindMaps({ ...page.mindmap, structure: page.mindmap.structure || structure } as any, nextMm as any, parentId) as any;
      }
      const normalized = normalizeMindMap(nextMm) || nextMm;
      WB.setPageMindmap(pageId, normalized);
      if (pageId === WB.getWhiteboardState().doc.activePageId && WB.getWhiteboardState().mode !== "mindmap") {
        WB.setMode("mindmap");
      }
      emitAiEvent("ai:applied", { kind: "mindmap", pageId, structure: normalized.structure });
      return {
        ok: true,
        pageId,
        structure: normalized.structure,
        nodeCount: countMindMapNodes(normalized as any),
        merge: !!args.merge,
      };
    }

    case "wb_get_notebook": {
      const pageId = resolvePageId(args);
      const page = WB.getWhiteboardState().doc.pages.find((p) => p.id === pageId)!;
      const nb: NotebookData = page.notebook || (emptyNotebook() as any);
      if (args.noteId) {
        const note = nb.notes.find((n) => n.id === args.noteId);
        if (!note) {
          throw new Error(`找不到笔记 noteId=${args.noteId}`);
        }
        return { pageId, note, folder: nb.folders.find((f) => f.id === note.folderId) || null };
      }
      let notes = nb.notes || [];
      if (args.folderTitle) {
        const fids = new Set(nb.folders.filter((f) => f.title === args.folderTitle).map((f) => f.id));
        notes = notes.filter((n) => n.folderId != null && fids.has(n.folderId));
      }
      return {
        pageId,
        activeNoteId: nb.activeNoteId,
        folders: nb.folders || [],
        notes: notes.map((n) => ({
          id: n.id,
          title: n.title,
          emoji: n.emoji,
          folderId: n.folderId,
          chars: (n.markdown || "").length,
          ...(args.includeContent ? { markdown: n.markdown } : {}),
        })),
      };
    }

    case "wb_write_note": {
      if (typeof args.markdown !== "string") {
        throw new Error("写入笔记需要 markdown 正文（或用 prompt 生成）");
      }
      const pageId = resolvePageId(args);
      const page = WB.getWhiteboardState().doc.pages.find((p) => p.id === pageId)!;
      const res = upsertNote((page.notebook as any) || null, {
        markdown: args.markdown,
        title: args.title,
        folderTitle: args.folderTitle,
        emoji: args.emoji,
        noteId: args.noteId,
        action: args.action || (args.noteId ? "rewrite" : "create"),
      });
      const normalized = normalizeNotebook(res.notebook) || (res.notebook as any);
      WB.setPageNotebook(pageId, normalized);
      if (pageId === WB.getWhiteboardState().doc.activePageId && WB.getWhiteboardState().mode !== "notebook") {
        WB.setMode("notebook");
      }
      emitAiEvent("ai:applied", { kind: "note", pageId, noteId: res.noteId });
      return { ok: true, pageId, noteId: res.noteId, title: res.title, action: res.action };
    }

    case "wb_export_view": {
      const api = WB.getWhiteboardApi();
      const st = WB.getWhiteboardState();
      const pageId = args.pageId || st.doc.activePageId;
      const page = st.doc.pages.find((p) => p.id === pageId);
      if (!page) {
        throw new Error(`找不到页面 ${pageId}`);
      }
      const elements =
        pageId === st.doc.activePageId && api
          ? (api.getSceneElements().filter((e) => !e.isDeleted) as any)
          : ((page.elements || []).filter((e: any) => !e.isDeleted) as any);
      if (!elements.length) {
        throw new Error("画布上没有可导出的图形");
      }
      const bg = args.backgroundColor ? getEffectiveCanvasBackgroundForPage(page, args.backgroundColor) : getEffectiveCanvasBackgroundForPage(page);
      const files = (api && pageId === st.doc.activePageId ? api.getFiles() : page.files) || {};
      const blob = (await exportScene({
        type: "png",
        data: {
          elements,
          appState: {
            viewBackgroundColor: bg,
          } as any,
          files: files as any,
        },
        config: {
          theme: "light",
          canvasBackgroundColor: bg,
          scale: 1,
          padding: 24,
          maxWidthOrHeight: args.maxWidth || 1600,
        } as any,
      } as any)) as unknown as Blob;
      const pngBase64 = await blobToBase64(blob);
      return {
        ok: true,
        pageId,
        mimeType: "image/png",
        bytes: blob.size,
        pngBase64,
      };
    }

    case "wb_set_mode": {
      WB.setMode(args.mode);
      return { ok: true, mode: args.mode };
    }

    case "wb_undo": {
      const nat = getNativeMenus();
      if (nat) {
        nat.undo();
        return { ok: true, undone: true };
      }
      return { ok: false, undone: false, message: "画布未就绪" };
    }

    default:
      throw new Error(`浏览器端未实现工具：${toolName}`);
  }
}

/** 供桥接结果处理：去除多余非序列化字段 */
export function sanitizeForJson(value: any): any {
  return JSON.parse(JSON.stringify(value ?? null));
}
