/**
 * 无限白板 · AI 画板模式（第 4 模式）。
 *
 * 参考 MIT 开源项目 basketikun/infinite-canvas（无限画布）的核心能力，用原生方式融入本项目：
 *  - 无限画布：滚轮缩放、拖拽空白平移、点阵背景、适应画布、小地图、撤销 / 重做
 *  - 生图节点：文生图 / 参考图编辑（图生图）、模型 / 尺寸 / 张数选择、并发队列（最多 2 个同时生成）、取消 / 重试
 *  - 节点连线：从上游节点输出口拖到下游节点输入口，上游「当前输出图」自动作为下游参考图
 *  - 图片操作：大图预览、下载、发送到白板、插入到笔记、设为当前输出、删除
 *  - 提示词库：9 个分类 32 条内置提示词 + 我的收藏 + 自定义提示词
 *  - 画布助手：结合选中节点 / 上游节点对话，支持 function calling 直接创建生图节点并生成
 *  - 导入 / 导出作品 JSON（包含图片数据，可迁移与备份），数据存 page.aicanvas，随云端保存 / 快照 / 备份一起走
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { convertToExcalidrawElements, getCommonBounds } from "@excalidraw/excalidraw";

import * as AC from "./ai-canvas";
import { saveAsset } from "./ai-canvas-assets";
import {
  chatCanvasAssistant,
  compressDataUrlForNote,
  downloadBlob,
  downloadDataUrl,
  fileToDataUrl,
  probeImageDims,
  requestAiImages,
  resizeImageDataUrl,
  safeFileName,
} from "./ai-canvas-client";
import { buildAiCanvasExport, parseAiCanvasImport } from "./ai-canvas-io";
import type { AiCanvasViewState } from "./ai-canvas-io";
import { openAiModal } from "./ai/aiUiStore";
import { getImageRequestConfig, IMAGE_MODEL_PRESETS, IMAGE_SIZE_PRESETS } from "./ai/llmClient";
import * as Focus from "./focus";
import * as NB from "./notebook";
import {
  addCustomPrompt,
  filterPrompts,
  loadCustomPrompts,
  loadFavoriteIds,
  PROMPT_CATEGORIES,
  removeCustomPrompt,
  saveFavoriteIds,
} from "./prompt-library";
import * as WB from "./store";
import { useWhiteboard } from "./store";
import { TopbarExtra } from "./TopbarSlot";

import type { AiCanvasData, AiCanvasImage, AiCanvasNode, AiCanvasRef } from "./ai-canvas";
import type { AssistantToolCall } from "./ai-canvas-client";
import type { PromptTemplate } from "./prompt-library";

import "./ai-canvas.scss";

const W = AC.AC_NODE_WIDTH;
const MAX_RUNNING = 2;
const MIN_K = 0.2;
const MAX_K = 3;
const VIEW_KEY_PREFIX = "infinite-whiteboard:aicanvas-view:";
const CANVAS_FONT = '"鸿蒙黑体", system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

const EMPTY_EXAMPLES = [
  {
    title: "水彩橘猫 · 1:1",
    size: "1024x1024",
    prompt: "一只可爱的橘猫坐在窗台上晒太阳，柔和午后光线，温暖水彩插画风格，浅景深",
  },
  {
    title: "极简山景 · 16:9",
    size: "1280x720",
    prompt: "日出时分的层叠山峦，薄雾与金色阳光，极简扁平插画风格，大面积留白，宁静氛围",
  },
  {
    title: "复古咖啡海报 · 3:4",
    size: "768x1024",
    prompt: "复古风格的精品咖啡海报，手绘咖啡杯与散落咖啡豆，暖棕与奶油配色，法式复古排版，纸张纹理",
  },
];

const ASSISTANT_TOOL = {
  type: "function",
  function: {
    name: "create_image_node",
    description:
      "在 AI 画板上新建一个生图节点并立即开始生成图片。当用户要求画图、生成图片、设计海报 / 头像 / 插画、再来一张、基于某张图改图时调用。",
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description:
            "完整、具体、可直接出图的中文画面描述：把用户简短的想法扩写成包含主体、场景、风格、光线、构图等细节的提示词，保留用户明确要求的文字与风格",
        },
        size: {
          type: "string",
          enum: ["1024x1024", "768x1024", "1024x768", "768x1344", "1280x720"],
          description: "画面尺寸：1024x1024 方图（默认）、768x1024 竖图、1024x768 横图、768x1344 长竖图、1280x720 宽屏",
        },
        count: { type: "integer", minimum: 1, maximum: 4, description: "生成张数，默认 1" },
        reference_node_index: {
          type: "integer",
          description:
            "可选：作为参考图的已有节点序号（从 1 开始）。当用户说「参考节点 N / 用上一张图 / 把选中节点改成…」时传入，系统会自动连线把该节点当前输出图作为参考图",
        },
      },
      required: ["prompt"],
    },
  },
};

function sanitizeForHistory(d: AiCanvasData): AiCanvasData {
  return {
    ...d,
    nodes: d.nodes.map((n) =>
      n.status === "running" || n.status === "queued"
        ? { ...n, status: n.images.length ? ("done" as const) : ("idle" as const), error: undefined }
        : n,
    ),
  };
}

function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(56, Math.min(220, Math.abs(x2 - x1) * 0.55));
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function formatClock(ts: number): string {
  try {
    const d = new Date(ts || Date.now());
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

function extFromMime(mime: string): string {
  const m = String(mime || "").toLowerCase();
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  return "png";
}

function buildAssistantSystem(cur: AiCanvasData, selectedId: string | null): string {
  const selIdx = selectedId ? cur.nodes.findIndex((n) => n.id === selectedId) : -1;
  return [
    "你是「无限白板 · AI 画板」内置的画布助手，帮助用户构思画面、扩写提示词、生成图片。",
    "规则：",
    "1. 当用户想画图 / 生成 / 设计 / 再来一张 / 改图 / 换风格时，调用 create_image_node 工具：把用户简短的想法扩写成具体、有画面感的生图提示词（保留用户明确要求的主体、文字与风格），并选择合适 size（默认 1024x1024）与 count（默认 1）。",
    `2. 如果用户说“把选中节点 / 当前节点 / 这张图 / 基于它改成…”，并且当前有选中节点${
      selIdx >= 0 ? `（节点 #${selIdx + 1}）` : ""
    }，请把 reference_node_index 设为 ${selIdx >= 0 ? selIdx + 1 : "该节点序号"}，prompt 只描述要改成什么样（例如“改成温暖水彩插画风格”），系统会自动把该节点的当前输出图作为参考图。`,
    "3. 如果用户只是问建议、问用法或闲聊，直接用简洁中文回答（不超过 120 字），不要调用工具。",
    "",
    "当前画布：",
    AC.describeAiCanvas(cur, selectedId),
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 图标
// ---------------------------------------------------------------------------

const ICON_PATHS: Record<string, React.ReactNode> = {
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  minus: <path d="M5 12h14" />,
  close: (
    <>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </>
  ),
  undo: (
    <>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </>
  ),
  redo: (
    <>
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9H10a6 6 0 0 0 0 12h3" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v11" />
      <path d="M7 11l5 5 5-5" />
      <path d="M5 20h14" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V5" />
      <path d="M7 9l5-5 5 5" />
      <path d="M5 20h14" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="M21 16l-5-5-9 9" />
    </>
  ),
  sparkles: (
    <>
      <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
    </>
  ),
  library: (
    <>
      <path d="M4 5h4v14H4z" />
      <path d="M10 5h4v14h-4z" />
      <path d="M16 6l4-1 2.5 13.5-4 1z" />
    </>
  ),
  send: (
    <>
      <path d="M21 3L10 14" />
      <path d="M21 3l-7 18-4-7-7-4z" />
    </>
  ),
  note: (
    <>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M15 3v4h4" />
      <path d="M9 12h7M9 16h5" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="M6 7l1 13h10l1-13" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </>
  ),
  fit: (
    <>
      <path d="M4 9V4h5" />
      <path d="M20 9V4h-5" />
      <path d="M4 15v5h5" />
      <path d="M20 15v5h-5" />
    </>
  ),
  play: <path d="M7 5l12 7-12 7z" fill="currentColor" stroke="none" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  star: <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />,
  "star-fill": (
    <path
      d="M12 3.5l2.6 5.4 5.9.8-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"
      fill="currentColor"
    />
  ),
};

const AcIcon: React.FC<{ name: string; size?: number }> = ({ name, size = 16 }) => (
  <svg
    className="ac-icon"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {ICON_PATHS[name] || null}
  </svg>
);

// ---------------------------------------------------------------------------
// 主组件
// ---------------------------------------------------------------------------

interface AssistantMsg {
  id: string;
  role: "user" | "assistant" | "error";
  text: string;
  nodeId?: string;
}

export const AiCanvasMode: React.FC<{ pageId: string; raw?: AiCanvasData }> = ({ pageId, raw }) => {
  // ---------------- 数据与历史 ----------------
  const [data, setData] = useState<AiCanvasData>(() => AC.normalizeAiCanvas(raw) || AC.createEmptyAiCanvas());
  const dataRef = useRef(data);
  const pastRef = useRef<AiCanvasData[]>([]);
  const futureRef = useRef<AiCanvasData[]>([]);
  const [, setHistTick] = useState(0);

  const commitData = useCallback(
    (next: AiCanvasData, history: boolean) => {
      if (history) {
        pastRef.current = [...pastRef.current.slice(-49), sanitizeForHistory(dataRef.current)];
        futureRef.current = [];
      }
      const stamped = { ...next, updatedAt: Date.now() };
      dataRef.current = stamped;
      setData(stamped);
      WB.setPageAiCanvas(pageId, stamped);
      setHistTick((t) => t + 1);
    },
    [pageId],
  );
  const commitRef = useRef(commitData);
  commitRef.current = commitData;

  const updateNode = useCallback(
    (nodeId: string, updater: (n: AiCanvasNode) => AiCanvasNode, history: boolean) => {
      const cur = dataRef.current;
      if (!cur.nodes.some((n) => n.id === nodeId)) {
        return;
      }
      const nodes = cur.nodes.map((n) => (n.id === nodeId ? { ...updater(n), updatedAt: Date.now() } : n));
      commitData({ ...cur, nodes }, history);
    },
    [commitData],
  );
  const updateNodeRef = useRef(updateNode);
  updateNodeRef.current = updateNode;

  const undo = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) {
      return;
    }
    futureRef.current = [...futureRef.current.slice(-49), sanitizeForHistory(dataRef.current)];
    const stamped = { ...prev, updatedAt: Date.now() };
    dataRef.current = stamped;
    setData(stamped);
    WB.setPageAiCanvas(pageId, stamped);
    setHistTick((t) => t + 1);
  }, [pageId]);
  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) {
      return;
    }
    pastRef.current = [...pastRef.current.slice(-49), sanitizeForHistory(dataRef.current)];
    const stamped = { ...next, updatedAt: Date.now() };
    dataRef.current = stamped;
    setData(stamped);
    WB.setPageAiCanvas(pageId, stamped);
    setHistTick((t) => t + 1);
  }, [pageId]);
  const undoRef = useRef(undo);
  const redoRef = useRef(redo);
  undoRef.current = undo;
  redoRef.current = redo;

  // ---------------- 视图（平移 / 缩放） ----------------
  const initialViewRef = useRef<{ view: AiCanvasViewState; stored: boolean } | null>(null);
  if (!initialViewRef.current) {
    let stored = false;
    let v: AiCanvasViewState = { x: 0, y: 0, k: 1 };
    try {
      const rawV = localStorage.getItem(VIEW_KEY_PREFIX + pageId);
      if (rawV) {
        const p = JSON.parse(rawV);
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.k) && p.k > 0) {
          v = { x: p.x, y: p.y, k: Math.max(MIN_K, Math.min(MAX_K, p.k)) };
          stored = true;
        }
      }
    } catch {
      // ignore
    }
    initialViewRef.current = { view: v, stored };
  }
  const [view, setView] = useState<AiCanvasViewState>(initialViewRef.current.view);
  const viewRef = useRef(view);
  const applyView = useCallback((v: AiCanvasViewState) => {
    viewRef.current = v;
    setView(v);
  }, []);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stageSizeRef = useRef({ w: 1200, h: 700 });
  const [stageSize, setStageSize] = useState({ w: 1200, h: 700 });
  const userInteractedRef = useRef(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const selectNode = (id: string | null) => {
    selectedIdRef.current = id;
    setSelectedId(id);
  };

  const [dragPos, setDragPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);

  const [connecting, setConnecting] = useState<{ from: string; x: number; y: number } | null>(null);
  const connectRef = useRef<{ from: string } | null>(null);

  const [lightbox, setLightbox] = useState<{ nodeId: string; imageId: string } | null>(null);
  const lightboxRef = useRef(lightbox);
  lightboxRef.current = lightbox;

  const [tick, setTick] = useState(0);
  const [panning, setPanning] = useState(false);
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    vx: number;
    vy: number;
  } | null>(null);

  const [cfgTick, setCfgTick] = useState(0);

  // ---------------- 队列 / 生成 ----------------
  const queueRef = useRef<string[]>([]);
  const runningRef = useRef<Set<string>>(new Set());
  const abortMapRef = useRef<Map<string, AbortController>>(new Map());

  // ---------------- 提示词库 ----------------
  const [libOpen, setLibOpen] = useState(false);
  const [libCategory, setLibCategory] = useState<string>("全部");
  const [libQuery, setLibQuery] = useState("");
  const [customPrompts, setCustomPrompts] = useState<PromptTemplate[]>(() => loadCustomPrompts());
  const [favIds, setFavIds] = useState<string[]>(() => loadFavoriteIds());
  const [newPromptTitle, setNewPromptTitle] = useState("");
  const [newPromptText, setNewPromptText] = useState("");

  // ---------------- 画布助手 ----------------
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMsgs, setAssistantMsgs] = useState<AssistantMsg[]>([]);
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const assistantBusyRef = useRef(false);
  const assistantMsgsRef = useRef(assistantMsgs);
  assistantMsgsRef.current = assistantMsgs;
  const assistantScrollRef = useRef<HTMLDivElement>(null);

  // ---------------- 文件上传 / 导入 ----------------
  const refFileRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const refUploadTargetRef = useRef<string | null>(null);
  const promptStartRef = useRef("");

  // ---------------- 坐标工具 ----------------
  const screenToWorld = useCallback((clientX: number, clientY: number): { x: number; y: number } => {
    const rect = stageRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    const sx = clientX - (rect?.left || 0);
    const sy = clientY - (rect?.top || 0);
    return { x: (sx - v.x) / v.k, y: (sy - v.y) / v.k };
  }, []);

  /**
   * 为一个即将创建的节点寻找不与现有节点重叠的落点。
   * 节点卡片高度随提示词、参考图、图片数量变化（实测约 430–560px），只按固定高度判断会漏判，
   * 因此优先读取 DOM 实测矩形（换算到世界坐标），未渲染的节点用估算高度兜底。
   */
  const findFreeSpot = useCallback((x: number, y: number): { x: number; y: number } => {
    const NEW_H = 470; // 新节点（1 张图）的估算高度
    const GAP = 20; // 与已有节点保持的最小间距
    const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
    const seen = new Set<string>();
    const v = viewRef.current;
    const stageRect = stageRef.current?.getBoundingClientRect();
    if (stageRect && rootRef.current) {
      rootRef.current.querySelectorAll<HTMLElement>(".ac-node[data-node-id]").forEach((el) => {
        const id = el.getAttribute("data-node-id");
        const r = el.getBoundingClientRect();
        if (!id || !r.width || !r.height) {
          return;
        }
        seen.add(id);
        boxes.push({
          x: (r.left - stageRect.left - v.x) / v.k,
          y: (r.top - stageRect.top - v.y) / v.k,
          w: r.width / v.k,
          h: r.height / v.k,
        });
      });
    }
    for (const n of dataRef.current.nodes) {
      if (!seen.has(n.id)) {
        boxes.push({ x: n.x, y: n.y, w: W, h: NEW_H });
      }
    }
    const free = (px: number, py: number) =>
      !boxes.some(
        (b) =>
          px < b.x + b.w + GAP &&
          px + W + GAP > b.x &&
          py < b.y + b.h + GAP &&
          py + NEW_H + GAP > b.y,
      );
    const STEP = 16;
    const sx = Math.round(x / STEP) * STEP;
    const sy = Math.round(y / STEP) * STEP;
    if (free(sx, sy)) {
      return { x: sx, y: sy };
    }
    // 从理想落点向外一圈圈找最近的空位；同等距离下优先向右（并排），其次向下（换行）、向左、向上
    for (let r = 1; r <= 90; r++) {
      const ring: Array<{ x: number; y: number; score: number }> = [];
      for (let i = -r; i <= r; i++) {
        for (let j = -r; j <= r; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== r) {
            continue;
          }
          const dx = i * STEP;
          const dy = j * STEP;
          const score = (dx >= 0 ? dx : -dx * 1.4) + (dy >= 0 ? dy * 1.15 : -dy * 1.7);
          ring.push({ x: sx + dx, y: sy + dy, score });
        }
      }
      ring.sort((a, b) => a.score - b.score);
      for (const c of ring) {
        if (free(c.x, c.y)) {
          return { x: c.x, y: c.y };
        }
      }
    }
    // 兜底：放在所有节点最右侧之外
    let maxRight = -Infinity;
    let minY = Infinity;
    for (const b of boxes) {
      maxRight = Math.max(maxRight, b.x + b.w);
      minY = Math.min(minY, b.y);
    }
    if (Number.isFinite(maxRight)) {
      return { x: Math.round(maxRight + GAP + 24), y: Math.round(minY) };
    }
    return { x: sx, y: sy };
  }, []);

  /**
   * 新建 / 复制 / 助手创建节点后调用：如果新节点落在可视安全区之外，或被右下角小地图、底部工具栏遮挡，
   * 只平移画布把它带回可见区域（不改变缩放）。
   */
  const revealNode = useCallback(
    (nodeId: string) => {
      window.setTimeout(() => {
        const stage = stageRef.current;
        const el = rootRef.current?.querySelector<HTMLElement>(`.ac-node[data-node-id="${nodeId}"]`);
        if (!stage || !el) {
          return;
        }
        const sr = stage.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) {
          return;
        }
        const safeL = sr.left + 24;
        const safeT = sr.top + 12;
        const safeR = sr.right - Math.min(224, sr.width * 0.24);
        const safeB = sr.bottom - 84;
        // 刚创建的节点只有 200 多 px 高，填入提示词 / 上传参考图 / 生成图片后还会继续长高，
        // 因此底部按「典型成图高度」预留空间，避免生成按钮等被底部工具栏挡住
        const estBottom = r.top + Math.max(r.height, 450);
        let dx = 0;
        let dy = 0;
        if (r.right > safeR) {
          dx = safeR - r.right;
        }
        if (r.left + dx < safeL) {
          dx = safeL - r.left;
        }
        if (estBottom > safeB) {
          dy = safeB - estBottom;
        }
        if (r.top + dy < safeT) {
          dy = safeT - r.top;
        }
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
          return;
        }
        const v = viewRef.current;
        userInteractedRef.current = true;
        applyView({ ...v, x: Math.round(v.x + dx), y: Math.round(v.y + dy) });
      }, 80);
    },
    [applyView],
  );

  // 当前尺寸监听
  useEffect(() => {
    const el = stageRef.current;
    if (!el) {
      return;
    }
    const update = () => {
      const r = el.getBoundingClientRect();
      const sz = { w: Math.max(320, Math.round(r.width)), h: Math.max(240, Math.round(r.height)) };
      stageSizeRef.current = sz;
      setStageSize(sz);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 视图持久化（按页面）
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(VIEW_KEY_PREFIX + pageId, JSON.stringify(view));
      } catch {
        // ignore
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [view, pageId]);

  // 配置变化（AI 设置保存后刷新模型标签）
  useEffect(() => {
    const onCfg = () => setCfgTick((t) => t + 1);
    window.addEventListener("wb:ai-config-changed", onCfg);
    return () => window.removeEventListener("wb:ai-config-changed", onCfg);
  }, []);

  // 忙时计时刷新
  const busyCount = data.nodes.filter((n) => n.status === "running" || n.status === "queued").length;
  useEffect(() => {
    if (!busyCount) {
      return;
    }
    const timer = window.setInterval(() => setTick((t) => t + 1), 500);
    return () => window.clearInterval(timer);
  }, [busyCount]);

  const fitView = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const rect = stage.getBoundingClientRect();
    const cur = dataRef.current;
    if (!cur.nodes.length) {
      applyView({ x: 0, y: 0, k: 1 });
      return;
    }
    const els = Array.from(stage.querySelectorAll<HTMLElement>("[data-node-id]"));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const el of els) {
      const id = el.getAttribute("data-node-id");
      const node = cur.nodes.find((n) => n.id === id);
      if (!node) {
        continue;
      }
      const h = el.offsetHeight || 320;
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + W);
      maxY = Math.max(maxY, node.y + h);
    }
    if (!Number.isFinite(minX)) {
      return;
    }
    const pad = 48;
    const availW = Math.max(240, rect.width - pad * 2);
    const availH = Math.max(200, rect.height - pad * 2 - 76);
    const bw = Math.max(120, maxX - minX);
    const bh = Math.max(120, maxY - minY);
    const k = Math.max(MIN_K, Math.min(1, Math.min(availW / bw, availH / bh)));
    const x = rect.width / 2 - ((minX + maxX) / 2) * k;
    const y = (rect.height - 52) / 2 - ((minY + maxY) / 2) * k;
    userInteractedRef.current = true;
    applyView({ x: Math.round(x), y: Math.round(y), k: Math.round(k * 1000) / 1000 });
  }, [applyView]);
  const fitViewRef = useRef(fitView);
  fitViewRef.current = fitView;

  // 首次进入：未保存过视图且已有节点时自动适应画布
  const didInitViewRef = useRef(false);
  useEffect(() => {
    if (didInitViewRef.current || stageSize.w < 100) {
      return;
    }
    if (initialViewRef.current?.stored || !dataRef.current.nodes.length) {
      didInitViewRef.current = true;
      return;
    }
    didInitViewRef.current = true;
    const timer = window.setTimeout(() => fitViewRef.current(), 40);
    return () => window.clearTimeout(timer);
  }, [stageSize]);

  const centerOnNode = useCallback(
    (nodeId: string) => {
      const stage = stageRef.current;
      const node = dataRef.current.nodes.find((n) => n.id === nodeId);
      if (!stage || !node) {
        return;
      }
      const rect = stage.getBoundingClientRect();
      const v = viewRef.current;
      const k = v.k < 0.5 ? 0.9 : v.k;
      userInteractedRef.current = true;
      applyView({
        k,
        x: Math.round(rect.width / 2 - (node.x + W / 2) * k),
        y: Math.round(rect.height / 2 - (node.y + 160) * k),
      });
    },
    [applyView],
  );
  const centerOnNodeRef = useRef(centerOnNode);
  centerOnNodeRef.current = centerOnNode;

  const zoomAt = useCallback(
    (factor: number) => {
      const v = viewRef.current;
      const rect = stageRef.current?.getBoundingClientRect();
      const px = rect ? rect.width / 2 : 600;
      const py = rect ? rect.height / 2 : 360;
      const k = Math.max(MIN_K, Math.min(MAX_K, v.k * factor));
      if (k === v.k) {
        return;
      }
      const wx = (px - v.x) / v.k;
      const wy = (py - v.y) / v.k;
      userInteractedRef.current = true;
      applyView({ k, x: px - wx * k, y: py - wy * k });
    },
    [applyView],
  );

  // ---------------- 节点 CRUD ----------------
  const createNode = useCallback(
    (opts?: {
      prompt?: string;
      x?: number;
      y?: number;
      autoGenerate?: boolean;
      size?: string;
      count?: number;
      model?: string;
      silent?: boolean;
    }): string | null => {
      const cur = dataRef.current;
      if (cur.nodes.length >= AC.AC_MAX_NODES) {
        WB.showToast(`最多支持 ${AC.AC_MAX_NODES} 个节点`, "error");
        return null;
      }
      const rect = stageRef.current?.getBoundingClientRect();
      const center = rect
        ? screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
        : { x: 0, y: 0 };
      const spot = findFreeSpot(opts?.x ?? center.x - W / 2, opts?.y ?? center.y - 190);
      const imgCfg = getImageRequestConfig();
      const node = AC.createAiCanvasNode({
        x: spot.x,
        y: spot.y,
        prompt: opts?.prompt || "",
        model: opts?.model || imgCfg.model || AC.AC_DEFAULT_MODEL,
        size: opts?.size || AC.AC_DEFAULT_SIZE,
        count: opts?.count || 1,
      });
      commitData({ ...cur, nodes: [...cur.nodes, node] }, true);
      selectNode(node.id);
      revealNode(node.id);
      if (!opts?.silent && !opts?.autoGenerate) {
        // 新建节点后自动聚焦提示词输入框，方便直接输入画面描述
        window.setTimeout(() => {
          const el = rootRef.current?.querySelector(
            `.ac-node[data-node-id="${node.id}"] [data-testid="ac-node-prompt"]`,
          ) as HTMLTextAreaElement | null;
          el?.focus();
        }, 50);
      }
      if (opts?.autoGenerate && node.prompt.trim()) {
        window.setTimeout(() => runNodeRef.current(node.id), 20);
      }
      return node.id;
    },
    [commitData, findFreeSpot, revealNode, screenToWorld],
  );
  const createNodeRef = useRef(createNode);
  createNodeRef.current = createNode;

  const deleteNode = useCallback(
    (nodeId: string) => {
      const cur = dataRef.current;
      if (!cur.nodes.some((n) => n.id === nodeId)) {
        return;
      }
      const ctrl = abortMapRef.current.get(nodeId);
      if (ctrl) {
        ctrl.abort();
      }
      queueRef.current = queueRef.current.filter((id) => id !== nodeId);
      const nodes = cur.nodes.filter((n) => n.id !== nodeId);
      const edges = cur.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
      commitRef.current({ ...cur, nodes, edges }, true);
      if (selectedIdRef.current === nodeId) {
        selectNode(null);
      }
      WB.showToast("已删除节点（Ctrl+Z 可撤销）", "info");
    },
    [],
  );
  const deleteNodeRef = useRef(deleteNode);
  deleteNodeRef.current = deleteNode;

  const duplicateNode = (nodeId: string) => {
    const cur = dataRef.current;
    const src = cur.nodes.find((n) => n.id === nodeId);
    if (!src) {
      return;
    }
    if (cur.nodes.length >= AC.AC_MAX_NODES) {
      WB.showToast(`最多支持 ${AC.AC_MAX_NODES} 个节点`, "error");
      return;
    }
    const spot = findFreeSpot(src.x + 48, src.y + 48);
    const copy = AC.createAiCanvasNode({
      x: spot.x,
      y: spot.y,
      prompt: src.prompt,
      model: src.model,
      size: src.size,
      count: src.count,
      images: src.images.map((i) => ({ ...i, id: AC.acId("img") })),
      refs: src.refs.map((r) => ({ ...r, id: AC.acId("ref") })),
    });
    const activeIdx = src.images.findIndex((i) => i.id === (src.activeImageId || src.images[src.images.length - 1]?.id));
    if (activeIdx >= 0 && copy.images[activeIdx]) {
      copy.activeImageId = copy.images[activeIdx].id;
    }
    if (copy.images.length) {
      copy.status = "done";
    }
    commitRef.current({ ...cur, nodes: [...cur.nodes, copy] }, true);
    selectNode(copy.id);
    revealNode(copy.id);
    WB.showToast("已复制节点", "success");
  };

  const patchNode = (nodeId: string, patch: Partial<AiCanvasNode>, history: boolean) => {
    updateNodeRef.current(nodeId, (n) => ({ ...n, ...patch }), history);
  };

  const onPromptChange = (nodeId: string, value: string) => {
    updateNodeRef.current(nodeId, (n) => ({ ...n, prompt: value }), false);
  };

  const commitPromptHistory = (nodeId: string, oldPrompt: string) => {
    const cur = dataRef.current;
    const node = cur.nodes.find((n) => n.id === nodeId);
    if (!node || node.prompt === oldPrompt) {
      return;
    }
    const prev: AiCanvasData = {
      ...cur,
      nodes: cur.nodes.map((n) => (n.id === nodeId ? { ...n, prompt: oldPrompt } : n)),
    };
    pastRef.current = [...pastRef.current.slice(-49), sanitizeForHistory(prev)];
    futureRef.current = [];
    setHistTick((t) => t + 1);
  };

  const setActiveImage = (nodeId: string, imageId: string) => {
    updateNodeRef.current(nodeId, (n) => ({ ...n, activeImageId: imageId }), true);
  };

  const deleteImage = (nodeId: string, imageId: string) => {
    updateNodeRef.current(
      nodeId,
      (n) => {
        const images = n.images.filter((i) => i.id !== imageId);
        let activeImageId = n.activeImageId;
        if (activeImageId === imageId) {
          activeImageId = images[images.length - 1]?.id;
        }
        return {
          ...n,
          images,
          activeImageId,
          status: n.status === "done" && !images.length ? "idle" : n.status,
        };
      },
      true,
    );
  };

  const removeRef = (nodeId: string, refId: string) => {
    updateNodeRef.current(
      nodeId,
      (n) => ({ ...n, refs: n.refs.filter((r) => r.id !== refId) }),
      true,
    );
  };

  // 提示词 textarea 自适应高度
  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    root.querySelectorAll<HTMLTextAreaElement>(".ac-node__prompt").forEach((ta) => {
      ta.style.height = "auto";
      ta.style.height = `${Math.min(208, Math.max(62, ta.scrollHeight))}px`;
    });
  }, [data, stageSize]);

  // ---------------- 生成队列 ----------------
  const executeNode = async (nodeId: string) => {
    const node = dataRef.current.nodes.find((n) => n.id === nodeId);
    if (!node) {
      return;
    }
    runningRef.current.add(nodeId);
    const prompt = node.prompt.trim();
    const model = node.model || getImageRequestConfig().model;
    const size = node.size;
    const count = Math.max(1, Math.min(4, node.count || 1));
    const refs = AC.collectReferenceDataUrls(dataRef.current, nodeId);
    updateNodeRef.current(nodeId, (n) => ({ ...n, status: "running", error: undefined }), false);
    const ctrl = new AbortController();
    abortMapRef.current.set(nodeId, ctrl);
    try {
      const res = await requestAiImages({
        prompt,
        model,
        size,
        n: count,
        referenceImages: refs,
        signal: ctrl.signal,
      });
      if (!dataRef.current.nodes.some((n) => n.id === nodeId)) {
        return;
      }
      const newImages: AiCanvasImage[] = [];
      for (const rawImg of res.images) {
        if (!rawImg?.dataUrl) {
          continue;
        }
        const assetId = await saveAsset(rawImg.dataUrl);
        let w = rawImg.width || 0;
        let h = rawImg.height || 0;
        if (!w || !h) {
          try {
            const d = await probeImageDims(rawImg.dataUrl);
            w = d.width;
            h = d.height;
          } catch {
            w = 1024;
            h = 1024;
          }
        }
        newImages.push({
          id: AC.acId("img"),
          assetId,
          dataUrl: rawImg.dataUrl,
          width: w,
          height: h,
          mime: rawImg.mime || "image/png",
          bytes: rawImg.bytes || Math.round((rawImg.dataUrl.length * 3) / 4),
          prompt,
          ...(rawImg.revisedPrompt ? { revisedPrompt: rawImg.revisedPrompt } : {}),
          model: res.model || model,
          size,
          createdAt: Date.now(),
        });
      }
      if (!newImages.length) {
        throw new Error("生图接口没有返回图片");
      }
      updateNodeRef.current(
        nodeId,
        (n) => ({
          ...n,
          status: "done",
          error: undefined,
          images: [...n.images, ...newImages].slice(-AC.AC_MAX_NODE_IMAGES),
          activeImageId: newImages[0].id,
        }),
        true,
      );
      WB.showToast(
        `已生成 ${newImages.length} 张图片${res.elapsedMs ? `（${(res.elapsedMs / 1000).toFixed(1)}s）` : ""}`,
        "success",
      );
      // 生成完成后节点变高：若它仍是当前选中节点，平移画布避免新图片被底部工具栏 / 小地图遮挡
      if (selectedIdRef.current === nodeId) {
        revealNode(nodeId);
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || ctrl.signal.aborted) {
        updateNodeRef.current(
          nodeId,
          (n) => ({ ...n, status: n.images.length ? "done" : "idle", error: undefined }),
          false,
        );
      } else {
        const msg = err?.message || String(err);
        updateNodeRef.current(nodeId, (n) => ({ ...n, status: "error", error: msg.slice(0, 500) }), true);
        WB.showToast(`生成失败：${msg.slice(0, 70)}`, "error");
      }
    } finally {
      if (abortMapRef.current.get(nodeId) === ctrl) {
        abortMapRef.current.delete(nodeId);
      }
      runningRef.current.delete(nodeId);
      pumpRef.current();
    }
  };
  const executeNodeRef = useRef(executeNode);
  executeNodeRef.current = executeNode;

  const pump = () => {
    while (runningRef.current.size < MAX_RUNNING && queueRef.current.length) {
      const id = queueRef.current.shift() as string;
      if (!dataRef.current.nodes.some((n) => n.id === id) || runningRef.current.has(id)) {
        continue;
      }
      void executeNodeRef.current(id);
      setTick((t) => t + 1);
    }
  };
  const pumpRef = useRef(pump);
  pumpRef.current = pump;

  const runNode = (nodeId: string) => {
    const cur = dataRef.current;
    const node = cur.nodes.find((n) => n.id === nodeId);
    if (!node) {
      return;
    }
    if (!node.prompt.trim()) {
      WB.showToast("请先填写画面描述（提示词）", "error");
      return;
    }
    if (runningRef.current.has(nodeId) || queueRef.current.includes(nodeId)) {
      return;
    }
    // 还没拿到数据：把状态置为排队（不入历史，避免撤销后停在排队态）
    updateNodeRef.current(nodeId, (n) => ({ ...n, status: "queued", error: undefined }), false);
    queueRef.current.push(nodeId);
    pumpRef.current();
    if (queueRef.current.includes(nodeId) || runningRef.current.has(nodeId)) {
      setTick((t) => t + 1);
    }
  };
  const runNodeRef = useRef(runNode);
  runNodeRef.current = runNode;

  const cancelNode = (nodeId: string) => {
    const qi = queueRef.current.indexOf(nodeId);
    if (qi >= 0) {
      queueRef.current.splice(qi, 1);
      updateNodeRef.current(
        nodeId,
        (n) => ({ ...n, status: n.images.length ? "done" : "idle", error: undefined }),
        false,
      );
      setTick((t) => t + 1);
      return;
    }
    const ctrl = abortMapRef.current.get(nodeId);
    if (ctrl) {
      ctrl.abort();
    }
  };

  // 卸载时中止所有进行中的请求（结果不再回写）
  useEffect(() => {
    return () => {
      for (const ctrl of abortMapRef.current.values()) {
        try {
          ctrl.abort();
        } catch {
          // ignore
        }
      }
      abortMapRef.current.clear();
      queueRef.current = [];
      runningRef.current.clear();
    };
  }, []);

  // ---------------- 参考图上传 / 导入 ----------------
  const pickRefForNode = (nodeId: string) => {
    const node = dataRef.current.nodes.find((n) => n.id === nodeId);
    if (!node) {
      return;
    }
    if (node.refs.length >= AC.AC_MAX_NODE_REFS) {
      WB.showToast(`每个节点最多上传 ${AC.AC_MAX_NODE_REFS} 张参考图`, "error");
      return;
    }
    refUploadTargetRef.current = nodeId;
    refFileRef.current?.click();
  };

  const onRefFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const nodeId = refUploadTargetRef.current;
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    refUploadTargetRef.current = null;
    if (!nodeId || !files.length) {
      return;
    }
    const node = dataRef.current.nodes.find((n) => n.id === nodeId);
    if (!node) {
      return;
    }
    const room = AC.AC_MAX_NODE_REFS - node.refs.length;
    const picked = files.slice(0, Math.max(0, room));
    if (!picked.length) {
      WB.showToast(`每个节点最多上传 ${AC.AC_MAX_NODE_REFS} 张参考图`, "error");
      return;
    }
    const newRefs: AiCanvasRef[] = [];
    for (const f of picked) {
      try {
        const info = await fileToDataUrl(f);
        const assetId = await saveAsset(info.dataUrl);
        newRefs.push({
          id: AC.acId("ref"),
          assetId,
          dataUrl: info.dataUrl,
          width: info.width,
          height: info.height,
          mime: info.mime,
          bytes: info.bytes,
          name: f.name.slice(0, 100),
        });
      } catch (err: any) {
        WB.showToast(err?.message || "读取参考图失败", "error");
      }
    }
    if (newRefs.length) {
      const cur = dataRef.current;
      commitRef.current(
        {
          ...cur,
          nodes: cur.nodes.map((n) =>
            n.id === nodeId ? { ...n, refs: [...n.refs, ...newRefs].slice(0, AC.AC_MAX_NODE_REFS), updatedAt: Date.now() } : n,
          ),
        },
        true,
      );
      WB.showToast(`已添加 ${newRefs.length} 张参考图，生成时会作为参考图发送`, "success");
    }
  };

  const doExport = () => {
    try {
      const name = WB.getWhiteboardState().doc.name;
      const json = buildAiCanvasExport(name, dataRef.current, viewRef.current);
      downloadBlob(new Blob([json], { type: "application/json" }), `${safeFileName(name)}-AI画板.json`);
      WB.showToast("已导出 AI 画板 JSON（含图片，可用于备份或迁移）", "success");
    } catch (err: any) {
      WB.showToast(`导出失败：${err?.message || err}`, "error");
    }
  };
  const doExportRef = useRef(doExport);
  doExportRef.current = doExport;

  const onImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) {
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseAiCanvasImport(text);
      // 先写入资源库，保证快照 / 导出可用
      for (const n of parsed.canvas.nodes) {
        for (const img of n.images) {
          if (img.dataUrl) {
            img.assetId = await saveAsset(img.dataUrl);
          }
        }
        for (const ref of n.refs) {
          if (ref.dataUrl) {
            ref.assetId = await saveAsset(ref.dataUrl);
          }
        }
      }
      commitRef.current({ ...parsed.canvas, updatedAt: Date.now() }, true);
      selectNode(null);
      if (parsed.view) {
        applyView(parsed.view);
      } else {
        window.setTimeout(() => fitViewRef.current(), 80);
      }
      WB.showToast(
        `已导入 ${parsed.canvas.nodes.length} 个节点、${AC.aiCanvasCounts(parsed.canvas).images} 张图片${parsed.name ? `（${parsed.name}）` : ""}，可按 Ctrl+Z 撤销`,
        "success",
      );
    } catch (err: any) {
      WB.showToast(`导入失败：${err?.message || err}`, "error");
    }
  };

  // ---------------- 图片操作：下载 / 发送到白板 / 插入到笔记 ----------------
  const downloadImage = (img: AiCanvasImage, node: AiCanvasNode, index: number) => {
    if (!img.dataUrl) {
      WB.showToast("原图数据缺失（可能是历史快照恢复时资源已清理）", "error");
      return;
    }
    const base = safeFileName((img.prompt || node.prompt || "AI生成").replace(/\s+/g, " ").slice(0, 24), "AI生成图片");
    const ok = downloadDataUrl(img.dataUrl, `${base}-${index + 1}.${extFromMime(img.mime)}`);
    WB.showToast(ok ? "已开始下载图片" : "下载失败", ok ? "success" : "error");
  };

  const sendToWhiteboard = async (img: AiCanvasImage, _node: AiCanvasNode) => {
    if (!img.dataUrl) {
      WB.showToast("图片数据缺失，无法发送到白板", "error");
      return;
    }
    try {
      const st = WB.getWhiteboardState();
      const pageId = st.doc.activePageId;
      const page = st.doc.pages.find((p) => p.id === pageId);
      const existing = (((page?.elements || []) as any[]) || []).filter((el) => el && !el.isDeleted);
      let x = 0;
      let y = 0;
      if (existing.length) {
        try {
          const b = getCommonBounds(existing as any) as unknown as [number, number, number, number];
          x = b[2] + 60;
          y = b[1];
        } catch {
          x = 0;
          y = 0;
        }
      }
      const scale = Math.min(1, 520 / Math.max(img.width || 1024, 1));
      const w = Math.round((img.width || 1024) * scale);
      const h = Math.round((img.height || 1024) * scale);
      const fileId = `acf${AC.acId("").replace(/[^a-z0-9]/gi, "").slice(0, 18)}`;
      const file = {
        id: fileId,
        mimeType: img.mime || "image/jpeg",
        dataURL: img.dataUrl,
        created: Date.now(),
      };
      const [element] = convertToExcalidrawElements(
        [{ type: "image", x, y, width: w, height: h, fileId, status: "saved" } as any],
        { regenerateIds: true },
      );
      const elId = (element as any).id as string;
      const api = WB.getWhiteboardApi();
      if (api) {
        try {
          api.addFiles([file as any]);
        } catch {
          // ignore：addFiles 失败时仍尝试写入元素
        }
      }
      WB.aiWritePageElements(pageId, [...existing, element], api ? { selectedElementIds: { [elId]: true } } : { files: { [fileId]: file }, selectedElementIds: { [elId]: true } });
      WB.setMode("whiteboard");
      window.setTimeout(() => {
        WB.focusWhiteboardElement(elId);
      }, 160);
      WB.showToast("已发送到白板画布并选中", "success");
    } catch (err: any) {
      WB.showToast(`发送到白板失败：${err?.message || err}`, "error");
    }
  };

  const sendToNotebook = async (img: AiCanvasImage, node: AiCanvasNode) => {
    if (!img.dataUrl) {
      WB.showToast("图片数据缺失，无法插入到笔记", "error");
      return;
    }
    try {
      const st = WB.getWhiteboardState();
      const pageId = st.doc.activePageId;
      const page = st.doc.pages.find((p) => p.id === pageId);
      const notebook = page?.notebook
        ? (JSON.parse(JSON.stringify(page.notebook)) as NB.NotebookData)
        : NB.createNotebook();
      let note = NB.findActiveNote(notebook);
      if (!note) {
        note = NB.createNote(notebook.folders[0]?.id ?? null);
        notebook.notes.push(note);
        notebook.activeNoteId = note.id;
      }
      const prevMd = note.markdown || "";
      const sep = !prevMd ? "" : prevMd.endsWith("\n\n") ? "" : prevMd.endsWith("\n") ? "\n" : "\n\n";
      const allowance = NB.MAX_NOTE_CONTENT - prevMd.length - sep.length - 40;
      if (allowance < 2000) {
        WB.showToast("当前笔记正文过长，剩余空间不足，请新建笔记后再插入图片", "error");
        return;
      }
      let compact = await compressDataUrlForNote(img.dataUrl);
      if (compact.dataUrl.length > allowance) {
        compact = await resizeImageDataUrl(img.dataUrl, 420, "image/jpeg", 0.62);
      }
      if (compact.dataUrl.length > allowance) {
        compact = await resizeImageDataUrl(img.dataUrl, 320, "image/jpeg", 0.56);
      }
      if (compact.dataUrl.length > allowance) {
        WB.showToast("当前笔记正文过长，无法插入这张图片，请新建笔记后再试", "error");
        return;
      }
      const alt = (node.prompt || img.prompt || "AI 生成图片").replace(/[\[\]\r\n]/g, " ").trim().slice(0, 40) || "AI 生成图片";
      note.markdown = `${prevMd}${sep}![${alt}](${compact.dataUrl})\n`;
      if (!note.title) {
        note.title = (node.prompt || "AI 生成图片").replace(/\s+/g, " ").trim().slice(0, 20) || "AI 生成图片";
      }
      const normalized = NB.normalizeNotebook(notebook) || notebook;
      WB.setPageNotebook(pageId, normalized);
      WB.setMode("notebook");
      WB.showToast(`已插入到笔记《${note.title || "未命名"}》`, "success");
    } catch (err: any) {
      WB.showToast(`插入到笔记失败：${err?.message || err}`, "error");
    }
  };

  // ---------------- 提示词库操作 ----------------
  const selectedNode = data.nodes.find((n) => n.id === selectedId) || null;
  const selectedIdx = selectedNode ? data.nodes.findIndex((n) => n.id === selectedNode.id) : -1;
  const selectedNodeRef = useRef(selectedNode);
  selectedNodeRef.current = selectedNode;

  const toggleFav = (id: string) => {
    setFavIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      saveFavoriteIds(next);
      return next;
    });
  };

  const applyPrompt = (tpl: PromptTemplate, autoGenerate: boolean) => {
    const selId = selectedIdRef.current;
    const sel = selId ? dataRef.current.nodes.find((n) => n.id === selId) : null;
    if (sel && !autoGenerate) {
      updateNodeRef.current(sel.id, (n) => ({ ...n, prompt: tpl.prompt }), true);
      const idx = dataRef.current.nodes.findIndex((n) => n.id === sel.id);
      WB.showToast(`已填入节点 #${idx + 1}：${tpl.title}`, "success");
      return;
    }
    const id = createNodeRef.current({ prompt: tpl.prompt, autoGenerate, silent: true });
    if (id) {
      WB.showToast(autoGenerate ? `已新建节点并开始生成：${tpl.title}` : `已新建节点并填入提示词：${tpl.title}`, "success");
    }
  };

  const libItems = useMemo(
    () => filterPrompts(libCategory, libQuery, favIds, customPrompts),
    [libCategory, libQuery, favIds, customPrompts],
  );

  // ---------------- 画布助手 ----------------
  const createNodeFromAssistant = (args: any, fallbackPrompt: string): { node: AiCanvasNode; index: number } | null => {
    const cur = dataRef.current;
    if (cur.nodes.length >= AC.AC_MAX_NODES) {
      WB.showToast(`最多支持 ${AC.AC_MAX_NODES} 个节点`, "error");
      return null;
    }
    const prompt = String(args?.prompt || fallbackPrompt || "").trim().slice(0, 4000);
    if (!prompt) {
      return null;
    }
    const allowedSizes = IMAGE_SIZE_PRESETS.map((s) => s.value);
    const size = allowedSizes.includes(args?.size) ? args.size : AC.AC_DEFAULT_SIZE;
    const rawCount = Math.round(Number(args?.count) || 1);
    const count = Math.max(1, Math.min(4, Number.isFinite(rawCount) ? rawCount : 1));
    const sel = cur.nodes.find((n) => n.id === selectedIdRef.current);
    let x: number;
    let y: number;
    if (sel) {
      x = sel.x + W + 88;
      y = sel.y;
    } else if (cur.nodes.length) {
      let maxRight = -Infinity;
      for (const n of cur.nodes) {
        maxRight = Math.max(maxRight, n.x + W);
      }
      x = maxRight + 88;
      y = Math.min(...cur.nodes.map((n) => n.y));
    } else {
      const rect = stageRef.current?.getBoundingClientRect();
      const center = rect ? screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2) : { x: 0, y: 0 };
      x = center.x - W / 2;
      y = center.y - 190;
    }
    const spot = findFreeSpot(x, y);
    const node = AC.createAiCanvasNode({
      x: spot.x,
      y: spot.y,
      prompt,
      size,
      count,
      model: getImageRequestConfig().model || AC.AC_DEFAULT_MODEL,
    });
    const nextNodes = [...cur.nodes, node];
    let edges = cur.edges;
    const refIdx = Number(args?.reference_node_index);
    if (Number.isFinite(refIdx) && refIdx >= 1 && refIdx <= cur.nodes.length) {
      const src = cur.nodes[Math.floor(refIdx) - 1];
      if (src && !AC.validateNewEdge({ ...cur, nodes: nextNodes, edges }, src.id, node.id)) {
        edges = [...edges, { id: AC.acId("e"), from: src.id, to: node.id }];
      }
    }
    commitRef.current({ ...cur, nodes: nextNodes, edges }, true);
    selectNode(node.id);
    revealNode(node.id);
    window.setTimeout(() => runNodeRef.current(node.id), 30);
    return { node, index: nextNodes.length - 1 };
  };

  const sendAssistant = async () => {
    const text = assistantInput.trim();
    if (!text || assistantBusyRef.current) {
      return;
    }
    setAssistantInput("");
    const prevMsgs = assistantMsgsRef.current;
    const userMsg: AssistantMsg = { id: AC.acId("m"), role: "user", text };
    setAssistantMsgs([...prevMsgs, userMsg]);
    setAssistantBusy(true);
    assistantBusyRef.current = true;
    const sys = buildAssistantSystem(dataRef.current, selectedIdRef.current);
    const historyMsgs = prevMsgs
      .filter((m) => m.role !== "error")
      .slice(-10)
      .map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.text }));
    const chat = [
      { role: "system", content: sys },
      ...historyMsgs,
      { role: "user", content: text },
    ];
    const pushMsg = (m: AssistantMsg) => setAssistantMsgs((list) => [...list, m]);
    try {
      let res: { text: string; toolCalls?: AssistantToolCall[] };
      try {
        res = await chatCanvasAssistant(chat, { tools: [ASSISTANT_TOOL], maxTokens: 1200 });
      } catch (err: any) {
        // 部分模型 / 网关不支持 function calling：退回普通对话
        if (/tool|function/i.test(String(err?.message || ""))) {
          res = await chatCanvasAssistant(chat, { maxTokens: 1200 });
        } else {
          throw err;
        }
      }
      const calls = (res.toolCalls || []).filter((c) => c.function?.name === "create_image_node");
      if (calls.length) {
        const parts: string[] = [];
        let firstNodeId = "";
        for (const call of calls.slice(0, 3)) {
          let args: any = {};
          try {
            args = JSON.parse(call.function?.arguments || "{}");
          } catch {
            args = {};
          }
          const created = createNodeFromAssistant(args, text);
          if (created) {
            parts.push(
              `已创建节点 #${created.index + 1} 并开始生成：${String(created.node.prompt).slice(0, 90)}${
                created.node.prompt.length > 90 ? "…" : ""
              }`,
            );
            if (!firstNodeId) {
              firstNodeId = created.node.id;
            }
          }
        }
        if (res.text && res.text.trim()) {
          parts.unshift(res.text.trim());
        }
        pushMsg({
          id: AC.acId("m"),
          role: "assistant",
          text: parts.join("\n") || "已创建生图节点并开始生成。",
          ...(firstNodeId ? { nodeId: firstNodeId } : {}),
        });
      } else if (res.text && res.text.trim()) {
        pushMsg({ id: AC.acId("m"), role: "assistant", text: res.text.trim() });
      } else {
        pushMsg({ id: AC.acId("m"), role: "error", text: "模型没有返回内容，请换个说法再试一次。" });
      }
    } catch (err: any) {
      const msg = err?.message || String(err);
      pushMsg({ id: AC.acId("m"), role: "error", text: msg });
      if (/API Key|模型与 API 设置|未配置/.test(msg)) {
        WB.showToast("请先在「设置 → AI 设置…」中配置模型与 Key", "error");
      }
    } finally {
      setAssistantBusy(false);
      assistantBusyRef.current = false;
    }
  };

  useEffect(() => {
    const el = assistantScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [assistantMsgs, assistantBusy]);

  // ---------------- 舞台交互：平移 / 缩放 / 连线 / 拖拽 ----------------
  const onStagePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) {
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest(".ac-node, .ac-ui")) {
      return;
    }
    if (selectedIdRef.current) {
      selectNode(null);
    }
    if (e.button === 0) {
      panRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        vx: viewRef.current.x,
        vy: viewRef.current.y,
      };
      setPanning(true);
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      e.preventDefault();
    }
  };
  const onStagePointerMove = (e: React.PointerEvent) => {
    const p = panRef.current;
    if (!p || p.pointerId !== e.pointerId) {
      return;
    }
    const dx = e.clientX - p.startX;
    const dy = e.clientY - p.startY;
    if (Math.abs(dx) + Math.abs(dy) > 2) {
      userInteractedRef.current = true;
    }
    applyView({ ...viewRef.current, x: p.vx + dx, y: p.vy + dy });
  };
  const endPan = (e: React.PointerEvent) => {
    if (panRef.current?.pointerId !== e.pointerId) {
      return;
    }
    panRef.current = null;
    setPanning(false);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  // 滚轮缩放（以光标为中心；文本域 / 面板内滚动不缩放）
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const onWheel = (e: WheelEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest("textarea, input, .ac-lib, .ac-assistant, .ac-lightbox")) {
        const ta = t.closest("textarea") as HTMLTextAreaElement | null;
        if (ta && ta.scrollHeight > ta.clientHeight + 2 && !e.ctrlKey) {
          const atTop = ta.scrollTop <= 0 && e.deltaY < 0;
          const atBottom = ta.scrollTop + ta.clientHeight >= ta.scrollHeight - 1 && e.deltaY > 0;
          if (!atTop && !atBottom) {
            return;
          }
        }
        return;
      }
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const v = viewRef.current;
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0012));
      const k = Math.max(MIN_K, Math.min(MAX_K, v.k * factor));
      if (Math.abs(k - v.k) < 1e-4) {
        return;
      }
      const worldX = (cx - v.x) / v.k;
      const worldY = (cy - v.y) / v.k;
      userInteractedRef.current = true;
      applyView({ k, x: cx - worldX * k, y: cy - worldY * k });
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [applyView]);

  const startNodeDrag = (e: React.PointerEvent, node: AiCanvasNode) => {
    if (e.button !== 0) {
      return;
    }
    const t = e.target as HTMLElement;
    if (t.closest("button, input, textarea, select, a")) {
      return;
    }
    e.stopPropagation();
    if (selectedIdRef.current !== node.id) {
      selectNode(node.id);
    }
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = {
      id: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.x,
      origY: node.y,
      moved: false,
      pointerId: e.pointerId,
    };
  };
  const onNodeDragMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) {
      return;
    }
    const dx = (e.clientX - d.startX) / viewRef.current.k;
    const dy = (e.clientY - d.startY) / viewRef.current.k;
    if (!d.moved && Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) < 4) {
      return;
    }
    d.moved = true;
    setDragPos({ id: d.id, x: Math.round(d.origX + dx), y: Math.round(d.origY + dy) });
  };
  const endNodeDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) {
      return;
    }
    dragRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDragPos(null);
    if (!d.moved) {
      return;
    }
    const k = viewRef.current.k;
    const nx = Math.round(d.origX + (e.clientX - d.startX) / k);
    const ny = Math.round(d.origY + (e.clientY - d.startY) / k);
    if (nx !== d.origX || ny !== d.origY) {
      updateNodeRef.current(d.id, (n) => ({ ...n, x: nx, y: ny }), true);
    }
  };

  const connectMoveRef = useRef<(e: PointerEvent) => void>(() => {});
  const connectUpRef = useRef<(e: PointerEvent) => void>(() => {});
  connectMoveRef.current = (e: PointerEvent) => {
    if (!connectRef.current) {
      return;
    }
    const p = screenToWorld(e.clientX, e.clientY);
    setConnecting({ from: connectRef.current.from, x: p.x, y: p.y });
  };
  connectUpRef.current = (e: PointerEvent) => {
    window.removeEventListener("pointermove", connectMoveRef.current);
    window.removeEventListener("pointerup", connectUpRef.current);
    const c = connectRef.current;
    connectRef.current = null;
    setConnecting(null);
    if (!c) {
      return;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const portIn = el?.closest?.("[data-port-in]") as HTMLElement | null;
    const nodeEl = el?.closest?.(".ac-node") as HTMLElement | null;
    const to = portIn?.getAttribute("data-port-in") || nodeEl?.getAttribute("data-node-id") || "";
    if (!to || to === c.from) {
      return;
    }
    const cur = dataRef.current;
    const err = AC.validateNewEdge(cur, c.from, to);
    if (err) {
      WB.showToast(`无法连线：${err}`, "error");
      return;
    }
    commitRef.current({ ...cur, edges: [...cur.edges, { id: AC.acId("e"), from: c.from, to }] }, true);
    WB.showToast("已连线：上游节点的当前输出图会作为下游节点的参考图", "success");
  };
  const startConnect = (e: React.PointerEvent, nodeId: string) => {
    if (e.button !== 0) {
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    connectRef.current = { from: nodeId };
    const p = screenToWorld(e.clientX, e.clientY);
    setConnecting({ from: nodeId, x: p.x, y: p.y });
    window.addEventListener("pointermove", connectMoveRef.current);
    window.addEventListener("pointerup", connectUpRef.current);
  };

  const deleteEdge = (edgeId: string) => {
    const cur = dataRef.current;
    commitRef.current({ ...cur, edges: cur.edges.filter((e) => e.id !== edgeId) }, true);
    WB.showToast("已删除连线（Ctrl+Z 可撤销）", "info");
  };

  // ---------------- 小地图 ----------------
  const mini = useMemo(() => {
    if (!data.nodes.length) {
      return null;
    }
    const vw = stageSize.w / view.k;
    const vh = stageSize.h / view.k;
    const vx = -view.x / view.k;
    const vy = -view.y / view.k;
    let minX = vx;
    let minY = vy;
    let maxX = vx + vw;
    let maxY = vy + vh;
    const heights = data.nodes.map(() => 320);
    data.nodes.forEach((n) => {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + W);
      maxY = Math.max(maxY, n.y + 320);
    });
    const pad = 120;
    minX -= pad;
    minY -= pad;
    maxX += pad;
    maxY += pad;
    const mw = 176;
    const mh = 116;
    const s = Math.min(mw / (maxX - minX), mh / (maxY - minY));
    const ox = (mw - (maxX - minX) * s) / 2;
    const oy = (mh - (maxY - minY) * s) / 2;
    return {
      mw,
      mh,
      minX,
      minY,
      s,
      ox,
      oy,
      viewRect: {
        x: ox + (vx - minX) * s,
        y: oy + (vy - minY) * s,
        w: vw * s,
        h: vh * s,
      },
      nodes: data.nodes.map((n, i) => ({
        id: n.id,
        x: ox + (n.x - minX) * s,
        y: oy + (n.y - minY) * s,
        w: Math.max(4, W * s),
        h: Math.max(4, heights[i] * s),
        active: n.id === selectedId,
      })),
    };
  }, [data.nodes, view, stageSize, selectedId]);
  const miniRef = useRef(mini);
  miniRef.current = mini;
  const miniDragRef = useRef(false);

  const jumpMini = (e: React.PointerEvent) => {
    const m = miniRef.current;
    const el = e.currentTarget as SVGSVGElement;
    if (!m) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * m.mw;
    const my = ((e.clientY - rect.top) / Math.max(1, rect.height)) * m.mh;
    const wx = m.minX + (mx - m.ox) / m.s;
    const wy = m.minY + (my - m.oy) / m.s;
    const v = viewRef.current;
    userInteractedRef.current = true;
    applyView({
      ...v,
      x: stageSizeRef.current.w / 2 - wx * v.k,
      y: stageSizeRef.current.h / 2 - wy * v.k,
    });
  };

  // ---------------- 跨模式事件（命令面板） ----------------
  const actionHandlerRef = useRef<(a: Focus.AiCanvasAction) => void>(() => {});
  const focusHandlerRef = useRef<() => void>(() => {});
  actionHandlerRef.current = (action) => {
    switch (action) {
      case "new-node": {
        const payload = Focus.consumeAiCanvasActionPayload();
        createNodeRef.current(
          payload && (payload.prompt || payload.size || payload.autoGenerate !== undefined)
            ? {
                prompt: payload.prompt,
                size: payload.size,
                autoGenerate: payload.autoGenerate !== false && !!payload.prompt,
              }
            : {},
        );
        break;
      }
      case "prompt-library":
        setLibOpen((v) => !v);
        break;
      case "toggle-assistant":
        setAssistantOpen((v) => !v);
        break;
      case "fit":
        fitViewRef.current();
        break;
      case "export-json":
        doExportRef.current();
        break;
      case "import-json":
        importInputRef.current?.click();
        break;
      default:
        break;
    }
  };
  focusHandlerRef.current = () => {
    const nodeId = Focus.consumeAiCanvasFocus();
    if (!nodeId) {
      return;
    }
    const node = dataRef.current.nodes.find((n) => n.id === nodeId);
    if (!node) {
      return;
    }
    selectNode(nodeId);
    centerOnNodeRef.current(nodeId);
  };
  useEffect(() => {
    const onAct = (event: Event) => {
      const detail = (event as CustomEvent).detail as Focus.AiCanvasAction;
      actionHandlerRef.current(Focus.consumeAiCanvasAction() || detail);
    };
    const onFocus = () => focusHandlerRef.current();
    window.addEventListener(Focus.AICANVAS_ACTION_EVENT, onAct);
    window.addEventListener(Focus.AICANVAS_FOCUS_EVENT, onFocus);
    focusHandlerRef.current();
    // 组件挂载前派发的动作（例如从顶栏 AI 菜单切换到 AI 画板并新建节点 / 打开提示词库）在挂载后补执行
    const pendingAction = Focus.consumeAiCanvasAction();
    if (pendingAction) {
      actionHandlerRef.current(pendingAction);
    }
    return () => {
      window.removeEventListener(Focus.AICANVAS_ACTION_EVENT, onAct);
      window.removeEventListener(Focus.AICANVAS_FOCUS_EVENT, onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 键盘：Esc / 撤销重做 / 删除节点
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "SELECT" || t.isContentEditable);
      if (e.key === "Escape") {
        if (lightboxRef.current) {
          return; // 由 lightbox 自己的捕获监听处理
        }
        if (typing) {
          return;
        }
        if (connectRef.current) {
          connectRef.current = null;
          setConnecting(null);
          window.removeEventListener("pointermove", connectMoveRef.current);
          window.removeEventListener("pointerup", connectUpRef.current);
          return;
        }
        if (selectedIdRef.current) {
          selectNode(null);
        }
        return;
      }
      if (typing) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          redoRef.current();
        } else {
          undoRef.current();
        }
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redoRef.current();
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedIdRef.current) {
        e.preventDefault();
        deleteNodeRef.current(selectedIdRef.current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 大图预览 Esc 关闭
  useEffect(() => {
    if (!lightbox) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setLightbox(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightbox]);

  // ---------------- 渲染数据 ----------------
  const counts = AC.aiCanvasCounts(data);
  const imageModelLabel = useMemo(() => {
    void cfgTick;
    return getImageRequestConfig().model || "未配置";
  }, [cfgTick]);

  const lightboxData = useMemo(() => {
    if (!lightbox) {
      return null;
    }
    const nodeIdx = data.nodes.findIndex((n) => n.id === lightbox.nodeId);
    if (nodeIdx < 0) {
      return null;
    }
    const node = data.nodes[nodeIdx];
    const imgIndex = node.images.findIndex((i) => i.id === lightbox.imageId);
    if (imgIndex < 0) {
      return null;
    }
    return { node, nodeIdx, img: node.images[imgIndex], imgIndex };
  }, [lightbox, data]);

  const runningCount = data.nodes.filter((n) => n.status === "running").length;
  const queuedCount = data.nodes.filter((n) => n.status === "queued").length;
  void tick;

  // ============================================================ JSX
  return (
    <div
      ref={rootRef}
      className={`ac-root${panning ? " is-panning" : ""}`}
      style={{ fontFamily: CANVAS_FONT }}
      data-testid="wb-ai-canvas"
      data-mode="ai-canvas"
      data-nodes={counts.nodes}
      data-images={counts.images}
      data-edges={counts.edges}
      data-selected={selectedId || ""}
    >
      <TopbarExtra>
        <button
          type="button"
          className="ac-topbar-model"
          data-testid="ac-topbar-model"
          title="当前生图模型（点击打开「设置 → AI 设置…」）"
          onClick={() => openAiModal("settings")}
        >
          <AcIcon name="image" size={13} />
          <span className="ac-topbar-model__label">生图模型</span>
          <span className="ac-topbar-model__name">{imageModelLabel}</span>
        </button>
      </TopbarExtra>

      <div
        ref={stageRef}
        className="ac-stage"
        data-testid="ac-stage"
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        <div
          className="ac-world"
          data-testid="ac-world"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
        >
          {/* 连线层 */}
          <svg className="ac-edges" aria-hidden="true">
            <defs>
              <marker
                id="ac-arrow"
                viewBox="0 0 10 10"
                refX="8.6"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M0 0 L10 5 L0 10 z" />
              </marker>
            </defs>
            {data.edges.map((edge) => {
              const fromIdx = data.nodes.findIndex((n) => n.id === edge.from);
              const toIdx = data.nodes.findIndex((n) => n.id === edge.to);
              const from = data.nodes[fromIdx];
              const to = data.nodes[toIdx];
              if (!from || !to) {
                return null;
              }
              const x1 = from.x + W;
              const y1 = from.y + 20;
              const x2 = to.x;
              const y2 = to.y + 20;
              const mx = (x1 + x2) / 2;
              const my = (y1 + y2) / 2;
              const d = edgePath(x1, y1, x2, y2);
              return (
                <g
                  key={edge.id}
                  className="ac-edge"
                  data-testid="ac-edge"
                  data-edge-id={edge.id}
                  data-from={edge.from}
                  data-to={edge.to}
                >
                  <path className="ac-edge__hit" d={d} />
                  <path className="ac-edge__line" d={d} markerEnd="url(#ac-arrow)" />
                  <g
                    className="ac-edge__del"
                    data-testid="ac-edge-delete"
                    transform={`translate(${mx}, ${my})`}
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteEdge(edge.id);
                    }}
                  >
                    <title>删除连线</title>
                    <circle r="9" />
                    <path d="M-3.2 -3.2 L3.2 3.2 M3.2 -3.2 L-3.2 3.2" />
                  </g>
                </g>
              );
            })}
            {connecting &&
              (() => {
                const src = data.nodes.find((n) => n.id === connecting.from);
                if (!src) {
                  return null;
                }
                return (
                  <path
                    className="ac-edge__temp"
                    d={edgePath(src.x + W, src.y + 20, connecting.x, connecting.y)}
                    data-testid="ac-edge-temp"
                  />
                );
              })()}
          </svg>

          {/* 节点卡片 */}
          {data.nodes.map((node, idx) => {
            const pos = dragPos && dragPos.id === node.id ? dragPos : { x: node.x, y: node.y };
            const isSel = selectedId === node.id;
            const busy = node.status === "queued" || node.status === "running";
            const upstream = data.edges
              .filter((e) => e.to === node.id)
              .map((e) => {
                const srcIdx = data.nodes.findIndex((n) => n.id === e.from);
                const src = data.nodes[srcIdx];
                return { edgeId: e.id, src, srcIdx, img: AC.getNodeActiveImage(src) };
              })
              .filter((u) => u.srcIdx >= 0 && u.src);
            const queuePos = node.status === "queued" ? queueRef.current.indexOf(node.id) + 1 : 0;
            const refCount = upstream.length + node.refs.length;
            const modelOptions = Array.from(
              new Set(
                [
                  imageModelLabel && imageModelLabel !== "未配置" ? imageModelLabel : "",
                  ...IMAGE_MODEL_PRESETS.map((p) => p.model).filter(Boolean),
                  node.model,
                ].filter(Boolean) as string[],
              ),
            );
            const sizeOptions = IMAGE_SIZE_PRESETS.some((s) => s.value === node.size)
              ? IMAGE_SIZE_PRESETS
              : [{ value: node.size, label: node.size, hint: node.size }, ...IMAGE_SIZE_PRESETS];
            const activeImg = AC.getNodeActiveImage(node);
            const elapsed = Math.max(0, Math.floor((Date.now() - node.updatedAt) / 1000));
            return (
              <div
                key={node.id}
                className={`ac-node${isSel ? " is-selected" : ""}${busy ? " is-busy" : ""}${
                  node.status === "error" ? " is-error" : ""
                }`}
                data-node-id={node.id}
                data-testid="ac-node"
                data-node-index={idx}
                data-status={node.status}
                style={{ left: pos.x, top: pos.y, width: W }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (selectedIdRef.current !== node.id) {
                    selectNode(node.id);
                  }
                }}
              >
                <div
                  className="ac-node__head"
                  data-testid="ac-node-head"
                  title="按住标题栏拖动节点"
                  onPointerDown={(e) => startNodeDrag(e, node)}
                  onPointerMove={onNodeDragMove}
                  onPointerUp={endNodeDrag}
                  onPointerCancel={endNodeDrag}
                >
                  <span className="ac-node__no" data-testid="ac-node-no">
                    #{idx + 1}
                  </span>
                  <span className="ac-node__kind">{refCount ? `参考图生图 ×${refCount}` : "文生图"}</span>
                  <span className="ac-node__grow" />
                  {busy && <span className="ac-spinner ac-spinner--sm" />}
                  <button
                    type="button"
                    className="ac-node__btn"
                    data-testid="ac-node-duplicate"
                    title="复制节点"
                    onClick={(e) => {
                      e.stopPropagation();
                      duplicateNode(node.id);
                    }}
                  >
                    <AcIcon name="copy" size={14} />
                  </button>
                  <button
                    type="button"
                    className="ac-node__btn"
                    data-testid="ac-node-delete"
                    title="删除节点"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteNode(node.id);
                    }}
                  >
                    <AcIcon name="close" size={14} />
                  </button>
                </div>
                <div
                  className="ac-port ac-port--in"
                  data-port-in={node.id}
                  data-testid="ac-port-in"
                  title="输入口：把上游节点的输出口拖到这里，建立参考图连线"
                />
                <div
                  className="ac-port ac-port--out"
                  data-port-out={node.id}
                  data-testid="ac-port-out"
                  title="输出口：按住拖到另一个节点的输入口（或节点上）"
                  onPointerDown={(e) => startConnect(e, node.id)}
                />
                <div className="ac-node__body">
                  {(upstream.length > 0 || node.refs.length > 0) && (
                    <div className="ac-node__refs" data-testid="ac-node-refs">
                      {upstream.map((u) => (
                        <div
                          key={u.edgeId}
                          className={`ac-ref ac-ref--link${u.img?.dataUrl ? "" : " is-pending"}`}
                          data-testid="ac-node-upstream-ref"
                          title={
                            u.img
                              ? `参考图来自节点 #${u.srcIdx + 1} 的当前输出（点击定位上游节点）`
                              : `来自节点 #${u.srcIdx + 1}（该节点还没有生成结果，暂不发送参考图）`
                          }
                          onClick={() => centerOnNode(u.src!.id)}
                        >
                          {u.img?.dataUrl ? (
                            <img src={u.img.dataUrl} alt="" draggable={false} />
                          ) : (
                            <AcIcon name="image" size={14} />
                          )}
                          <span className="ac-ref__tag">↑ #{u.srcIdx + 1}</span>
                        </div>
                      ))}
                      {node.refs.map((ref) => (
                        <div key={ref.id} className="ac-ref" data-testid="ac-node-ref" title={ref.name || "已上传参考图"}>
                          {ref.dataUrl ? (
                            <img src={ref.dataUrl} alt="" draggable={false} />
                          ) : (
                            <AcIcon name="image" size={14} />
                          )}
                          <button
                            type="button"
                            className="ac-ref__x"
                            data-testid="ac-node-ref-remove"
                            title="移除参考图"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeRef(node.id, ref.id);
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <textarea
                    className="ac-node__prompt"
                    data-testid="ac-node-prompt"
                    rows={3}
                    value={node.prompt}
                    placeholder="描述你想生成的画面，例如：一只橘猫坐在窗台上晒太阳，温暖水彩风格…（Ctrl+Enter 生成）"
                    spellCheck={false}
                    onChange={(e) => onPromptChange(node.id, e.target.value)}
                    onFocus={(e) => {
                      promptStartRef.current = node.prompt;
                      e.stopPropagation();
                    }}
                    onBlur={() => commitPromptHistory(node.id, promptStartRef.current)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                        e.preventDefault();
                        runNode(node.id);
                      }
                      if (e.key === "Escape") {
                        (e.currentTarget as HTMLTextAreaElement).blur();
                      }
                    }}
                  />
                  <div className="ac-node__params">
                    <select
                      className="ac-select ac-select--model"
                      data-testid="ac-node-model"
                      value={node.model}
                      title={`生图模型：${node.model}`}
                      onChange={(e) => patchNode(node.id, { model: e.target.value }, true)}
                    >
                      {modelOptions.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <select
                      className="ac-select"
                      data-testid="ac-node-size"
                      value={node.size}
                      title={`出图尺寸：${node.size}`}
                      onChange={(e) => patchNode(node.id, { size: e.target.value }, true)}
                    >
                      {sizeOptions.map((s) => (
                        <option key={s.value} value={s.value} title={s.hint}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <select
                      className="ac-select ac-select--count"
                      data-testid="ac-node-count"
                      value={node.count}
                      title="每次生成张数（1–4）"
                      onChange={(e) => patchNode(node.id, { count: Math.max(1, Math.min(4, Number(e.target.value) || 1)) }, true)}
                    >
                      {[1, 2, 3, 4].map((n) => (
                        <option key={n} value={n}>
                          {n} 张
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="ac-node__actions">
                    <button
                      type="button"
                      className="ac-node__ghost"
                      data-testid="ac-node-add-ref"
                      title="上传本地图片作为参考图（图生图 / 参考图编辑）"
                      onClick={(e) => {
                        e.stopPropagation();
                        pickRefForNode(node.id);
                      }}
                    >
                      <AcIcon name="upload" size={13} /> 参考图
                    </button>
                    <button
                      type="button"
                      className="ac-node__ghost"
                      data-testid="ac-node-lib"
                      title="从提示词库选择提示词"
                      onClick={(e) => {
                        e.stopPropagation();
                        selectNode(node.id);
                        setLibOpen(true);
                      }}
                    >
                      <AcIcon name="library" size={13} /> 提示词
                    </button>
                    <span className="ac-node__grow" />
                    {busy ? (
                      <button
                        type="button"
                        className="ac-btn ac-btn--danger-soft ac-node__gen"
                        data-testid="ac-node-cancel"
                        onClick={(e) => {
                          e.stopPropagation();
                          cancelNode(node.id);
                        }}
                      >
                        <AcIcon name="stop" size={12} /> {node.status === "queued" ? "取消排队" : "取消生成"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ac-btn ac-btn--primary ac-node__gen"
                        data-testid="ac-node-generate"
                        disabled={!node.prompt.trim()}
                        title="生成图片（Ctrl+Enter）"
                        onClick={(e) => {
                          e.stopPropagation();
                          runNode(node.id);
                        }}
                      >
                        <AcIcon name="sparkles" size={14} /> {node.images.length ? "重新生成" : "生成"}
                      </button>
                    )}
                  </div>
                  {node.status === "running" && (
                    <div className="ac-node__status" data-testid="ac-node-progress">
                      <span className="ac-spinner ac-spinner--sm" /> 正在生成 {node.count} 张
                      {refCount ? `（参考图生图 ×${refCount}）` : ""}… 已用时 {elapsed}s
                    </div>
                  )}
                  {node.status === "queued" && (
                    <div className="ac-node__status" data-testid="ac-node-queued">
                      <span className="ac-spinner ac-spinner--sm" /> 排队中{queuePos ? `（第 ${queuePos} 位）` : ""}
                      ，空闲后自动开始…
                    </div>
                  )}
                  {node.status === "error" && node.error && (
                    <div className="ac-node__error" data-testid="ac-node-error">
                      <div className="ac-node__error-text">{node.error}</div>
                      <div className="ac-node__error-acts">
                        <button
                          type="button"
                          className="ac-btn ac-btn--small"
                          data-testid="ac-node-retry"
                          onClick={(e) => {
                            e.stopPropagation();
                            runNode(node.id);
                          }}
                        >
                          重试
                        </button>
                        <button
                          type="button"
                          className="ac-btn ac-btn--small"
                          onClick={(e) => {
                            e.stopPropagation();
                            openAiModal("settings");
                          }}
                        >
                          AI 设置
                        </button>
                      </div>
                    </div>
                  )}
                  {node.images.length > 0 && (
                    <div
                      className={`ac-node__imgs${node.images.length === 1 ? " ac-node__imgs--single" : ""}`}
                      data-testid="ac-node-images"
                    >
                      {node.images.map((img, i) => {
                        const isActive = img.id === (activeImg?.id || "");
                        return (
                          <div
                            key={img.id}
                            className={`ac-img${isActive ? " is-active" : ""}`}
                            data-testid="ac-node-img"
                            data-image-id={img.id}
                            data-active={isActive ? "true" : "false"}
                            style={
                              node.images.length === 1
                                ? { aspectRatio: `${img.width || 1024} / ${img.height || 1024}` }
                                : undefined
                            }
                          >
                            {img.dataUrl ? (
                              <img
                                src={img.dataUrl}
                                alt={(img.prompt || node.prompt || "AI 生成图片").slice(0, 80)}
                                draggable={false}
                                data-testid="ac-img-el"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLightbox({ nodeId: node.id, imageId: img.id });
                                }}
                              />
                            ) : (
                              <div className="ac-img__missing">原图数据缺失</div>
                            )}
                            {isActive && node.images.length > 1 && <span className="ac-img__badge">当前输出</span>}
                            <div className="ac-img__actions" onPointerDown={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                title="预览大图"
                                data-testid="ac-img-zoom"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLightbox({ nodeId: node.id, imageId: img.id });
                                }}
                              >
                                <AcIcon name="eye" size={14} />
                              </button>
                              <button
                                type="button"
                                title="下载原图"
                                data-testid="ac-img-download"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  downloadImage(img, node, i);
                                }}
                              >
                                <AcIcon name="download" size={14} />
                              </button>
                              <button
                                type="button"
                                title="发送到白板"
                                data-testid="ac-img-to-board"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void sendToWhiteboard(img, node);
                                }}
                              >
                                <AcIcon name="send" size={14} />
                              </button>
                              <button
                                type="button"
                                title="插入到笔记"
                                data-testid="ac-img-to-note"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void sendToNotebook(img, node);
                                }}
                              >
                                <AcIcon name="note" size={14} />
                              </button>
                              {!isActive && (
                                <button
                                  type="button"
                                  title="设为当前输出（供下游节点作参考图）"
                                  data-testid="ac-img-set-active"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveImage(node.id, img.id);
                                  }}
                                >
                                  <AcIcon name="check" size={14} />
                                </button>
                              )}
                              <button
                                type="button"
                                className="is-danger"
                                title="删除这张图"
                                data-testid="ac-img-delete"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteImage(node.id, img.id);
                                }}
                              >
                                <AcIcon name="trash" size={14} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {node.images.length > 0 && (
                    <div className="ac-node__meta" data-testid="ac-node-meta">
                      {(activeImg?.model || node.model) + " · " + node.images.length + " 张"}
                      {activeImg ? ` · 当前 ${activeImg.width}×${activeImg.height}` : ""}
                      {` · ${formatClock(activeImg?.createdAt || node.updatedAt)}`}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* 空态 */}
        {data.nodes.length === 0 && (
          <div className="ac-empty ac-ui" data-testid="ac-empty">
            <div className="ac-empty__icon">
              <AcIcon name="sparkles" size={28} />
            </div>
            <h3 className="ac-empty__title">开始你的 AI 创作</h3>
            <p className="ac-empty__desc">
              在无限画布上新建生图节点，输入画面描述即可用当前生图模型出图；把节点连起来，还能把上一张图作为参考图继续改图。
            </p>
            <div className="ac-empty__acts">
              <button
                type="button"
                className="ac-btn ac-btn--primary ac-btn--lg"
                data-testid="ac-empty-new"
                onClick={() => createNode({})}
              >
                <AcIcon name="plus" size={16} /> 新建生图节点
              </button>
              <button
                type="button"
                className="ac-btn ac-btn--lg"
                data-testid="ac-empty-library"
                onClick={() => setLibOpen(true)}
              >
                <AcIcon name="library" size={15} /> 从提示词库选一个
              </button>
            </div>
            <div className="ac-empty__examples">
              <div className="ac-empty__examples-title">或直接试试示例（一键创建节点并生成）</div>
              <div className="ac-empty__chips">
                {EMPTY_EXAMPLES.map((ex, i) => (
                  <button
                    key={ex.title}
                    type="button"
                    className="ac-example"
                    data-testid={`ac-example-${i}`}
                    onClick={() => {
                      createNode({ prompt: ex.prompt, size: ex.size, autoGenerate: true });
                      WB.showToast("已创建节点并开始生成…", "success");
                    }}
                  >
                    <span className="ac-example__title">{ex.title}</span>
                    <span className="ac-example__prompt">{ex.prompt}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="ac-empty__hint" data-testid="ac-empty-hint">
              当前生图模型：<b>{imageModelLabel}</b> · 在顶栏「设置 → AI 设置…」里可配置生图模型与 Key
            </div>
          </div>
        )}

        {/* 状态 HUD */}
        <div
          className="ac-hud ac-ui"
          data-testid="ac-stats"
          data-nodes={counts.nodes}
          data-images={counts.images}
          data-edges={counts.edges}
        >
          <span className="ac-hud__title">
            <AcIcon name="sparkles" size={14} /> AI 画板
          </span>
          <span className="ac-hud__sep" />
          <span>
            {counts.nodes} 个节点 · {counts.images} 张图片 · {counts.edges} 条连线
          </span>
          {busyCount > 0 && (
            <span className="ac-hud__busy" data-testid="ac-stats-busy">
              <span className="ac-spinner ac-spinner--sm" /> 生成中 {runningCount}，排队 {queuedCount}
            </span>
          )}
        </div>
        {data.nodes.length > 0 && (
          <div className="ac-tip ac-ui">滚轮缩放 · 拖拽空白平移 · 节点右侧圆点拖到另一节点左侧圆点 = 参考图连线</div>
        )}

        {/* 提示词库 */}
        {libOpen && (
          <aside className="ac-lib ac-ui" data-testid="ac-lib" aria-label="提示词库">
            <div className="ac-lib__head">
              <div className="ac-lib__title">
                <AcIcon name="library" size={15} /> 提示词库
              </div>
              <button
                type="button"
                className="ac-node__btn"
                data-testid="ac-lib-close"
                title="关闭"
                onClick={() => setLibOpen(false)}
              >
                <AcIcon name="close" size={15} />
              </button>
            </div>
            <div className="ac-lib__search">
              <AcIcon name="search" size={14} />
              <input
                data-testid="ac-lib-search"
                value={libQuery}
                placeholder="搜索标题、提示词或分类…"
                spellCheck={false}
                onChange={(e) => setLibQuery(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </div>
            <div className="ac-lib__cats" data-testid="ac-lib-cats">
              {PROMPT_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`ac-chip${libCategory === cat ? " is-active" : ""}`}
                  data-testid="ac-lib-cat"
                  data-cat={cat}
                  onClick={() => setLibCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
            <div className="ac-lib__list" data-testid="ac-lib-list">
              {libItems.length === 0 && (
                <div className="ac-lib__empty">
                  {libCategory === "我的收藏" ? "还没有收藏或自定义提示词，点下方输入框添加一条吧" : "没有匹配的提示词"}
                </div>
              )}
              {libItems.map((tpl) => {
                const isCustom = customPrompts.some((c) => c.id === tpl.id);
                const fav = favIds.includes(tpl.id);
                return (
                  <div key={tpl.id} className="ac-lib__item" data-testid="ac-lib-item" data-prompt-id={tpl.id}>
                    <div
                      className="ac-lib__item-main"
                      role="button"
                      tabIndex={0}
                      title="点击填入当前选中节点；没有选中节点时会新建节点"
                      onClick={() => applyPrompt(tpl, false)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          applyPrompt(tpl, false);
                        }
                      }}
                    >
                      <div className="ac-lib__item-title">
                        <span className="ac-lib__item-cat">{tpl.category}</span>
                        {tpl.title}
                      </div>
                      <div className="ac-lib__item-prompt">{tpl.prompt}</div>
                    </div>
                    <div className="ac-lib__item-acts">
                      <button
                        type="button"
                        className="ac-lib__icon"
                        data-testid="ac-lib-generate"
                        title="新建节点并立即生成"
                        onClick={() => applyPrompt(tpl, true)}
                      >
                        <AcIcon name="play" size={13} />
                      </button>
                      {isCustom ? (
                        <button
                          type="button"
                          className="ac-lib__icon"
                          data-testid="ac-lib-remove"
                          title="删除自定义提示词"
                          onClick={() => setCustomPrompts(removeCustomPrompt(tpl.id))}
                        >
                          <AcIcon name="trash" size={13} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={`ac-lib__icon${fav ? " is-fav" : ""}`}
                          data-testid="ac-lib-fav"
                          title={fav ? "取消收藏" : "收藏"}
                          onClick={() => toggleFav(tpl.id)}
                        >
                          <AcIcon name={fav ? "star-fill" : "star"} size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="ac-lib__foot">
              <button
                type="button"
                className="ac-btn ac-btn--small"
                data-testid="ac-lib-save-selected"
                disabled={!selectedNode?.prompt?.trim()}
                title="把当前选中节点的提示词收藏进「我的收藏」"
                onClick={() => {
                  const p = selectedNodeRef.current?.prompt?.trim();
                  if (!p) {
                    return;
                  }
                  setCustomPrompts(addCustomPrompt(p.replace(/\s+/g, " ").slice(0, 16), p));
                  setLibCategory("我的收藏");
                  WB.showToast("已收藏到「我的收藏」", "success");
                }}
              >
                <AcIcon name="star" size={13} /> 收藏选中节点提示词
              </button>
              <div className="ac-lib__add">
                <input
                  data-testid="ac-lib-add-title"
                  value={newPromptTitle}
                  placeholder="标题（可选）"
                  onChange={(e) => setNewPromptTitle(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                />
                <textarea
                  data-testid="ac-lib-add-text"
                  value={newPromptText}
                  rows={2}
                  placeholder="输入你的常用提示词…"
                  onChange={(e) => setNewPromptText(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                />
                <button
                  type="button"
                  className="ac-btn ac-btn--small ac-btn--primary"
                  data-testid="ac-lib-add-btn"
                  disabled={!newPromptText.trim()}
                  onClick={() => {
                    setCustomPrompts(addCustomPrompt(newPromptTitle, newPromptText));
                    setNewPromptTitle("");
                    setNewPromptText("");
                    WB.showToast("已添加到「我的收藏」", "success");
                  }}
                >
                  ＋ 添加到我的收藏
                </button>
              </div>
            </div>
          </aside>
        )}

        {/* 画布助手 */}
        {assistantOpen && (
          <aside className="ac-assistant ac-ui" data-testid="ac-assistant-panel" aria-label="画布助手">
            <div className="ac-assistant__head">
              <div>
                <div className="ac-assistant__title">
                  <AcIcon name="sparkles" size={15} /> 画布助手
                </div>
                <div className="ac-assistant__sub">
                  {selectedNode ? `上下文：节点 #${selectedIdx + 1}（及其上游）` : "未选中节点 · 会结合整张画布回答"}
                </div>
              </div>
              <button
                type="button"
                className="ac-node__btn"
                data-testid="ac-assistant-close"
                title="关闭"
                onClick={() => setAssistantOpen(false)}
              >
                <AcIcon name="close" size={15} />
              </button>
            </div>
            <div className="ac-assistant__msgs" data-testid="ac-assistant-msgs" ref={assistantScrollRef}>
              {assistantMsgs.length === 0 && (
                <div className="ac-assistant__hello">
                  <p>直接告诉我想画什么，我会创建生图节点并开始生成；也可以让我扩写提示词、给画面建议，或把选中节点改成另一种风格。</p>
                  <div className="ac-assistant__suggest">
                    {["画一只在窗台晒太阳的橘猫，水彩风格", "为新品咖啡设计一张复古海报", "把选中节点改成赛博朋克风格"].map((s, i) => (
                      <button
                        key={s}
                        type="button"
                        data-testid={`ac-assistant-suggest-${i}`}
                        onClick={() => setAssistantInput(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {assistantMsgs.map((m, i) => (
                <div key={m.id} className={`ac-msg ac-msg--${m.role}`} data-testid="ac-assistant-msg" data-role={m.role}>
                  {m.role === "error" && <span className="ac-msg__tag">出错</span>}
                  <div className="ac-msg__text">{m.text}</div>
                  {m.nodeId && (
                    <button
                      type="button"
                      className="ac-msg__act"
                      data-testid="ac-assistant-view-node"
                      onClick={() => centerOnNode(m.nodeId as string)}
                    >
                      定位节点 →
                    </button>
                  )}
                  {m.role === "assistant" && !m.nodeId && i === assistantMsgs.length - 1 && !assistantBusy && (
                    <button
                      type="button"
                      className="ac-msg__act"
                      data-testid="ac-assistant-make-node"
                      onClick={() => {
                        const prompt = m.text.replace(/[#*`>]/g, "").trim().slice(0, 800);
                        const created = createNodeFromAssistant({ prompt }, prompt);
                        if (created) {
                          WB.showToast(`已创建节点 #${created.index + 1} 并开始生成`, "success");
                        }
                      }}
                    >
                      用这段描述新建生图节点 →
                    </button>
                  )}
                </div>
              ))}
              {assistantBusy && (
                <div className="ac-msg ac-msg--assistant ac-msg--typing" data-testid="ac-assistant-busy">
                  <span className="ac-spinner ac-spinner--sm" /> 思考中…
                </div>
              )}
            </div>
            <div className="ac-assistant__input">
              <textarea
                data-testid="ac-assistant-input"
                value={assistantInput}
                rows={2}
                placeholder="描述你想生成的画面，例如：画一只在窗台晒太阳的橘猫…（Enter 发送，Shift+Enter 换行）"
                onChange={(e) => setAssistantInput(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendAssistant();
                  }
                }}
              />
              <button
                type="button"
                className="ac-btn ac-btn--primary"
                data-testid="ac-assistant-send"
                disabled={assistantBusy || !assistantInput.trim()}
                onClick={() => void sendAssistant()}
              >
                {assistantBusy ? "…" : "发送"}
              </button>
            </div>
          </aside>
        )}

        {/* 小地图 */}
        {mini && (
          <div className="ac-minimap ac-ui" data-testid="ac-minimap" title="小地图：点击或拖动可快速跳转视野">
            <svg
              viewBox={`0 0 ${mini.mw} ${mini.mh}`}
              width={mini.mw}
              height={mini.mh}
              onPointerDown={(e) => {
                e.stopPropagation();
                miniDragRef.current = true;
                try {
                  (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
                jumpMini(e);
              }}
              onPointerMove={(e) => {
                if (miniDragRef.current) {
                  e.stopPropagation();
                  jumpMini(e);
                }
              }}
              onPointerUp={(e) => {
                miniDragRef.current = false;
                try {
                  (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }}
              onPointerCancel={() => {
                miniDragRef.current = false;
              }}
            >
              {mini.nodes.map((n) => (
                <rect
                  key={n.id}
                  x={n.x}
                  y={n.y}
                  width={n.w}
                  height={n.h}
                  rx={3}
                  className={`ac-minimap__node${n.active ? " is-active" : ""}`}
                />
              ))}
              <rect
                className="ac-minimap__view"
                x={mini.viewRect.x}
                y={mini.viewRect.y}
                width={Math.max(4, mini.viewRect.w)}
                height={Math.max(4, mini.viewRect.h)}
                rx={2}
              />
            </svg>
          </div>
        )}

        {/* 底部工具栏 */}
        <div className="ac-dock ac-ui" role="toolbar" aria-label="AI 画板工具" data-testid="ac-dock">
          <button
            type="button"
            className="ac-dock__btn ac-dock__btn--primary"
            data-testid="ac-new-node"
            title="新建生图节点"
            onClick={() => createNode({})}
          >
            <AcIcon name="plus" size={16} />
            <span>新建节点</span>
          </button>
          <span className="ac-dock__sep" />
          <button
            type="button"
            className={`ac-dock__btn${libOpen ? " is-active" : ""}`}
            data-testid="ac-prompt-library"
            title="打开 / 收起提示词库"
            onClick={() => setLibOpen((v) => !v)}
          >
            <AcIcon name="library" size={16} />
            <span>提示词库</span>
          </button>
          <button
            type="button"
            className={`ac-dock__btn${assistantOpen ? " is-active" : ""}`}
            data-testid="ac-assistant"
            title="打开 / 收起画布助手"
            onClick={() => setAssistantOpen((v) => !v)}
          >
            <AcIcon name="sparkles" size={16} />
            <span>画布助手</span>
          </button>
          <span className="ac-dock__sep" />
          <button
            type="button"
            className="ac-dock__btn ac-dock__btn--icon"
            data-testid="ac-undo"
            title="撤销 (Ctrl+Z)"
            disabled={pastRef.current.length === 0}
            onClick={undo}
          >
            <AcIcon name="undo" size={16} />
          </button>
          <button
            type="button"
            className="ac-dock__btn ac-dock__btn--icon"
            data-testid="ac-redo"
            title="重做 (Ctrl+Shift+Z)"
            disabled={futureRef.current.length === 0}
            onClick={redo}
          >
            <AcIcon name="redo" size={16} />
          </button>
          <span className="ac-dock__sep" />
          <button
            type="button"
            className="ac-dock__btn ac-dock__btn--icon"
            data-testid="ac-zoom-out"
            title="缩小"
            onClick={() => zoomAt(1 / 1.2)}
          >
            <AcIcon name="minus" size={16} />
          </button>
          <button
            type="button"
            className="ac-dock__zoom"
            data-testid="ac-zoom-label"
            title="点击恢复到 100%"
            onClick={() => zoomAt(1 / viewRef.current.k)}
          >
            {Math.round(view.k * 100)}%
          </button>
          <button
            type="button"
            className="ac-dock__btn ac-dock__btn--icon"
            data-testid="ac-zoom-in"
            title="放大"
            onClick={() => zoomAt(1.2)}
          >
            <AcIcon name="plus" size={16} />
          </button>
          <button
            type="button"
            className="ac-dock__btn"
            data-testid="ac-fit"
            title="适应画布（显示全部节点）"
            onClick={() => fitView()}
          >
            <AcIcon name="fit" size={16} />
            <span>适应画布</span>
          </button>
          <span className="ac-dock__sep" />
          <button
            type="button"
            className="ac-dock__btn"
            data-testid="ac-export"
            title="导出作品 JSON（含图片 dataURL，可迁移 / 备份）"
            onClick={doExport}
          >
            <AcIcon name="download" size={16} />
            <span>导出</span>
          </button>
          <button
            type="button"
            className="ac-dock__btn"
            data-testid="ac-import"
            title="导入作品 JSON"
            onClick={() => importInputRef.current?.click()}
          >
            <AcIcon name="upload" size={16} />
            <span>导入</span>
          </button>
        </div>

        {/* 大图预览 */}
        {lightboxData && (
          <div
            className="ac-lightbox ac-ui"
            data-testid="ac-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label="图片预览"
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget) {
                setLightbox(null);
              }
            }}
          >
            <div className="ac-lightbox__card">
              <div className="ac-lightbox__imgwrap">
                {lightboxData.img.dataUrl && (
                  <img src={lightboxData.img.dataUrl} alt="AI 生成大图" data-testid="ac-lightbox-img" draggable={false} />
                )}
              </div>
              <div className="ac-lightbox__side">
                <div className="ac-lightbox__head">
                  <span className="ac-lightbox__title">
                    #{lightboxData.nodeIdx + 1} · {lightboxData.img.width}×{lightboxData.img.height}
                  </span>
                  <button
                    type="button"
                    className="ac-node__btn"
                    data-testid="ac-lightbox-close"
                    title="关闭 (Esc)"
                    onClick={() => setLightbox(null)}
                  >
                    <AcIcon name="close" size={16} />
                  </button>
                </div>
                <div className="ac-lightbox__label">提示词</div>
                <div className="ac-lightbox__prompt" data-testid="ac-lightbox-prompt">
                  {lightboxData.img.prompt || lightboxData.node.prompt || "（无）"}
                </div>
                {lightboxData.img.revisedPrompt && (
                  <>
                    <div className="ac-lightbox__label">模型改写后的提示词</div>
                    <div className="ac-lightbox__prompt ac-lightbox__prompt--dim" data-testid="ac-lightbox-revised">
                      {lightboxData.img.revisedPrompt}
                    </div>
                  </>
                )}
                <div className="ac-lightbox__meta">
                  {lightboxData.img.model || lightboxData.node.model} · {lightboxData.img.size || lightboxData.node.size} ·{" "}
                  {formatClock(lightboxData.img.createdAt)}
                </div>
                <div className="ac-lightbox__acts">
                  <button
                    type="button"
                    className="ac-btn ac-btn--primary"
                    data-testid="ac-lightbox-download"
                    onClick={() => downloadImage(lightboxData.img, lightboxData.node, lightboxData.imgIndex)}
                  >
                    <AcIcon name="download" size={14} /> 下载原图
                  </button>
                  <button
                    type="button"
                    className="ac-btn"
                    data-testid="ac-lightbox-to-board"
                    onClick={() => void sendToWhiteboard(lightboxData.img, lightboxData.node)}
                  >
                    <AcIcon name="send" size={14} /> 发送到白板
                  </button>
                  <button
                    type="button"
                    className="ac-btn"
                    data-testid="ac-lightbox-to-note"
                    onClick={() => void sendToNotebook(lightboxData.img, lightboxData.node)}
                  >
                    <AcIcon name="note" size={14} /> 插入到笔记
                  </button>
                  <button
                    type="button"
                    className="ac-btn"
                    data-testid="ac-lightbox-set-active"
                    onClick={() => {
                      setActiveImage(lightboxData.node.id, lightboxData.img.id);
                      WB.showToast("已设为当前输出", "success");
                    }}
                  >
                    <AcIcon name="check" size={14} /> 设为当前输出
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <input
        ref={refFileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-testid="ac-ref-file-input"
        onChange={(e) => void onRefFileChange(e)}
      />
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        data-testid="ac-import-input"
        onChange={(e) => void onImportFile(e)}
      />
    </div>
  );
};

/**
 * 根据白板当前模式，在画布区域上层渲染 AI 画板。
 * 与脑图 / 笔记本同构：数据挂在页面（page.aicanvas）上，随文件保存。
 */
export const AICanvasLayer = () => {
  const st = useWhiteboard();
  if (st.mode !== "ai-canvas") {
    return null;
  }
  const page = st.doc.pages.find((p) => p.id === st.doc.activePageId) || st.doc.pages[0];
  if (!page) {
    return null;
  }
  return (
    <AiCanvasMode
      // 仅按页面 id 作为 key：切页重挂载；首次保存后 doc.id 变化不会重置视图
      key={page.id}
      pageId={page.id}
      raw={page.aicanvas}
    />
  );
};
