/**
 * 无限白板：单一工作区文档状态（三模式数据共存；内部保留 doc.pages 结构兼容旧文件与外部 AI 接口）、云端保存、本地草稿与启动恢复。
 *
 * 状态放在模块级 store（useSyncExternalStore 订阅），这样 ExcalidrawWrapper
 * 的初始化流程与顶部菜单栏 / 页面栏都能读写同一份文档。
 */

import { useSyncExternalStore } from "react";

import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { restoreElements } from "@excalidraw/excalidraw/data/restore";
import { createStore, get as idbGet, set as idbSet } from "idb-keyval";

import * as Cloud from "./cloud";
import * as Backup from "./backup";
import * as AiCanvas from "./ai-canvas";
import { hydrateAiCanvas, stripDocSnapshotAssets } from "./ai-canvas-assets";
import * as Focus from "./focus";
import * as History from "./history";
import * as MindMap from "./mindmap";
import * as Notebook from "./notebook";

import { WB_VERSION } from "./types";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import type { AiCanvasData } from "./ai-canvas";
import type { MindMapData } from "./mindmap";
import type { NotebookData } from "./notebook";
import type {
  CloudFileEntry,
  WhiteboardDoc,
  WhiteboardMode,
  WhiteboardPage,
  WhiteboardViewport,
} from "./types";

export type WhiteboardDialog =
  | { type: "open" }
  | { type: "saveAs" }
  | { type: "backup" }
  | { type: "history" }
  | { type: "help" };

export interface WhiteboardConfirm {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}

export interface CloudListState {
  loading: boolean;
  error: string | null;
  entries: CloudFileEntry[];
  loadedAt: number | null;
}

export interface WhiteboardToast {
  id: number;
  message: string;
  kind: "info" | "success" | "error";
}

/** 云端备份：配置、OAuth 令牌与各目标的最近备份状态 */
export interface BackupState {
  config: Backup.BackupConfig;
  tokens: Backup.BackupTokens;
  status: Backup.BackupStatusMap;
  /** Google Drive 已备份文件名 → 文件 id（避免每次重复查找） */
  gdriveFileIds: Record<string, string>;
}

/** 文档保存快照（历史版本）列表状态 */
export interface HistoryState {
  loading: boolean;
  error: string | null;
  /** 当前列表对应的云端文件 id */
  fileId: string | null;
  entries: History.SnapshotMeta[];
  loadedAt: number | null;
}

export interface WhiteboardState {
  /** 启动数据已载入（此前 OnChange 一律忽略） */
  booted: boolean;
  /** 当前工作模式：白板 / 思维脑图 */
  mode: WhiteboardMode;
  doc: WhiteboardDoc;
  /** 云端实际文件名（重命名后要删旧文件用） */
  remoteFileName: string | null;
  dirty: boolean;
  saving: boolean;
  saveError: string | null;
  savedAt: number | null;
  dialog: WhiteboardDialog | null;
  /** 全局搜索 / 命令面板（Ctrl+K）是否打开 */
  paletteOpen: boolean;
  confirm: WhiteboardConfirm | null;
  cloudList: CloudListState;
  history: HistoryState;
  backup: BackupState;
  toast: WhiteboardToast | null;
}

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function genPageId(): string {
  return `p${Cloud.randomId(8)}`;
}

function defaultViewport(): WhiteboardViewport {
  return { scrollX: 0, scrollY: 0, zoom: { value: 1 } };
}

function createPage(
  name: string,
  partial?: Partial<Omit<WhiteboardPage, "id" | "name">> & { id?: string },
): WhiteboardPage {
  return {
    id: partial?.id || genPageId(),
    name,
    elements: partial?.elements || [],
    files: partial?.files || {},
    appState: {
      viewBackgroundColor: partial?.appState?.viewBackgroundColor ?? "#ffffff",
    },
    viewport: partial?.viewport || defaultViewport(),
    ...(partial?.mindmap ? { mindmap: partial.mindmap } : {}),
    ...(partial?.notebook ? { notebook: partial.notebook } : {}),
    ...(partial?.aicanvas ? { aicanvas: partial.aicanvas } : {}),
  };
}

function createEmptyDoc(name = "未命名白板"): WhiteboardDoc {
  const page = createPage("页面 1");
  const now = Date.now();
  return {
    version: WB_VERSION,
    id: null,
    name,
    activePageId: page.id,
    pages: [page],
    createdAt: now,
    updatedAt: now,
  };
}

function getActivePage(doc: WhiteboardDoc): WhiteboardPage {
  return doc.pages.find((p) => p.id === doc.activePageId) || doc.pages[0];
}

/** 轻量内容指纹：元素 id/version/versionNonce/删除标记 + 背景色 + 图片数量 */
function computeSignature(
  elements: readonly any[] | undefined | null,
  files: BinaryFiles | undefined | null,
  viewBackgroundColor: string | undefined | null,
): string {
  let h = 0x811c9dc5 | 0;
  const mix = (n: number) => {
    h ^= n | 0;
    h = Math.imul(h, 0x01000193) | 0;
  };
  const mixStr = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      mix(s.charCodeAt(i));
    }
  };
  const list = elements || [];
  mix(list.length);
  for (let i = 0; i < list.length; i++) {
    const el: any = list[i];
    if (!el) {
      continue;
    }
    mixStr(String(el.id ?? ""));
    mix(el.version ?? 0);
    mix(el.versionNonce ?? 0);
    mix(el.isDeleted ? 1 : 0);
  }
  mixStr(String(viewBackgroundColor ?? ""));
  mix(files ? Object.keys(files).length : 0);
  return (h >>> 0).toString(36);
}

/**
 * 键排序后的稳定 JSON 序列化：用于比较脑图 / 笔记本数据是否真的变化
 * （不受对象属性插入顺序影响）。
 */
function stableStringify(value: any): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
    .join(",")}}`;
}

/**
 * 整份文档的内容指纹：文件名 + 当前页 + 每页的图形指纹 / 背景色 / 思维脑图 / 笔记本 / 图片。
 * 用于判断「当前文件相对上次保存是否有更改」：相同则不触发自动保存。
 */
export function computeDocSignature(doc: WhiteboardDoc): string {
  let h = 0x811c9dc5 | 0;
  const mix = (n: number) => {
    h ^= n | 0;
    h = Math.imul(h, 0x01000193) | 0;
  };
  const mixStr = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      mix(s.charCodeAt(i));
    }
  };
  mixStr(String(doc.name ?? ""));
  mixStr(String(doc.activePageId ?? ""));
  const pages = doc.pages || [];
  mix(pages.length);
  for (const p of pages) {
    mixStr(String(p.id ?? ""));
    mixStr(String(p.name ?? ""));
    const bg = p.appState?.viewBackgroundColor ?? "";
    mixStr(String(bg));
    mixStr(computeSignature(p.elements, p.files, bg));
    mixStr(p.mindmap ? stableStringify(p.mindmap) : "");
    mixStr(p.notebook ? stableStringify(p.notebook) : "");
    mixStr(p.aicanvas ? AiCanvas.aiCanvasSignature(p.aicanvas) : "");
    let fileCount = 0;
    for (const _f in p.files || {}) {
      fileCount++;
    }
    mix(fileCount);
  }
  return (h >>> 0).toString(36);
}

function collectUsedFiles(
  elements: readonly any[] | undefined | null,
  files: BinaryFiles | undefined | null,
): BinaryFiles {
  const out: BinaryFiles = {};
  if (!files) {
    return out;
  }
  const list = elements || [];
  for (let i = 0; i < list.length; i++) {
    const fid = (list[i] as any)?.fileId;
    if (typeof fid === "string" && files[fid] && !out[fid]) {
      out[fid] = files[fid];
    }
  }
  return out;
}

/** 清掉编辑中的文字会话（切页 / 换文件前调用） */
function commitTextEditing() {
  try {
    const wysiwyg = document.querySelector<HTMLElement>(".excalidraw-wysiwyg");
    if (wysiwyg) {
      wysiwyg.blur();
    }
  } catch {
    // ignore
  }
}

function pickPreservedAppState(appState: AppState): Partial<AppState> {
  const a: any = appState;
  const picked: any = {
    currentItemStrokeColor: a.currentItemStrokeColor,
    currentItemBackgroundColor: a.currentItemBackgroundColor,
    currentItemFillStyle: a.currentItemFillStyle,
    currentItemStrokeWidth: a.currentItemStrokeWidth,
    currentItemStrokeStyle: a.currentItemStrokeStyle,
    currentItemRoughness: a.currentItemRoughness,
    currentItemOpacity: a.currentItemOpacity,
    currentItemFontFamily: a.currentItemFontFamily,
    currentItemFontSize: a.currentItemFontSize,
    currentItemTextAlign: a.currentItemTextAlign,
    currentItemVerticalAlign: a.currentItemVerticalAlign,
    currentItemRoundnessValue: a.currentItemRoundnessValue,
    gridModeEnabled: a.gridModeEnabled,
    gridType: a.gridType,
    gridSize: a.gridSize,
    gridStep: a.gridStep,
  };
  for (const k of Object.keys(picked)) {
    if (picked[k] === undefined) {
      delete picked[k];
    }
  }
  return picked;
}

// ---------------------------------------------------------------------------
// 状态容器
// ---------------------------------------------------------------------------

const MODE_KEY = "infinite-whiteboard:mode";

function loadInitialMode(): WhiteboardMode {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === "mindmap" || saved === "notebook" || saved === "ai-canvas" ? saved : "whiteboard";
  } catch {
    return "whiteboard";
  }
}

let state: WhiteboardState = {
  booted: false,
  mode: loadInitialMode(),
  doc: createEmptyDoc(),
  remoteFileName: null,
  dirty: false,
  saving: false,
  saveError: null,
  savedAt: null,
  dialog: null,
  paletteOpen: false,
  confirm: null,
  cloudList: { loading: false, error: null, entries: [], loadedAt: null },
  history: { loading: false, error: null, fileId: null, entries: [], loadedAt: null },
  backup: loadInitialBackupState(),
  toast: null,
};

/** 切换当前工作区内的工作视图（白板 / 思维脑图 / 笔记本），只切视图不清空三份数据，并记住上次的选择 */
export function setMode(mode: WhiteboardMode): void {
  const st = state;
  if (st.mode === mode) {
    return;
  }
  if (mode === "mindmap" || mode === "notebook" || mode === "ai-canvas") {
    // 进入脑图 / 笔记本 / AI 画板模式前先结束画布上的文字编辑，避免快捷键串到画布
    commitTextEditing();
  }
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // ignore
  }
  setState({ mode });
}

// ---------------------------------------------------------------------------
// 全局搜索 / 命令面板（Ctrl+K）与跨模式定位
// ---------------------------------------------------------------------------

export function openPalette(): void {
  if (state.paletteOpen) {
    return;
  }
  commitTextEditing();
  setState({ paletteOpen: true });
}

export function closePalette(): void {
  if (!state.paletteOpen) {
    return;
  }
  setState({ paletteOpen: false });
}

export function togglePalette(): void {
  if (state.paletteOpen) {
    closePalette();
  } else {
    openPalette();
  }
}

/** 定位到白板画布上的某个文本 / 图形元素：切回白板模式、选中并移到视口中央 */
export function focusWhiteboardElement(elementId: string): boolean {
  const st = state;
  if (!st.booted) {
    return false;
  }
  if (st.mode !== "whiteboard") {
    setMode("whiteboard");
  }
  const active = getWhiteboardApi();
  if (!active) {
    return false;
  }
  const page = getActivePage(st.doc);
  const el = (page.elements || []).find(
    (e: any) => e && e.id === elementId && !e.isDeleted,
  );
  if (!el) {
    return false;
  }
  try {
    active.selection.select([elementId]);
    active.setViewport({
      target: el as any,
      fit: "none",
      animation: { duration: 280 },
    });
    return true;
  } catch {
    return false;
  }
}

/** 定位到脑图节点：切到脑图模式，自动展开祖先分支、选中并居中 */
export function focusMindmapNode(nodeId: string): void {
  if (state.mode !== "mindmap") {
    setMode("mindmap");
  }
  Focus.requestMindmapFocus(nodeId);
}

/** 定位到 AI 画板上的某个生图节点：切到 AI 画板模式，选中并居中 */
export function focusAiCanvasNode(nodeId: string): void {
  if (state.mode !== "ai-canvas") {
    setMode("ai-canvas");
  }
  Focus.requestAiCanvasFocus(nodeId);
}

/** 定位到笔记里的某处内容：切到笔记模式，切到对应笔记并滚动到命中行 */
export function focusNotebookLocation(
  noteId: string,
  line: number,
  query?: string,
): void {
  if (state.mode !== "notebook") {
    setMode("notebook");
  }
  Focus.requestNotebookFocus({ noteId, line, query });
}

/**
 * 更新指定页面的思维脑图数据（与白板图形一起存在页面里，随云端保存 / 草稿 / 备份一起走）。
 */
export function setPageMindmap(pageId: string, mindmap: MindMapData): void {
  const st = state;
  if (!st.booted) {
    return;
  }
  if (!st.doc.pages.some((p) => p.id === pageId)) {
    return;
  }
  const pages = st.doc.pages.map((p) =>
    p.id === pageId ? { ...p, mindmap } : p,
  );
  const doc: WhiteboardDoc = { ...st.doc, pages, updatedAt: Date.now() };
  changeSeq++;
  setState({ doc, dirty: true });
  writeSession(doc, st.remoteFileName, true, st.savedAt);
  scheduleDraftSave();
}

/**
 * 更新指定页面的笔记本数据（Markdown 文字笔记，与白板 / 脑图一起存在页面里，随云端保存 / 草稿 / 备份一起走）。
 */
export function setPageNotebook(pageId: string, notebook: NotebookData): void {
  const st = state;
  if (!st.booted) {
    return;
  }
  if (!st.doc.pages.some((p) => p.id === pageId)) {
    return;
  }
  const pages = st.doc.pages.map((p) =>
    p.id === pageId ? { ...p, notebook } : p,
  );
  const doc: WhiteboardDoc = { ...st.doc, pages, updatedAt: Date.now() };
  changeSeq++;
  setState({ doc, dirty: true });
  writeSession(doc, st.remoteFileName, true, st.savedAt);
  scheduleDraftSave();
}

/**
 * 更新指定页面的 AI 画板数据（生图节点 / 连线 / 图片，随云端保存 / 草稿 / 备份一起走）。
 */
export function setPageAiCanvas(pageId: string, aicanvas: AiCanvasData): void {
  const st = state;
  if (!st.booted) {
    return;
  }
  if (!st.doc.pages.some((p) => p.id === pageId)) {
    return;
  }
  const pages = st.doc.pages.map((p) =>
    p.id === pageId ? { ...p, aicanvas } : p,
  );
  const doc: WhiteboardDoc = { ...st.doc, pages, updatedAt: Date.now() };
  changeSeq++;
  setState({ doc, dirty: true });
  writeSession(doc, st.remoteFileName, true, st.savedAt);
  scheduleDraftSave();
}

function loadInitialBackupState(): BackupState {
  return {
    config: Backup.loadBackupConfig(),
    tokens: Backup.loadBackupTokens(),
    status: Backup.defaultBackupStatus(),
    gdriveFileIds: Backup.loadGdriveFileIds(),
  };
}

const listeners = new Set<() => void>();

function setState(patch: Partial<WhiteboardState>) {
  state = { ...state, ...patch };
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

export function getWhiteboardState(): WhiteboardState {
  return state;
}

export function subscribeWhiteboard(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWhiteboard(): WhiteboardState {
  return useSyncExternalStore(
    subscribeWhiteboard,
    getWhiteboardState,
    getWhiteboardState,
  );
}

let api: ExcalidrawImperativeAPI | null = null;
let applying = false;
let lastSignature = "";
/** 上次成功保存到云端时的整份文档内容指纹（空串 = 尚无基准，需要保存） */
let lastSavedSignature = "";
let changeSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let draftTimer: ReturnType<typeof setTimeout> | null = null;

export function registerWhiteboardAPI(next: ExcalidrawImperativeAPI | null) {
  api = next;
}

// ---------------------------------------------------------------------------
// 本地草稿（IndexedDB）与启动会话（localStorage）
// ---------------------------------------------------------------------------

const SESSION_KEY = "infinite-whiteboard:session";
const draftStore = createStore("infinite-whiteboard-db", "wb-store");

interface StoredSession {
  fileId: string | null;
  remoteFileName: string | null;
  name: string;
  dirty: boolean;
  savedAt: number | null;
}

function readSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) {
      return null;
    }
    const s = JSON.parse(raw);
    if (!s || typeof s !== "object") {
      return null;
    }
    return {
      fileId: typeof s.fileId === "string" && s.fileId ? s.fileId : null,
      remoteFileName:
        typeof s.remoteFileName === "string" && s.remoteFileName
          ? s.remoteFileName
          : null,
      name: typeof s.name === "string" ? s.name : "未命名白板",
      dirty: !!s.dirty,
      savedAt: typeof s.savedAt === "number" ? s.savedAt : null,
    };
  } catch {
    return null;
  }
}

function writeSession(
  doc: WhiteboardDoc,
  remoteFileName: string | null,
  dirty: boolean,
  savedAt: number | null,
) {
  try {
    const session: StoredSession = {
      fileId: doc.id,
      remoteFileName: doc.id ? remoteFileName : null,
      name: doc.name,
      dirty,
      savedAt,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors (private mode / quota)
  }
}

async function readDraft(): Promise<any | null> {
  try {
    return (await idbGet("draft", draftStore)) ?? null;
  } catch {
    return null;
  }
}

async function writeDraft(doc: WhiteboardDoc): Promise<void> {
  try {
    await idbSet("draft", JSON.parse(JSON.stringify(doc)), draftStore);
  } catch {
    // ignore quota / clone errors
  }
}

function scheduleDraftSave(delay = 650) {
  if (draftTimer) {
    clearTimeout(draftTimer);
  }
  draftTimer = setTimeout(() => {
    draftTimer = null;
    const st = state;
    if (!st.booted) {
      return;
    }
    void writeDraft(st.doc);
    writeSession(st.doc, st.remoteFileName, st.dirty, st.savedAt);
  }, delay);
}

function flushDraftNow() {
  if (draftTimer) {
    clearTimeout(draftTimer);
    draftTimer = null;
  }
  const st = state;
  if (!st.booted) {
    return;
  }
  void writeDraft(st.doc);
  writeSession(st.doc, st.remoteFileName, st.dirty, st.savedAt);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushDraftNow);
  window.addEventListener("beforeunload", flushDraftNow);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      flushDraftNow();
    }
  });
}

// ---------------------------------------------------------------------------
// 场景读取 / 应用
// ---------------------------------------------------------------------------

function pageToInitialScene(
  page: WhiteboardPage,
): ExcalidrawInitialDataState {
  return {
    elements: restoreElements(page.elements as any, null, {
      repairBindings: true,
    }) as any,
    appState: {
      viewBackgroundColor: page.appState?.viewBackgroundColor ?? "#ffffff",
      scrollX: page.viewport?.scrollX ?? 0,
      scrollY: page.viewport?.scrollY ?? 0,
      zoom: { value: page.viewport?.zoom?.value ?? 1 },
    } as any,
    files: (page.files || {}) as any,
  };
}

function applyPageToCanvas(page: WhiteboardPage, prevAppState: AppState | null) {
  if (!api) {
    return;
  }
  api.resetScene({ resetLoadingState: false });
  const elements = restoreElements(page.elements as any, null, {
    repairBindings: true,
  });
  const files = Object.values(page.files || {}) as BinaryFileData[];
  if (files.length) {
    api.addFiles(files);
  }
  const preserved = prevAppState ? pickPreservedAppState(prevAppState) : {};
  api.updateScene({
    elements: elements as any,
    appState: {
      ...preserved,
      viewBackgroundColor: page.appState?.viewBackgroundColor ?? "#ffffff",
      scrollX: page.viewport?.scrollX ?? 0,
      scrollY: page.viewport?.scrollY ?? 0,
      zoom: { value: page.viewport?.zoom?.value ?? 1 } as any,
      openDialog: null,
      openSidebar: null,
      contextMenu: null,
    } as any,
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}

/** 把当前画布内容快照回当前页（不改 dirty 状态） */
function captureActivePage() {
  if (!api || applying) {
    return;
  }
  const app = api.getAppState();
  const elements = api.getSceneElements() as readonly ExcalidrawElement[];
  const files = api.getFiles();
  lastSignature = computeSignature(elements, files, app.viewBackgroundColor);
  const st = state;
  const usedFiles = collectUsedFiles(elements, files);
  const pages = st.doc.pages.map((p) =>
    p.id === st.doc.activePageId
      ? {
          ...p,
          elements,
          files: usedFiles,
          appState: {
            ...p.appState,
            viewBackgroundColor: app.viewBackgroundColor,
          },
          viewport: {
            scrollX: app.scrollX,
            scrollY: app.scrollY,
            zoom: { value: app.zoom.value },
          },
        }
      : p,
  );
  setState({ doc: { ...st.doc, pages, updatedAt: Date.now() } });
}

function refreshBaselineFromApi() {
  if (!api) {
    return;
  }
  const app = api.getAppState();
  lastSignature = computeSignature(
    api.getSceneElements() as any,
    api.getFiles(),
    app.viewBackgroundColor,
  );
}

async function applyPageWithSuppression(
  page: WhiteboardPage,
  prevAppState: AppState | null,
) {
  applying = true;
  try {
    applyPageToCanvas(page, prevAppState);
    // 等 Excalidraw 完成这批状态提交（onChange 会在提交后触发）
    await sleep(150);
  } finally {
    refreshBaselineFromApi();
    applying = false;
  }
}

/**
 * Excalidraw 每次渲染都会回调 onChange（光标移动、选中变化也算）。
 * 只在内容指纹变化时更新当前页并标记未保存。
 */
export function notifySceneChange(
  elements: readonly any[],
  appState: AppState,
  files: BinaryFiles,
) {
  const st = state;
  if (!st.booted || applying || !api) {
    return;
  }
  const sig = computeSignature(
    elements,
    files,
    appState?.viewBackgroundColor,
  );
  if (sig === lastSignature) {
    return;
  }
  lastSignature = sig;
  changeSeq++;
  const usedFiles = collectUsedFiles(elements, files);
  const pages = st.doc.pages.map((p) =>
    p.id === st.doc.activePageId
      ? {
          ...p,
          elements: elements as readonly ExcalidrawElement[],
          files: usedFiles,
          appState: {
            ...p.appState,
            viewBackgroundColor: appState.viewBackgroundColor,
          },
          viewport: {
            scrollX: appState.scrollX,
            scrollY: appState.scrollY,
            zoom: { value: appState.zoom?.value ?? 1 },
          },
        }
      : p,
  );
  const doc: WhiteboardDoc = { ...st.doc, pages, updatedAt: Date.now() };
  setState({ doc, dirty: true });
  writeSession(doc, st.remoteFileName, true, st.savedAt);
  scheduleDraftSave();
}

// ---------------------------------------------------------------------------
// AI 工具总线专用写入接口（统一走现有保存/草稿链路，保证 Ctrl+Z 撤销一致性）
// ---------------------------------------------------------------------------

export function getWhiteboardApi(): ExcalidrawImperativeAPI | null {
  return api;
}

/** 仅更新 store 文档中指定页面的字段（不触碰当前画布场景，用于非活跃页写入） */
export function aiPatchPageMeta(
  pageId: string,
  patch: Partial<Omit<WhiteboardPage, "id" | "name">>,
): void {
  const st = state;
  if (!st.booted || !st.doc.pages.some((p) => p.id === pageId)) {
    return;
  }
  const pages = st.doc.pages.map((p) =>
    p.id === pageId ? { ...p, ...patch } : p,
  );
  const doc: WhiteboardDoc = { ...st.doc, pages, updatedAt: Date.now() };
  changeSeq++;
  setState({ doc, dirty: true });
  writeSession(doc, st.remoteFileName, true, st.savedAt);
  scheduleDraftSave(200);
}

/**
 * 向指定页面写入元素：
 * - 当前活跃页：走 api.updateScene（captureUpdate: IMMEDIATELY），作为一次撤销单元记入 Excalidraw 历史；
 * - 非活跃页：直接更新该页 elements，不抢占用户正在编辑的屏幕。
 */
export function aiWritePageElements(
  pageId: string,
  elements: readonly any[],
  opts?: {
    files?: Record<string, any>;
    backgroundColor?: string;
    viewport?: { scrollX: number; scrollY: number; zoom: number };
    selectedElementIds?: Record<string, boolean>;
    captureUndo?: boolean;
  },
): void {
  const st = state;
  if (!st.booted) {
    return;
  }
  const page = st.doc.pages.find((p) => p.id === pageId);
  if (!page) {
    return;
  }
  const isActive = pageId === st.doc.activePageId;
  if (isActive && api) {
    commitTextEditing();
    const app = api.getAppState();
    const appStatePatch: any = {};
    if (opts?.backgroundColor) {
      appStatePatch.viewBackgroundColor = opts.backgroundColor;
    }
    if (opts?.viewport) {
      appStatePatch.scrollX = opts.viewport.scrollX;
      appStatePatch.scrollY = opts.viewport.scrollY;
      appStatePatch.zoom = { value: opts.viewport.zoom };
    }
    if (opts?.selectedElementIds) {
      appStatePatch.selectedElementIds = opts.selectedElementIds;
    }
    api.updateScene({
      elements: elements as any,
      ...(Object.keys(appStatePatch).length ? { appState: appStatePatch } : {}),
      captureUpdate:
        opts?.captureUndo === false
          ? CaptureUpdateAction.NEVER
          : CaptureUpdateAction.IMMEDIATELY,
    });
    // 立即快照同步到 doc（不等下一轮 onChange 异步触发）
    const files = (opts?.files || api.getFiles() || {}) as any;
    const usedFiles = collectUsedFiles(elements as any, files);
    refreshBaselineFromApi();
    const curApp = api.getAppState();
    const pages = st.doc.pages.map((p) =>
      p.id === pageId
        ? {
            ...p,
            elements: elements as readonly ExcalidrawElement[],
            files: usedFiles,
            appState: {
              ...p.appState,
              viewBackgroundColor: curApp.viewBackgroundColor,
            },
            viewport: {
              scrollX: curApp.scrollX,
              scrollY: curApp.scrollY,
              zoom: { value: curApp.zoom.value },
            },
          }
        : p,
    );
    const doc: WhiteboardDoc = { ...st.doc, pages, updatedAt: Date.now() };
    changeSeq++;
    setState({ doc, dirty: true });
    writeSession(doc, st.remoteFileName, true, st.savedAt);
    scheduleDraftSave(200);
    void app;
    return;
  }

  const nextFiles =
    opts?.files !== undefined
      ? { ...page.files, ...opts.files }
      : page.files;
  const nextPage: WhiteboardPage = {
    ...page,
    elements: elements as readonly ExcalidrawElement[],
    files: nextFiles,
    appState: {
      ...page.appState,
      ...(opts?.backgroundColor
        ? { viewBackgroundColor: opts.backgroundColor }
        : {}),
    },
    ...(opts?.viewport
      ? {
          viewport: {
            scrollX: opts.viewport.scrollX,
            scrollY: opts.viewport.scrollY,
            zoom: { value: opts.viewport.zoom },
          },
        }
      : {}),
  };
  const pages = st.doc.pages.map((p) => (p.id === pageId ? nextPage : p));
  const doc: WhiteboardDoc = { ...st.doc, pages, updatedAt: Date.now() };
  changeSeq++;
  setState({ doc, dirty: true });
  writeSession(doc, st.remoteFileName, true, st.savedAt);
  scheduleDraftSave(200);
}

/** AI 新建页面（可命名、可指定是否切换激活，返回新 pageId） */
export async function aiCreatePage(options?: {
  name?: string;
  activate?: boolean;
  backgroundColor?: string;
}): Promise<string> {
  const st = state;
  if (!st.booted || !api || applying) {
    throw new Error("画布尚未就绪或正在切换页面，请稍后重试");
  }
  const prevApp = api.getAppState();
  commitTextEditing();
  await sleep(60);
  captureActivePage();

  const rawName = String(options?.name || "").trim().slice(0, 30);
  let base = rawName || "AI 生成页面";
  const names = new Set(state.doc.pages.map((p) => p.name));
  if (names.has(base)) {
    let n = 2;
    while (names.has(`${base} ${n}`)) {
      n++;
    }
    base = `${base} ${n}`;
  }
  const page = createPage(base, {
    appState: { viewBackgroundColor: options?.backgroundColor || "#ffffff" },
  });
  const activate = options?.activate !== false;
  const s2 = state;
  const doc: WhiteboardDoc = {
    ...s2.doc,
    pages: [...s2.doc.pages, page],
    activePageId: activate ? page.id : s2.doc.activePageId,
    updatedAt: Date.now(),
  };
  changeSeq++;
  setState({ doc, dirty: true });
  writeSession(doc, s2.remoteFileName, true, s2.savedAt);
  if (activate) {
    await applyPageWithSuppression(page, prevApp);
  }
  scheduleDraftSave(200);
  return page.id;
}

// ---------------------------------------------------------------------------
// 启动：自动打开"上次未保存的文件"（草稿优先），否则打开上次的云端文件
// ---------------------------------------------------------------------------

function normalizeDoc(raw: any, fallbackName: string): WhiteboardDoc | null {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.pages)) {
    return null;
  }
  const pages: WhiteboardPage[] = [];
  for (let i = 0; i < raw.pages.length; i++) {
    const p = raw.pages[i];
    if (!p || typeof p !== "object") {
      continue;
    }
    const page = createPage(
      typeof p.name === "string" && p.name.trim()
        ? p.name.trim().slice(0, 30)
        : `页面 ${i + 1}`,
      {
        id: typeof p.id === "string" && p.id ? p.id : undefined,
        elements: Array.isArray(p.elements) ? p.elements : [],
        files:
          p.files && typeof p.files === "object" && !Array.isArray(p.files)
            ? p.files
            : {},
        appState: {
          viewBackgroundColor:
            typeof p.appState?.viewBackgroundColor === "string"
              ? p.appState.viewBackgroundColor
              : "#ffffff",
        },
        viewport: {
          scrollX:
            typeof p.viewport?.scrollX === "number" ? p.viewport.scrollX : 0,
          scrollY:
            typeof p.viewport?.scrollY === "number" ? p.viewport.scrollY : 0,
          zoom: {
            value:
              typeof p.viewport?.zoom?.value === "number" &&
              p.viewport.zoom.value > 0
                ? p.viewport.zoom.value
                : 1,
          },
        },
        mindmap: MindMap.normalizeMindMap(p.mindmap) ?? undefined,
        notebook: Notebook.normalizeNotebook(p.notebook) ?? undefined,
        aicanvas: AiCanvas.normalizeAiCanvas(p.aicanvas) ?? undefined,
      },
    );
    pages.push(page);
  }
  if (!pages.length) {
    return null;
  }
  // 去重页面 id
  const seen = new Set<string>();
  for (const p of pages) {
    while (seen.has(p.id)) {
      p.id = genPageId();
    }
    seen.add(p.id);
  }
  const activePageId = pages.some((p) => p.id === raw.activePageId)
    ? raw.activePageId
    : pages[0].id;
  return {
    version: WB_VERSION,
    id: typeof raw.id === "string" && raw.id ? raw.id : null,
    name:
      typeof raw.name === "string" && raw.name.trim()
        ? Cloud.sanitizeDocName(raw.name)
        : fallbackName,
    activePageId,
    pages,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
  };
}

export type BootResult =
  | { mode: "scene"; scene: ExcalidrawInitialDataState }
  | { mode: "legacy" };

function bootWithDoc(
  doc: WhiteboardDoc,
  opts: {
    remoteFileName: string | null;
    dirty: boolean;
    savedAt: number | null;
    saveError?: string | null;
  },
): BootResult {
  const page = getActivePage(doc);
  const scene = pageToInitialScene(page);
  lastSignature = computeSignature(
    scene.elements as any,
    scene.files as any,
    (scene.appState as any)?.viewBackgroundColor,
  );
  // 干净打开的文件以当前内容作为「已保存」基准；草稿 / 未保存恢复没有基准
  lastSavedSignature = opts.dirty ? "" : computeDocSignature(doc);
  setState({
    booted: true,
    doc,
    remoteFileName: opts.remoteFileName,
    dirty: opts.dirty,
    savedAt: opts.savedAt,
    saveError: opts.saveError ?? null,
    saving: false,
    dialog: null,
    confirm: null,
  });
  writeSession(doc, opts.remoteFileName, opts.dirty, opts.savedAt);
  void writeDraft(doc);
  flushBackupAfterBoot();
  return { mode: "scene", scene };
}

export async function bootWhiteboard(): Promise<BootResult> {
  const session = readSession();
  if (session) {
    // 1) 上次有未保存的修改 → 自动打开本地草稿
    if (session.dirty) {
      const draft = normalizeDoc(await readDraft(), session.name);
      if (draft) {
        draft.id = session.fileId;
        const remote =
          session.remoteFileName ||
          (draft.id ? Cloud.buildRemoteFileName(draft.name, draft.id) : null);
        return bootWithDoc(draft, {
          remoteFileName: remote,
          dirty: true,
          savedAt: session.savedAt,
        });
      }
    }
    // 2) 已保存到云端的新文件 / 已保存过的文件 → 从云端打开
    if (session.fileId) {
      const remote =
        session.remoteFileName ||
        Cloud.buildRemoteFileName(session.name, session.fileId);
      try {
        const raw = await Cloud.fetchCloudDoc(remote);
        const doc = normalizeDoc(raw, session.name);
        if (doc) {
          doc.id = session.fileId;
          return bootWithDoc(doc, {
            remoteFileName: remote,
            dirty: false,
            savedAt: session.savedAt,
          });
        }
      } catch (error: any) {
        // 云端不可用：退回本地草稿（标记为未保存），没有草稿才回退到旧逻辑
        const draft = normalizeDoc(await readDraft(), session.name);
        if (draft) {
          draft.id = session.fileId;
          return bootWithDoc(draft, {
            remoteFileName: remote,
            dirty: true,
            savedAt: session.savedAt,
            saveError: "无法连接云端，已打开本地缓存",
          });
        }
      }
    } else {
      // 尚未保存过云端的"新白板"（可能还是空白的）→ 读本地草稿
      const draft = normalizeDoc(await readDraft(), session.name);
      if (draft) {
        draft.id = null;
        return bootWithDoc(draft, {
          remoteFileName: null,
          dirty: !!session.dirty,
          savedAt: session.savedAt,
        });
      }
    }
  }
  return { mode: "legacy" };
}

/**
 * 把 Excalidraw 初始化出来的场景（旧版本地数据 / 外链分享）收编为文档的第一页，
 * 作为"未保存的文件"落到草稿，下次启动自动恢复。
 */
export function adoptInitialScene(
  scene: ExcalidrawInitialDataState | null,
): void {
  if (state.booted) {
    return;
  }
  const elements = ((scene as any)?.elements || []) as readonly any[];
  const appState: any = (scene as any)?.appState || {};
  const files: BinaryFiles = ((scene as any)?.files || {}) as BinaryFiles;
  const page = createPage("页面 1", {
    elements: elements as readonly ExcalidrawElement[],
    files,
    appState: {
      viewBackgroundColor:
        typeof appState.viewBackgroundColor === "string"
          ? appState.viewBackgroundColor
          : "#ffffff",
    },
    viewport: {
      scrollX: typeof appState.scrollX === "number" ? appState.scrollX : 0,
      scrollY: typeof appState.scrollY === "number" ? appState.scrollY : 0,
      zoom: {
        value:
          typeof appState.zoom?.value === "number" ? appState.zoom.value : 1,
      },
    },
  });
  const now = Date.now();
  const doc: WhiteboardDoc = {
    version: WB_VERSION,
    id: null,
    name: "未命名白板",
    activePageId: page.id,
    pages: [page],
    createdAt: now,
    updatedAt: now,
  };
  const hasContent = elements.some((el: any) => el && !el.isDeleted);
  lastSignature = computeSignature(elements, files, page.appState.viewBackgroundColor);
  lastSavedSignature = hasContent ? "" : computeDocSignature(doc);
  setState({
    booted: true,
    doc,
    remoteFileName: null,
    dirty: hasContent,
    savedAt: null,
    saveError: null,
  });
  writeSession(doc, null, hasContent, null);
  scheduleDraftSave(50);
  flushBackupAfterBoot();
}

// ---------------------------------------------------------------------------
// 页面操作
// ---------------------------------------------------------------------------

function uniquePageName(doc: WhiteboardDoc, base: string): string {
  const names = new Set(doc.pages.map((p) => p.name));
  if (!names.has(base)) {
    return base;
  }
  let n = 2;
  while (names.has(`${base} ${n}`)) {
    n++;
  }
  return `${base} ${n}`;
}

export async function addPage(): Promise<void> {
  const st = state;
  if (!st.booted || !api || applying) {
    return;
  }
  const prevApp = api.getAppState();
  commitTextEditing();
  await sleep(60);
  captureActivePage();
  const s2 = state;
  let base = "页面 1";
  let n = s2.doc.pages.length + 1;
  while (s2.doc.pages.some((p) => p.name === `页面 ${n}`)) {
    n++;
  }
  base = `页面 ${n}`;
  const name = uniquePageName(s2.doc, base);
  const page = createPage(name);
  const doc: WhiteboardDoc = {
    ...s2.doc,
    pages: [...s2.doc.pages, page],
    activePageId: page.id,
    updatedAt: Date.now(),
  };
  changeSeq++;
  setState({ doc, dirty: true });
  writeSession(doc, s2.remoteFileName, true, s2.savedAt);
  await applyPageWithSuppression(page, prevApp);
  scheduleDraftSave(200);
  showToast(`已新建「${name}」`);
}

export async function switchPage(pageId: string): Promise<void> {
  const st = state;
  if (!st.booted || !api || applying) {
    return;
  }
  const target = st.doc.pages.find((p) => p.id === pageId);
  if (!target) {
    return;
  }
  if (pageId === st.doc.activePageId) {
    // 已是当前工作区：无需重载，也绝不改动用户选择的模式
    return;
  }
  const prevApp = api.getAppState();
  commitTextEditing();
  await sleep(60);
  captureActivePage();
  const s2 = state;
  if (s2.doc.activePageId === pageId || applying) {
    return;
  }
  const doc: WhiteboardDoc = {
    ...s2.doc,
    activePageId: pageId,
    updatedAt: Date.now(),
  };
  setState({ doc });
  await applyPageWithSuppression(getActivePage(doc), prevApp);
  writeSession(state.doc, state.remoteFileName, state.dirty, state.savedAt);
  scheduleDraftSave(200);
}

export async function duplicateActivePage(): Promise<void> {
  const st = state;
  if (!st.booted || !api || applying) {
    return;
  }
  const prevApp = api.getAppState();
  commitTextEditing();
  await sleep(60);
  captureActivePage();
  const s2 = state;
  const src = getActivePage(s2.doc);
  const name = uniquePageName(s2.doc, `${src.name} 副本`);
  const copy: WhiteboardPage = {
    ...src,
    id: genPageId(),
    name,
    appState: { ...src.appState },
    viewport: {
      ...src.viewport,
      zoom: { ...src.viewport.zoom },
    },
    ...(src.mindmap
      ? { mindmap: JSON.parse(JSON.stringify(src.mindmap)) as MindMapData }
      : {}),
    ...(src.notebook
      ? { notebook: JSON.parse(JSON.stringify(src.notebook)) as NotebookData }
      : {}),
    ...(src.aicanvas
      ? { aicanvas: JSON.parse(JSON.stringify(src.aicanvas)) as AiCanvasData }
      : {}),
  };
  const idx = s2.doc.pages.findIndex((p) => p.id === src.id);
  const pages = [
    ...s2.doc.pages.slice(0, idx + 1),
    copy,
    ...s2.doc.pages.slice(idx + 1),
  ];
  const doc: WhiteboardDoc = {
    ...s2.doc,
    pages,
    activePageId: copy.id,
    updatedAt: Date.now(),
  };
  changeSeq++;
  setState({ doc, dirty: true });
  writeSession(doc, s2.remoteFileName, true, s2.savedAt);
  await applyPageWithSuppression(copy, prevApp);
  scheduleDraftSave(200);
  showToast(`已复制为「${name}」`);
}

export async function deletePage(pageId: string): Promise<void> {
  const st = state;
  if (!st.booted || !api || applying || st.doc.pages.length <= 1) {
    return;
  }
  const prevApp = api.getAppState();
  commitTextEditing();
  await sleep(60);
  if (pageId === st.doc.activePageId) {
    captureActivePage();
  }
  const s2 = state;
  const idx = s2.doc.pages.findIndex((p) => p.id === pageId);
  if (idx < 0 || s2.doc.pages.length <= 1) {
    return;
  }
  const pages = s2.doc.pages.filter((p) => p.id !== pageId);
  let activePageId = s2.doc.activePageId;
  const needApply = activePageId === pageId;
  if (needApply) {
    activePageId = pages[Math.min(idx, pages.length - 1)].id;
  }
  const doc: WhiteboardDoc = {
    ...s2.doc,
    pages,
    activePageId,
    updatedAt: Date.now(),
  };
  changeSeq++;
  setState({ doc, dirty: true });
  writeSession(doc, s2.remoteFileName, true, s2.savedAt);
  if (needApply) {
    await applyPageWithSuppression(getActivePage(doc), prevApp);
  }
  scheduleDraftSave(200);
  showToast("已删除页面");
}

export function renamePage(pageId: string, raw: string): void {
  const st = state;
  const name = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 30);
  if (!name) {
    showToast("页面名称不能为空", "info");
    return;
  }
  if (!st.doc.pages.some((p) => p.id === pageId)) {
    return;
  }
  if (st.doc.pages.find((p) => p.id === pageId)!.name === name) {
    return;
  }
  const pages = st.doc.pages.map((p) =>
    p.id === pageId ? { ...p, name } : p,
  );
  changeSeq++;
  const doc = { ...st.doc, pages, updatedAt: Date.now() };
  setState({ doc, dirty: true });
  writeSession(doc, st.remoteFileName, true, st.savedAt);
  scheduleDraftSave();
}

export function renameDocument(raw: string): void {
  const st = state;
  const name = Cloud.sanitizeDocName(raw);
  if (name === st.doc.name) {
    return;
  }
  changeSeq++;
  const doc = { ...st.doc, name, updatedAt: Date.now() };
  setState({ doc, dirty: true });
  writeSession(doc, st.remoteFileName, true, st.savedAt);
  scheduleDraftSave();
}

// ---------------------------------------------------------------------------
// 云端保存 / 打开 / 新建
// ---------------------------------------------------------------------------

function requestConfirm(opts: WhiteboardConfirm) {
  setState({ confirm: opts });
}

export function resolveConfirm(yes: boolean) {
  const c = state.confirm;
  if (!c) {
    return;
  }
  setState({ confirm: null });
  if (yes) {
    try {
      c.onConfirm();
    } catch (error: any) {
      showToast(error?.message || "操作失败", "error");
    }
  }
}

/**
 * 把当前画布内容写入当前页并保存到指定云端目标。
 * target 不传 = 覆盖当前云端文件；另存为时传新的 id/name。
 * opts.auto = 30 秒自动保存：静默执行，不弹「正在保存」/ 成功提示，失败只更新状态栏。
 */
async function performSave(
  target: { id: string; name: string },
  opts: { auto?: boolean } = {},
) {
  const auto = !!opts.auto;
  const st = state;
  if (!st.booted || !api) {
    return false;
  }
  if (st.saving) {
    if (!auto) {
      showToast("正在保存，请稍候…", "info");
    }
    return false;
  }
  if (applying) {
    if (auto) {
      // 切页提交还没落稳：等下一次自动保存
      return false;
    }
    await sleep(200);
  }
  if (auto) {
    commitTextEditing();
  }
  captureActivePage();
  const base = state;
  // 自动保存：当前文件内容与上次保存完全一致（没有更改）→ 不触发保存，顺手清掉脏标记
  if (auto && lastSavedSignature) {
    if (computeDocSignature(base.doc) === lastSavedSignature) {
      if (base.dirty) {
        setState({ dirty: false });
        writeSession(base.doc, base.remoteFileName, false, base.savedAt);
      }
      return false;
    }
  }
  const oldId = base.doc.id;
  const oldRemote = base.remoteFileName;
  const name = Cloud.sanitizeDocName(target.name || base.doc.name);
  const id = target.id;
  const now = Date.now();
  const newRemote = Cloud.buildRemoteFileName(name, id);
  const seqAtStart = changeSeq;
  const docToSave: WhiteboardDoc = {
    ...base.doc,
    id,
    name,
    updatedAt: now,
  };
  const savedSignature = computeDocSignature(docToSave);
  setState({ saving: true, saveError: null });
  try {
    await Cloud.putCloudDoc(newRemote, Cloud.serializeDoc(docToSave));
    // 同一文件改名：删掉旧文件名的云端文件；另存为则保留原文件
    if (oldId && oldId === id && oldRemote && oldRemote !== newRemote) {
      try {
        await Cloud.deleteCloudDoc(oldRemote);
      } catch {
        // 旧文件删除失败不影响新文件已保存
      }
    }
    const current = state;
    const unchanged = changeSeq === seqAtStart;
    setState({
      saving: false,
      saveError: null,
      savedAt: now,
      remoteFileName: newRemote,
      doc: { ...current.doc, id, name, updatedAt: now },
      dirty: !unchanged,
    });
    const after = state;
    lastSavedSignature = savedSignature;
    writeSession(after.doc, after.remoteFileName, after.dirty, after.savedAt);
    void writeDraft(after.doc);
    // 每次保存成功记一个快照（同一文件最多保留最近 30 个；内容未变的重复保存自动跳过）
    try {
      const snapDoc = JSON.parse(JSON.stringify(Cloud.serializeDoc(docToSave)));
      // AI 画板大图不重复存进 30 个快照：先写入资源库，再从快照副本剥离 dataURL（恢复时按 assetId 还原）
      try {
        await stripDocSnapshotAssets(snapDoc);
      } catch {
        // 资源库不可用时保留原样
      }
      const entries = await History.pushSnapshot(id, {
        savedAt: now,
        name,
        signature: savedSignature,
        doc: snapDoc,
      });
      if (state.history.fileId === id) {
        setState({
          history: {
            ...state.history,
            loading: false,
            fileId: id,
            entries,
            loadedAt: Date.now(),
          },
        });
      }
    } catch {
      // 快照写入失败不影响保存结果
    }
    if (!auto) {
      if (unchanged) {
        showToast("已保存到云端", "success");
      } else {
        showToast("已保存（保存期间的新改动尚未保存）", "success");
      }
    }
    // 云端保存成功后，异步镜像一份到已启用的备份目标（WebDAV / 云盘）
    void runBackup("save");
    return true;
  } catch (error: any) {
    const message = error?.message || "网络错误";
    setState({ saving: false, saveError: message });
    if (!auto) {
      showToast(`保存失败：${message}`, "error");
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// 30 秒自动保存到云端
// ---------------------------------------------------------------------------

export const AUTOSAVE_INTERVAL_MS = 30_000;

/**
 * 自动保存一拍：有未保存改动、且不在保存 / 切页过程中时，静默保存到云端。
 * 从未保存过的新白板会以当前文件名生成一个云端文件 id（之后可正常改名 / 另存为）。
 */
export async function autoSaveTick(): Promise<void> {
  const st = state;
  if (!st.booted || !api || applying || st.saving || !st.dirty) {
    return;
  }
  if (st.dialog?.type === "saveAs") {
    // 用户正在填写另存为，让手动操作先走
    return;
  }
  // 先同步一次当前画布内容，再和「上次保存时的内容指纹」比较：
  // 当前文件没有更改（例如只是光标 / 选中变化、或脏标记残留）时不触发自动保存。
  captureActivePage();
  const now = state;
  if (lastSavedSignature && computeDocSignature(now.doc) === lastSavedSignature) {
    if (now.dirty) {
      setState({ dirty: false });
      writeSession(now.doc, now.remoteFileName, false, now.savedAt);
    }
    return;
  }
  const id = now.doc.id || Cloud.randomId(8);
  await performSave({ id, name: now.doc.name }, { auto: true });
}

if (typeof window !== "undefined") {
  window.setInterval(() => {
    void autoSaveTick();
  }, AUTOSAVE_INTERVAL_MS);
}

// ---------------------------------------------------------------------------
// 保存快照（历史版本，最近 30 个）
// ---------------------------------------------------------------------------

/** 读取当前云端文件的保存快照列表（最新在前，最多 30 个） */
export async function loadHistory(): Promise<void> {
  const st = state;
  const fileId = st.doc.id;
  if (!fileId) {
    setState({
      history: {
        loading: false,
        error: null,
        fileId: null,
        entries: [],
        loadedAt: Date.now(),
      },
    });
    return;
  }
  setState({
    history: { ...state.history, loading: true, error: null, fileId },
  });
  try {
    const entries = await History.listSnapshots(fileId);
    if (state.doc.id !== fileId) {
      return;
    }
    setState({
      history: {
        loading: false,
        error: null,
        fileId,
        entries,
        loadedAt: Date.now(),
      },
    });
  } catch (error: any) {
    setState({
      history: {
        ...state.history,
        loading: false,
        error: error?.message || "读取快照失败",
      },
    });
  }
}

/**
 * 把某个保存快照的内容恢复到当前文件（保留当前文件 id 与名称），恢复后标记为未保存，
 * 可继续编辑并保存（保存后会生成新的快照）。
 */
export async function restoreSnapshot(snapshotId: string): Promise<void> {
  const st = state;
  if (!st.booted || !api || applying || !st.doc.id) {
    return;
  }
  const fileId = st.doc.id;
  const snap = await History.getSnapshot(fileId, snapshotId);
  if (!snap) {
    showToast("快照不存在或已被清理", "error");
    return;
  }
  const doc = normalizeDoc(snap.doc, st.doc.name);
  if (!doc) {
    showToast("快照内容无法恢复", "error");
    return;
  }
  // AI 画板快照里图片只存 assetId，从本机资源库还原原图
  try {
    doc.pages = await Promise.all(
      doc.pages.map(async (p) =>
        p.aicanvas ? { ...p, aicanvas: await hydrateAiCanvas(p.aicanvas) } : p,
      ),
    );
  } catch {
    // 忽略资源库读取异常，仍可恢复其余内容
  }
  const cur = state;
  if (!cur.booted || !api || applying || cur.doc.id !== fileId) {
    return;
  }
  const prevApp = api.getAppState();
  commitTextEditing();
  await sleep(60);
  const base = state;
  if (base.doc.id !== fileId) {
    return;
  }
  const restored: WhiteboardDoc = {
    ...base.doc,
    pages: doc.pages,
    activePageId: doc.activePageId,
    updatedAt: Date.now(),
  };
  lastSignature = "";
  changeSeq++;
  setState({ doc: restored, dirty: true, dialog: null });
  writeSession(restored, base.remoteFileName, true, base.savedAt);
  await applyPageWithSuppression(getActivePage(restored), prevApp);
  scheduleDraftSave(200);
  showToast("已恢复历史快照", "success");
}

// ---------------------------------------------------------------------------
// 云端备份：WebDAV / 微软云盘 OneDrive / 谷歌云盘 Google Drive
// ---------------------------------------------------------------------------

const BACKUP_LABELS: Record<Backup.BackupProviderId, string> = {
  webdav: "WebDAV",
  onedrive: "微软云盘 OneDrive",
  gdrive: "谷歌云盘 Google Drive",
};

let backupAfterBoot = false;

export function backupProviderLabel(id: Backup.BackupProviderId): string {
  return BACKUP_LABELS[id];
}

function setBackupState(patch: Partial<BackupState>) {
  setState({ backup: { ...state.backup, ...patch } });
}

function setBackupStatus(
  id: Backup.BackupProviderId,
  patch: Partial<Backup.BackupProviderStatus>,
) {
  setBackupState({
    status: {
      ...state.backup.status,
      [id]: { ...state.backup.status[id], ...patch },
    },
  });
}

/** 修改备份配置并写入 localStorage */
export function updateBackupConfig(
  updater: (prev: Backup.BackupConfig) => Backup.BackupConfig,
): void {
  const prev = state.backup.config;
  const next = updater(prev);
  Backup.saveBackupConfig(next);
  setBackupState({ config: next });
}

/** 当前已启用且有可用凭据的备份目标 */
export function getEnabledBackupProviders(): Backup.BackupProviderId[] {
  const { config, tokens } = state.backup;
  const out: Backup.BackupProviderId[] = [];
  if (config.webdav.enabled && config.webdav.url.trim()) {
    out.push("webdav");
  }
  if (config.onedrive.enabled && config.onedrive.clientId.trim() && tokens.onedrive?.accessToken) {
    out.push("onedrive");
  }
  if (config.gdrive.enabled && config.gdrive.clientId.trim() && tokens.gdrive?.accessToken) {
    out.push("gdrive");
  }
  return out;
}

export function isBackupConnected(id: Backup.OAuthBackupProviderId): boolean {
  return !!state.backup.tokens[id]?.accessToken;
}

/** 令牌快过期时自动用 refresh_token 续期 */
async function ensureBackupToken(
  id: Backup.OAuthBackupProviderId,
): Promise<Backup.BackupToken> {
  const { config, tokens } = state.backup;
  const token = tokens[id];
  if (!token?.accessToken) {
    throw new Error("尚未连接，请先在备份设置里完成授权");
  }
  const expiring = token.expiresAt > 0 && token.expiresAt - Date.now() < 60_000;
  if (!expiring) {
    return token;
  }
  const appConfig =
    id === "onedrive"
      ? { clientId: config.onedrive.clientId }
      : { clientId: config.gdrive.clientId, clientSecret: config.gdrive.clientSecret };
  try {
    const fresh = await Backup.refreshOAuthToken(id, appConfig, token);
    const nextTokens = { ...state.backup.tokens, [id]: fresh };
    Backup.saveBackupTokens(nextTokens);
    setBackupState({ tokens: nextTokens });
    return fresh;
  } catch (error: any) {
    if (!token.refreshToken) {
      // 没有刷新令牌：清掉失效凭据，提示重新连接
      const nextTokens = { ...state.backup.tokens };
      delete nextTokens[id];
      Backup.saveBackupTokens(nextTokens);
      setBackupState({ tokens: nextTokens });
    }
    throw new Error(
      `授权续期失败：${error?.message || "请重新连接"}（可在备份设置里重新授权）`,
    );
  }
}

async function backupToProvider(
  id: Backup.BackupProviderId,
  fileName: string,
  json: string,
  reason: "save" | "manual" | "oauth",
): Promise<void> {
  const prevStatus = state.backup.status[id];
  if (prevStatus.syncing) {
    return;
  }
  setBackupStatus(id, { syncing: true, error: null });
  try {
    const cfg = state.backup.config;
    if (id === "webdav") {
      await Backup.backupWebdav(cfg.webdav, fileName, json);
    } else if (id === "onedrive") {
      const token = await ensureBackupToken("onedrive");
      await Backup.backupOneDrive(token.accessToken, fileName, json);
    } else {
      const token = await ensureBackupToken("gdrive");
      const known = state.backup.gdriveFileIds[fileName] || null;
      const fileId = await Backup.backupGdrive(
        token.accessToken,
        fileName,
        json,
        known,
      );
      if (fileId && fileId !== known) {
        const ids = { ...state.backup.gdriveFileIds, [fileName]: fileId };
        Backup.saveGdriveFileIds(ids);
        setBackupState({ gdriveFileIds: ids });
      }
    }
    setBackupStatus(id, {
      syncing: false,
      ok: true,
      lastSyncAt: Date.now(),
      error: null,
    });
    if (prevStatus.ok === false || reason === "manual") {
      showToast(`已备份到${BACKUP_LABELS[id]}`, "success");
    }
  } catch (error: any) {
    const message = error?.message || "备份失败";
    setBackupStatus(id, { syncing: false, ok: false, error: message });
    // 自动保存触发的备份失败只在状态变化 / 手动备份时提示，避免每 30 秒刷屏
    if (prevStatus.ok !== false || reason === "manual") {
      showToast(`${BACKUP_LABELS[id]}备份失败：${message}`, "error");
    }
  }
}

/**
 * 把当前白板镜像到所有已启用的备份目标。
 * 自动保存触发的备份失败不打断主流程；手动备份会给出明确的成功 / 失败提示。
 */
export async function runBackup(
  reason: "save" | "manual" | "oauth" = "save",
): Promise<void> {
  const list = getEnabledBackupProviders();
  if (!list.length) {
    if (reason === "manual") {
      showToast("还没有启用并连接任何备份目标，请先在备份设置里配置", "info");
    }
    return;
  }
  const docId = state.doc.id;
  if (!state.booted || !docId) {
    if (reason === "manual") {
      showToast("请先保存到云端，再备份到其他网盘", "info");
    }
    return;
  }
  if (reason === "manual") {
    commitTextEditing();
    captureActivePage();
  }
  const doc = state.doc;
  // 备份文件名：可读的「文件名.id.json」（云端同源存储用的是 encoded 文件名，
  // 网盘 / WebDAV 这里用原始中文名，各目标上传时再按各自规则做 URL 编码）
  const fileName = `${Cloud.sanitizeDocName(doc.name)}.${docId}.json`;
  const json = JSON.stringify(Cloud.serializeDoc(doc));
  for (const id of list) {
    await backupToProvider(id, fileName, json, reason);
  }
  if (reason === "manual") {
    const failed = list.filter((id) => state.backup.status[id].ok === false);
    if (!failed.length && list.length > 1) {
      showToast(`已备份到 ${list.length} 个目标`, "success");
    }
  }
}

/** 立即把所有启用的备份目标同步一次 */
export function backupNow(): void {
  void runBackup("manual");
}

/** 测试 WebDAV 连接（不改动云端文件） */
export async function testWebdavBackup(): Promise<void> {
  const cfg = state.backup.config.webdav;
  if (!cfg.url.trim()) {
    showToast("请先填写 WebDAV 地址", "info");
    return;
  }
  showToast("正在测试 WebDAV 连接…", "info");
  try {
    await Backup.testWebdav(cfg);
    showToast("WebDAV 连接成功", "success");
  } catch (error: any) {
    showToast(`WebDAV 连接失败：${error?.message || "未知错误"}`, "error");
  }
}

/** 发起 OAuth 授权（会整页跳到微软 / 谷歌授权页，回来后由 handleOAuthReturn 收尾） */
export async function connectBackupProvider(
  id: Backup.OAuthBackupProviderId,
): Promise<void> {
  const app = state.backup.config[id];
  if (!app.clientId.trim()) {
    showToast(
      `请先填写 ${BACKUP_LABELS[id]} 的 Client ID（应用注册后获得）`,
      "info",
    );
    return;
  }
  try {
    await Backup.startOAuth(
      id,
      id === "onedrive"
        ? { clientId: app.clientId }
        : {
            clientId: state.backup.config.gdrive.clientId,
            clientSecret: state.backup.config.gdrive.clientSecret,
          },
    );
  } catch (error: any) {
    showToast(error?.message || "无法发起授权", "error");
  }
}

/** 断开云盘授权（保留 Client ID 方便再次连接） */
export function disconnectBackupProvider(
  id: Backup.OAuthBackupProviderId,
): void {
  const nextTokens = { ...state.backup.tokens };
  delete nextTokens[id];
  Backup.saveBackupTokens(nextTokens);
  updateBackupConfig((prev) => ({
    ...prev,
    [id]: { ...prev[id], enabled: false },
  }));
  const status = { ...state.backup.status };
  status[id] = Backup.defaultProviderStatus();
  setBackupState({ tokens: nextTokens, status });
  showToast(`已断开${BACKUP_LABELS[id]}`, "info");
}

/** OAuth 回调收尾：校验 state → 用授权码换令牌 → 保存并立即备份当前文件 */
async function handleOAuthReturn(): Promise<void> {
  const ret = Backup.readOAuthReturn();
  if (!ret) {
    return;
  }
  Backup.cleanOAuthUrl();
  if (ret.error) {
    Backup.clearPendingOAuth();
    showToast(
      `授权失败：${ret.errorDescription || ret.error}`,
      "error",
    );
    return;
  }
  const pending = Backup.takePendingOAuth();
  Backup.clearPendingOAuth();
  if (
    !pending ||
    !ret.code ||
    pending.state !== ret.state ||
    pending.provider !== ret.provider
  ) {
    showToast("授权回调校验失败，请回到备份设置重新连接", "error");
    return;
  }
  try {
    const token = await Backup.exchangeOAuthCode(
      ret.provider,
      pending,
      ret.code,
    );
    const nextTokens = { ...state.backup.tokens, [ret.provider]: token };
    Backup.saveBackupTokens(nextTokens);
    setBackupStatus(ret.provider, {
      syncing: false,
      ok: null,
      lastSyncAt: null,
      error: null,
    });
    setBackupState({ tokens: nextTokens });
    showToast(
      `已连接${BACKUP_LABELS[ret.provider]}${
        token.account ? `（${token.account}）` : ""
      }`,
      "success",
    );
    if (state.booted && state.doc.id) {
      void runBackup("oauth");
    } else {
      backupAfterBoot = true;
    }
  } catch (error: any) {
    showToast(
      `授权失败：${error?.message || "未知错误"}`,
      "error",
    );
  }
}

function flushBackupAfterBoot(): void {
  if (!backupAfterBoot) {
    return;
  }
  backupAfterBoot = false;
  if (state.booted && state.doc.id) {
    void runBackup("oauth");
  }
}

if (typeof window !== "undefined") {
  void handleOAuthReturn();
}

/** 点"保存"/Ctrl+S：已保存过的文件直接覆盖，新文件弹另存为对话框 */
export function requestSave(): void {
  const st = state;
  if (!st.booted) {
    return;
  }
  if (st.saving) {
    return;
  }
  if (st.doc.id) {
    void performSave({ id: st.doc.id, name: st.doc.name });
  } else {
    setState({ dialog: { type: "saveAs" } });
  }
}

export function submitSaveAs(rawName: string): void {
  const st = state;
  if (!st.booted) {
    return;
  }
  const name = Cloud.sanitizeDocName(rawName);
  const id = Cloud.randomId(8);
  setState({ dialog: null });
  void performSave({ id, name });
}

export function openDialog(dialog: WhiteboardDialog | null): void {
  setState({ dialog });
}

export function requestDeletePage(pageId: string): void {
  const st = state;
  if (st.doc.pages.length <= 1) {
    showToast("至少保留一个页面", "info");
    return;
  }
  const page = st.doc.pages.find((p) => p.id === pageId);
  if (!page) {
    return;
  }
  requestConfirm({
    title: "删除页面",
    message: `确定删除页面「${page.name}」？页面里的内容会一并移除。`,
    confirmLabel: "删除",
    danger: true,
    onConfirm: () => {
      void deletePage(pageId);
    },
  });
}

export function requestDeleteActivePage(): void {
  requestDeletePage(state.doc.activePageId);
}

export async function newDocument(): Promise<void> {
  const st = state;
  if (!st.booted || applying) {
    return;
  }
  const prevApp = api?.getAppState() ?? null;
  commitTextEditing();
  const doc = createEmptyDoc("未命名白板");
  changeSeq++;
  lastSignature = computeSignature([], {}, "#ffffff");
  lastSavedSignature = computeDocSignature(doc);
  setState({
    doc,
    remoteFileName: null,
    dirty: false,
    saving: false,
    saveError: null,
    savedAt: null,
    dialog: null,
    history: { loading: false, error: null, fileId: null, entries: [], loadedAt: null },
  });
  writeSession(doc, null, false, null);
  void writeDraft(doc);
  if (api) {
    await applyPageWithSuppression(getActivePage(doc), prevApp);
  }
  showToast("已新建白板");
}

export function requestNewDocument(): void {
  if (!state.booted) {
    return;
  }
  if (state.dirty) {
    requestConfirm({
      title: "新建白板",
      message: `当前文件「${state.doc.name}」有未保存的修改，新建将丢弃这些修改。`,
      confirmLabel: "新建并丢弃",
      danger: true,
      onConfirm: () => {
        setState({ confirm: null });
        void newDocument();
      },
    });
    return;
  }
  void newDocument();
}

export async function loadCloudList(): Promise<void> {
  const prev = state.cloudList;
  setState({ cloudList: { ...prev, loading: true, error: null } });
  try {
    const entries = await Cloud.fetchCloudList();
    setState({
      cloudList: {
        loading: false,
        error: null,
        entries,
        loadedAt: Date.now(),
      },
    });
  } catch (error: any) {
    setState({
      cloudList: {
        loading: false,
        error: error?.message || "无法读取云端文件列表",
        entries: prev.entries,
        loadedAt: prev.loadedAt,
      },
    });
  }
}

export async function openCloudEntry(entry: CloudFileEntry): Promise<void> {
  if (!state.booted || applying) {
    return;
  }
  setState({ dialog: null });
  try {
    const raw = await Cloud.fetchCloudDoc(entry.remoteFileName);
    const doc = normalizeDoc(raw, entry.name);
    if (!doc) {
      throw new Error("文件内容不是有效的白板文件");
    }
    doc.id = entry.id;
    doc.name = Cloud.sanitizeDocName(entry.name || doc.name);
    lastSavedSignature = computeDocSignature(doc);
    const prevApp = api?.getAppState() ?? null;
    commitTextEditing();
    changeSeq++;
    lastSignature = "";
    setState({
      doc,
      remoteFileName: entry.remoteFileName,
      dirty: false,
      saving: false,
      saveError: null,
      savedAt: entry.mtime ?? Date.now(),
      dialog: null,
      history: { loading: false, error: null, fileId: null, entries: [], loadedAt: null },
    });
    writeSession(doc, entry.remoteFileName, false, entry.mtime ?? null);
    void writeDraft(doc);
    if (api) {
      await applyPageWithSuppression(getActivePage(doc), prevApp);
    }
    showToast(`已打开「${doc.name}」`);
  } catch (error: any) {
    showToast(`打开失败：${error?.message || "未知错误"}`, "error");
  }
}

export function pickCloudEntry(entry: CloudFileEntry): void {
  if (!state.booted) {
    return;
  }
  if (state.dirty) {
    setState({
      dialog: null,
      confirm: {
        title: "放弃未保存的修改？",
        message: `当前文件「${state.doc.name}」有未保存的修改，打开「${entry.name}」会丢弃这些修改。`,
        confirmLabel: "打开并丢弃",
        danger: true,
        onConfirm: () => {
          void openCloudEntry(entry);
        },
      },
    });
    return;
  }
  void openCloudEntry(entry);
}

export function deleteCloudEntry(entry: CloudFileEntry): void {
  if (!state.booted) {
    return;
  }
  requestConfirm({
    title: "删除云端文件",
    message: `确定删除云端文件「${entry.name}」？删除后无法恢复。`,
    confirmLabel: "删除",
    danger: true,
    onConfirm: async () => {
      try {
        await Cloud.deleteCloudDoc(entry.remoteFileName);
        if (state.doc.id === entry.id) {
          // 当前打开的文件被删了：保留画布内容，转为未保存的新文件
          const doc = { ...state.doc, id: null };
          lastSignature = "";
          lastSavedSignature = "";
          setState({
            doc,
            remoteFileName: null,
            dirty: true,
            savedAt: null,
          });
          writeSession(doc, null, true, null);
          scheduleDraftSave();
        }
        showToast("已删除云端文件");
        await loadCloudList();
      } catch (error: any) {
        showToast(`删除失败：${error?.message || "未知错误"}`, "error");
      }
    },
  });
}

export function requestDeleteCurrentCloudFile(): void {
  const st = state;
  if (!st.doc.id || !st.remoteFileName) {
    showToast("当前文件还没有保存到云端", "info");
    return;
  }
  deleteCloudEntry({
    id: st.doc.id,
    name: st.doc.name,
    remoteFileName: st.remoteFileName,
    size: 0,
    mtime: st.savedAt,
  });
}

export function showToast(
  message: string,
  kind: "info" | "success" | "error" = "info",
): void {
  const id = Date.now() + Math.random();
  setState({ toast: { id, message, kind } });
  if (toastTimer) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => {
    if (state.toast?.id === id) {
      setState({ toast: null });
    }
  }, 3200);
}
