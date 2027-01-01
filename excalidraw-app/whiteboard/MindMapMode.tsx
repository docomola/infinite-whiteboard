/**
 * 无限白板：思维脑图模式。
 *
 * 一个自包含的全画布脑图编辑器（覆盖在 Excalidraw 画布之上，进入该模式时画布被遮住），
 * 数据保存在当前页面的 page.mindmap 里，随云端保存 / 自动保存 / 本地草稿 / 备份一起走。
 *
 * 常见脑图能力：
 *  - 结构：思维导图（左右发散）/ 逻辑图（向右）/ 组织图（向下）
 *  - 键盘：Tab 子主题、Enter 同级、F2 / 空格编辑、Delete 删除、方向键导航、Ctrl+Z 撤销
 *  - 鼠标：双击编辑、拖拽节点调整层级（改挂到别的主题）、节点收起/展开（显示后代数量）、
 *          拖拽空白平移、Ctrl+滚轮缩放、滚轮平移
 *  - 分支配色、复制 / 剪切 / 粘贴 / 复制一份、自动布局、适应画布
 */

import { useEffect, useMemo, useRef, useState } from "react";

import * as Focus from "./focus";
import * as MM from "./mindmap";
import {
  buildXMindBlob,
  downloadBlob,
  mindmapToMarkdown,
  renderMindmapPng,
  safeFileName,
} from "./mindmap-export";
import * as WB from "./store";
import { useWhiteboard } from "./store";
import { TopbarExtra } from "./TopbarSlot";

import type {
  CSSProperties,
  ChangeEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import type {
  MindMapClipboardNode,
  MindMapData,
  MindMapStructure,
  PositionedNode,
} from "./mindmap";

import "./mindmap.scss";

// ---------------------------------------------------------------------------
// 图标
// ---------------------------------------------------------------------------

const ICON_PATHS: Record<string, ReactNode> = {
  undo: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h9.5a6.5 6.5 0 0 1 0 13H10" />
    </>
  ),
  redo: (
    <>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9h-9.5a6.5 6.5 0 0 0 0 13H14" />
    </>
  ),
  "add-child": (
    <>
      <rect x="2.5" y="9" width="7.5" height="6" rx="1.6" />
      <path d="M10 12h4.5" />
      <path d="M18.5 8.5v7M15 12h7" />
    </>
  ),
  "add-sibling": (
    <>
      <circle cx="5.5" cy="12" r="2.5" />
      <circle cx="18" cy="6.5" r="2.5" />
      <circle cx="18" cy="17.5" r="2.5" />
      <path d="M8 11 15.5 7M8 13l7.5 4" />
    </>
  ),
  edit: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>
  ),
  collapse: (
    <>
      <rect x="3" y="9.5" width="8" height="5" rx="1.4" />
      <path d="M11 12h5" />
      <path d="M19 8v8" />
    </>
  ),
  expand: (
    <>
      <rect x="3" y="9.5" width="8" height="5" rx="1.4" />
      <path d="M11 12h5" />
      <path d="M16.5 9.5v5M14 12h5" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5.5A2.5 2.5 0 0 1 7.5 3H17" />
    </>
  ),
  cut: (
    <>
      <circle cx="6" cy="6.5" r="2.6" />
      <circle cx="6" cy="17.5" r="2.6" />
      <path d="M8.2 8.4 19.5 19.5M8.2 15.6 19.5 4.5" />
    </>
  ),
  paste: (
    <>
      <path d="M9 4.5h6V7H9z" />
      <path d="M7 6H5.5A1.5 1.5 0 0 0 4 7.5v11A1.5 1.5 0 0 0 5.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15" />
      <rect x="13" y="9" width="7" height="8" rx="1.5" />
    </>
  ),
  duplicate: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
      <path d="M14 11.5v5M11.5 14h5" />
    </>
  ),
  trash: (
    <>
      <path d="M3.5 6.5h17M9 6.5V4h6v2.5M18.5 6.5 17.5 20h-11L5.5 6.5" />
      <path d="M10 10.5v6M14 10.5v6" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  fit: (
    <>
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
      <rect x="9" y="9" width="6" height="6" rx="1" />
    </>
  ),
  mindmap: (
    <>
      <rect x="9" y="9.5" width="6" height="5" rx="1.4" />
      <path d="M9 12H5.5M14.5 12h3.5" />
      <rect x="2" y="9.5" width="3.5" height="5" rx="1" />
      <rect x="18.5" y="9.5" width="3.5" height="5" rx="1" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.5v11" />
      <path d="m7.5 10 4.5 4.5 4.5-4.5" />
      <path d="M4.5 17.5v2A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
};

const Icon = ({ name, size = 16 }: { name: string; size?: number }) => (
  <svg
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
    {ICON_PATHS[name] ?? null}
  </svg>
);

const StructureIcon = ({ id }: { id: MindMapStructure }) => {
  if (id === "logic") {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="1" y="5.8" width="4.4" height="4.4" rx="1.2" fill="currentColor" />
        <path d="M5.4 8h3M8.4 8V4.2M8.4 8v3.8M8.4 4.2H12M8.4 11.8H12" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <rect x="12" y="2.8" width="3" height="2.8" rx="0.9" fill="currentColor" />
        <rect x="12" y="10.4" width="3" height="2.8" rx="0.9" fill="currentColor" />
      </svg>
    );
  }
  if (id === "org") {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="5.8" y="1.2" width="4.4" height="3.6" rx="1.1" fill="currentColor" />
        <path d="M8 4.8v2M3.6 10.8V8.4h8.8v2.4M3.6 8.4V6.8M12.4 8.4V6.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <rect x="1.6" y="10.8" width="4" height="3.2" rx="1" fill="currentColor" />
        <rect x="10.4" y="10.8" width="4" height="3.2" rx="1" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.8" y="5.8" width="4.4" height="4.4" rx="1.2" fill="currentColor" />
      <path d="M5.8 8H3.2M10.2 8h2.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <rect x="0.8" y="6" width="2.4" height="4" rx="0.9" fill="currentColor" />
      <rect x="12.8" y="6" width="2.4" height="4" rx="0.9" fill="currentColor" />
    </svg>
  );
};

// ---------------------------------------------------------------------------
// 小按钮
// ---------------------------------------------------------------------------

const DockBtn = ({
  testid,
  title,
  icon,
  disabled,
  danger,
  active,
  onClick,
}: {
  testid: string;
  title: string;
  icon: string;
  disabled?: boolean;
  danger?: boolean;
  active?: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    className={`wbm-btn${danger ? " wbm-btn--danger" : ""}${
      active ? " is-active" : ""
    }`}
    data-testid={testid}
    title={title}
    aria-label={title}
    disabled={disabled}
    onClick={onClick}
  >
    <Icon name={icon} />
  </button>
);

// ---------------------------------------------------------------------------
// 主组件
// ---------------------------------------------------------------------------

interface DragState {
  id: string;
  x: number;
  y: number;
  targetId: string | null;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

const CSS_PAD = 130;
const CSS_PAD_TOP = 104;
const CSS_PAD_BOTTOM = 128;

const MindMapMode = ({
  pageId,
  raw,
}: {
  pageId: string;
  raw?: MindMapData | null;
}) => {
  const [fallback] = useState<MindMapData>(() => MM.createDefaultMindMap());
  const data = useMemo<MindMapData>(
    () => MM.normalizeMindMap(raw) ?? fallback,
    [raw, fallback],
  );
  const [fontVersion, setFontVersion] = useState(0);
  const layout = useMemo(
    () => MM.layoutMindMap(data),
    // fontVersion：鸿蒙黑体分片加载完成后触发重新测量与布局
    [data, fontVersion],
  );

  useEffect(() => {
    const fontSet = typeof document !== "undefined" ? document.fonts : null;
    const text = Object.values(data.nodes)
      .map((n) => n.text || "")
      .join("");
    if (!fontSet || !text) {
      return;
    }
    let cancelled = false;
    const refresh = () => {
      if (cancelled) {
        return;
      }
      MM.resetMindmapMeasureCache();
      setFontVersion((v) => v + 1);
    };
    const onLoadingDone = () => refresh();
    fontSet.addEventListener?.("loadingdone", onLoadingDone);
    fontSet
      .load('20px "鸿蒙黑体"', text)
      .then(refresh)
      .catch(() => {});
    return () => {
      cancelled = true;
      fontSet.removeEventListener?.("loadingdone", onLoadingDone);
    };
  }, [data]);

  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const [selectedId, setSelectedId] = useState<string>(data.rootId);
  const selected = data.nodes[selectedId] ? selectedId : data.rootId;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const [editingId, setEditingIdState] = useState<string | null>(null);
  const editingIdRef = useRef<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const editValueRef = useRef("");

  const [past, setPast] = useState<MindMapData[]>([]);
  const [future, setFuture] = useState<MindMapData[]>([]);

  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const didFitRef = useRef(false);
  const fitNextRef = useRef(false);
  const pendingRevealRef = useRef(false);

  const [panning, setPanning] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const clipboardRef = useRef<MindMapClipboardNode | null>(null);
  const [clipReady, setClipReady] = useState(false);

  // 节点搜索 / 导出菜单
  const [findQuery, setFindQuery] = useState("");
  const findInputRef = useRef<HTMLInputElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState<string>("");
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const focusPendingRef = useRef<string | null>(null);

  // ---------------- 焦点 / 选择 / 编辑 ----------------

  const focusRoot = () => {
    const el = rootRef.current;
    if (el && document.activeElement !== el) {
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
    }
  };

  const focusRootSoon = () => {
    window.setTimeout(() => {
      if (editingIdRef.current) {
        // 已经进入下一个节点的编辑状态，别抢焦点
        return;
      }
      focusRoot();
    }, 0);
  };

  const selectNode = (id: string) => {
    if (!dataRef.current.nodes[id]) {
      return;
    }
    selectedRef.current = id;
    setSelectedId(id);
  };

  const setEditing = (id: string | null) => {
    editingIdRef.current = id;
    setEditingIdState(id);
  };

  const exitEditing = () => {
    if (editingIdRef.current) {
      editingIdRef.current = null;
      setEditingIdState(null);
    }
  };

  const startEditing = (id: string) => {
    const n = dataRef.current.nodes[id];
    if (!n) {
      return;
    }
    selectNode(id);
    editValueRef.current = n.text;
    setEditValue(n.text);
    setEditing(id);
  };

  const commitEditing = () => {
    const id = editingIdRef.current;
    if (!id) {
      return;
    }
    const value = editValueRef.current;
    setEditing(null);
    const cur = dataRef.current;
    if (cur.nodes[id] && value !== cur.nodes[id].text) {
      commit((d) => MM.setNodeText(d, id, value));
    }
    focusRootSoon();
  };

  const cancelEditing = () => {
    if (!editingIdRef.current) {
      return;
    }
    setEditing(null);
    focusRootSoon();
  };

  // ---------------- 提交 / 历史 ----------------

  const commit = (
    updater: (d: MindMapData) => MindMapData | null,
    nextSelected?: string | null,
  ): boolean => {
    const cur = dataRef.current;
    const next = updater(cur);
    if (!next || next === cur) {
      return false;
    }
    setPast((p) => [...p.slice(-79), cur]);
    setFuture([]);
    dataRef.current = next;
    WB.setPageMindmap(pageId, next);
    if (nextSelected) {
      selectedRef.current = nextSelected;
      setSelectedId(nextSelected);
    }
    pendingRevealRef.current = true;
    return true;
  };

  const undo = () => {
    if (!past.length) {
      return;
    }
    const prev = past[past.length - 1];
    const cur = dataRef.current;
    exitEditing();
    setPast(past.slice(0, -1));
    setFuture([cur, ...future]);
    dataRef.current = prev;
    WB.setPageMindmap(pageId, prev);
    if (!prev.nodes[selectedRef.current]) {
      selectNode(prev.rootId);
    }
    focusRootSoon();
  };

  const redo = () => {
    if (!future.length) {
      return;
    }
    const next = future[0];
    const cur = dataRef.current;
    exitEditing();
    setFuture(future.slice(1));
    setPast([...past, cur]);
    dataRef.current = next;
    WB.setPageMindmap(pageId, next);
    if (!next.nodes[selectedRef.current]) {
      selectNode(next.rootId);
    }
    focusRootSoon();
  };

  // ---------------- 树操作 ----------------

  const beginEditNew = (id: string) => {
    editValueRef.current = MM.DEFAULT_NODE_TEXT;
    setEditValue(MM.DEFAULT_NODE_TEXT);
    setEditing(id);
  };

  const addChildOf = (parentId: string) => {
    const cur = dataRef.current;
    if (!cur.nodes[parentId]) {
      return;
    }
    const res = MM.addChild(cur, parentId);
    if (!res) {
      return;
    }
    commit(() => res.data, res.id);
    beginEditNew(res.id);
  };

  const addSiblingOf = (nodeId: string) => {
    const cur = dataRef.current;
    const node = cur.nodes[nodeId];
    if (!node) {
      return;
    }
    const parentId = MM.getParentId(cur, nodeId);
    if (!parentId) {
      addChildOf(nodeId);
      return;
    }
    const res = MM.addSibling(cur, nodeId);
    if (!res) {
      return;
    }
    commit(() => res.data, res.id);
    beginEditNew(res.id);
  };

  const deleteSelected = () => {
    const cur = dataRef.current;
    const id = selectedRef.current;
    if (!id || id === cur.rootId) {
      return;
    }
    const parentId = MM.getParentId(cur, id);
    const next = MM.deleteNode(cur, id);
    if (!next) {
      return;
    }
    exitEditing();
    commit(() => next, parentId || cur.rootId);
    focusRootSoon();
  };

  const toggleCollapseOf = (id: string) => {
    const cur = dataRef.current;
    const next = MM.toggleCollapsed(cur, id);
    if (next === cur) {
      return;
    }
    const sel = selectedRef.current;
    const collapsed = !!next.nodes[id]?.collapsed;
    const nextSel =
      collapsed && sel !== id && MM.isDescendant(next, id, sel) ? id : sel;
    commit(() => next, nextSel);
    focusRootSoon();
  };

  const changeStructure = (structure: MindMapStructure) => {
    const cur = dataRef.current;
    if (cur.structure === structure) {
      return;
    }
    fitNextRef.current = true;
    commit((d) => MM.setStructure(d, structure));
    focusRootSoon();
  };

  const applyColor = (index: number | null) => {
    const cur = dataRef.current;
    const id = selectedRef.current;
    if (!id || id === cur.rootId) {
      return;
    }
    commit((d) => MM.setBranchColor(d, id, index));
    focusRootSoon();
  };

  const copySelected = () => {
    const clip = MM.cloneSubtreeForClipboard(dataRef.current, selectedRef.current);
    if (!clip) {
      return;
    }
    clipboardRef.current = clip;
    setClipReady(true);
  };

  const cutSelected = () => {
    const cur = dataRef.current;
    const id = selectedRef.current;
    if (!id || id === cur.rootId) {
      return;
    }
    const clip = MM.cloneSubtreeForClipboard(cur, id);
    if (!clip) {
      return;
    }
    clipboardRef.current = clip;
    setClipReady(true);
    deleteSelected();
  };

  const pasteSelected = () => {
    const clip = clipboardRef.current;
    if (!clip) {
      return;
    }
    const cur = dataRef.current;
    const res = MM.pasteSubtree(cur, selectedRef.current, clip);
    if (!res) {
      return;
    }
    commit(() => res.data, res.id);
    focusRootSoon();
  };

  const duplicateSelected = () => {
    const cur = dataRef.current;
    const res = MM.duplicateNode(cur, selectedRef.current);
    if (!res) {
      return;
    }
    commit(() => res.data, res.id);
    focusRootSoon();
  };

  // ---------------- 视图：缩放 / 平移 / 适应 ----------------

  const fitView = () => {
    const s = sizeRef.current;
    const b = layoutRef.current.bounds;
    if (!s.w || !s.h || b.width <= 0 || b.height <= 0) {
      return;
    }
    const availW = Math.max(240, s.w - CSS_PAD * 2);
    const availH = Math.max(180, s.h - CSS_PAD_TOP - CSS_PAD_BOTTOM);
    const k = clamp(Math.min(availW / b.width, availH / b.height), 0.35, 1.05);
    const cx = b.minX + b.width / 2;
    const cy = b.minY + b.height / 2;
    const next = {
      k,
      x: -cx * k,
      y: (CSS_PAD_TOP - CSS_PAD_BOTTOM) / 2 - cy * k,
    };
    viewRef.current = next;
    setView(next);
  };

  const zoomAt = (factor: number, cx = 0, cy = 0) => {
    const v = viewRef.current;
    const k = clamp(v.k * factor, 0.3, 2.4);
    if (k === v.k) {
      return;
    }
    const next = {
      k,
      x: cx - ((cx - v.x) * k) / v.k,
      y: cy - ((cy - v.y) * k) / v.k,
    };
    viewRef.current = next;
    setView(next);
  };

  const revealNode = (n: PositionedNode) => {
    const s = sizeRef.current;
    const v = viewRef.current;
    if (!s.w || !s.h) {
      return;
    }
    const cx = v.x + (n.x + n.width / 2) * v.k;
    const cy = v.y + (n.y + n.height / 2) * v.k;
    const mx = Math.max(80, s.w / 2 - 110);
    const my = Math.max(70, s.h / 2 - 110);
    let nx = v.x;
    let ny = v.y;
    if (cx > mx) {
      nx -= cx - mx;
    }
    if (cx < -mx) {
      nx += -mx - cx;
    }
    if (cy > my) {
      ny -= cy - my;
    }
    if (cy < -my) {
      ny += -my - cy;
    }
    if (nx !== v.x || ny !== v.y) {
      const next = { ...v, x: nx, y: ny };
      viewRef.current = next;
      setView(next);
    }
  };

  const centerNode = (n: PositionedNode) => {
    const s = sizeRef.current;
    const v = viewRef.current;
    if (!s.w || !s.h) {
      return;
    }
    const next = {
      ...v,
      x: -((n.x + n.width / 2) * v.k),
      y: -((n.y + n.height / 2) * v.k),
    };
    viewRef.current = next;
    setView(next);
  };

  const revealSelected = () => {
    const n = layoutRef.current.byId[selectedRef.current];
    if (n) {
      revealNode(n);
    }
  };

  /** 展开目标节点的所有折叠祖先（不进入撤销栈，纯视图定位） */
  const expandAncestorsOf = (id: string) => {
    const cur = dataRef.current;
    let next = cur;
    let parentId = MM.getParentId(next, id);
    const guard = new Set<string>();
    while (parentId && !guard.has(parentId)) {
      guard.add(parentId);
      if (next.nodes[parentId]?.collapsed) {
        next = MM.toggleCollapsed(next, parentId);
      }
      parentId = MM.getParentId(next, parentId);
    }
    if (next !== cur) {
      dataRef.current = next;
      WB.setPageMindmap(pageId, next);
    }
  };

  /** 搜索 / 命令面板定位节点：展开祖先 + 选中 + 居中 */
  const jumpToNode = (id: string) => {
    if (!dataRef.current.nodes[id]) {
      return;
    }
    expandAncestorsOf(id);
    selectNode(id);
    focusPendingRef.current = id;
    const n = layoutRef.current.byId[id];
    if (n && sizeRef.current.w > 0 && sizeRef.current.h > 0) {
      // 布局可能在下一帧才包含新展开的节点，统一延后一帧再居中
      window.requestAnimationFrame(() => {
        const latest = layoutRef.current.byId[id];
        if (latest) {
          centerNode(latest);
        } else {
          centerNode(n);
        }
      });
    }
  };

  // ---------------- 导出（Markdown / XMind / PNG） ----------------

  const runExport = async (format: "md" | "xmind" | "png") => {
    setExportOpen(false);
    const cur = dataRef.current;
    const docName = WB.getWhiteboardState().doc.name || "未命名脑图";
    const rootText = cur.nodes[cur.rootId]?.text || "脑图";
    const base = safeFileName(`${docName}-${rootText}`.slice(0, 40));
    setExportBusy(format);
    try {
      if (format === "md") {
        const md = mindmapToMarkdown(cur);
        downloadBlob(
          new Blob([md], { type: "text/markdown;charset=utf-8" }),
          `${base}.md`,
        );
      } else if (format === "xmind") {
        downloadBlob(buildXMindBlob(cur), `${base}.xmind`);
      } else {
        const freshLayout = MM.layoutMindMap(cur);
        const blob = await renderMindmapPng(cur, freshLayout);
        downloadBlob(blob, `${base}.png`);
      }
      WB.showToast("已导出：" + base, "success");
    } catch (error) {
      WB.showToast(
        "导出失败：" + (error instanceof Error ? error.message : String(error)),
        "error",
      );
    } finally {
      setExportBusy("");
    }
  };

  // ---------------- 键盘导航 ----------------

  const moveSelection = (delta: number) => {
    const order = MM.getVisibleNodeIds(dataRef.current);
    let idx = order.indexOf(selectedRef.current);
    if (idx < 0) {
      idx = 0;
    }
    const next = order[Math.min(order.length - 1, Math.max(0, idx + delta))];
    if (!next) {
      return;
    }
    selectNode(next);
    const n = layoutRef.current.byId[next];
    if (n) {
      revealNode(n);
    }
  };

  const moveSelectionParent = () => {
    const cur = dataRef.current;
    const parentId = MM.getParentId(cur, selectedRef.current);
    if (!parentId) {
      return;
    }
    selectNode(parentId);
    const n = layoutRef.current.byId[parentId];
    if (n) {
      revealNode(n);
    }
  };

  const moveSelectionChild = () => {
    const cur = dataRef.current;
    const id = selectedRef.current;
    const node = cur.nodes[id];
    if (!node) {
      return;
    }
    const first = node.children.find((c) => cur.nodes[c]);
    if (!first) {
      return;
    }
    if (node.collapsed) {
      const next = MM.toggleCollapsed(cur, id);
      commit(() => next, first);
    } else {
      selectNode(first);
      const n = layoutRef.current.byId[first];
      if (n) {
        revealNode(n);
      }
    }
  };

  // ---------------- 命中测试 / 拖拽改层级 ----------------

  const clientToWorld = (clientX: number, clientY: number) => {
    const vp = viewportRef.current;
    const v = viewRef.current;
    if (!vp) {
      return { x: 0, y: 0 };
    }
    const rect = vp.getBoundingClientRect();
    const cx = clientX - rect.left - rect.width / 2;
    const cy = clientY - rect.top - rect.height / 2;
    return { x: (cx - v.x) / v.k, y: (cy - v.y) / v.k };
  };

  const hitTestNode = (
    clientX: number,
    clientY: number,
    excludeId: string | null,
  ): string | null => {
    const { x, y } = clientToWorld(clientX, clientY);
    const lay = layoutRef.current;
    const cur = dataRef.current;
    const pad = 6 / viewRef.current.k;
    for (let i = lay.nodes.length - 1; i >= 0; i--) {
      const n = lay.nodes[i];
      if (
        excludeId &&
        (n.id === excludeId || MM.isDescendant(cur, excludeId, n.id))
      ) {
        continue;
      }
      if (
        x >= n.x - pad &&
        x <= n.x + n.width + pad &&
        y >= n.y - pad &&
        y <= n.y + n.height + pad
      ) {
        return n.id;
      }
    }
    return null;
  };

  const onNodePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    id: string,
  ) => {
    if (e.button !== 0) {
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest("textarea")) {
      return;
    }
    if (target.closest('[data-testid="wbm-collapse"]')) {
      return;
    }
    e.stopPropagation();
    focusRoot();
    selectNode(id);
    const start = { x: e.clientX, y: e.clientY };
    let started = false;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!started && Math.hypot(dx, dy) < 6) {
        return;
      }
      started = true;
      const targetId = hitTestNode(ev.clientX, ev.clientY, id);
      const next: DragState = { id, x: ev.clientX, y: ev.clientY, targetId };
      dragRef.current = next;
      setDrag(next);
    };
    const detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    const onCancel = () => {
      detach();
      dragRef.current = null;
      setDrag(null);
    };
    const onUp = (ev: PointerEvent) => {
      detach();
      if (!started) {
        return;
      }
      dragRef.current = null;
      setDrag(null);
      const targetId = hitTestNode(ev.clientX, ev.clientY, id);
      if (!targetId) {
        return;
      }
      const next = MM.moveNode(dataRef.current, id, targetId);
      if (next) {
        commit(() => next, id);
        focusRootSoon();
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const onViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) {
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest(".wbm-node")) {
      return;
    }
    if (e.button === 1) {
      e.preventDefault();
    }
    focusRoot();
    const start = {
      x: e.clientX,
      y: e.clientY,
      vx: viewRef.current.x,
      vy: viewRef.current.y,
    };
    let moved = false;
    setPanning(true);
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 3) {
        return;
      }
      moved = true;
      const next = { ...viewRef.current, x: start.vx + dx, y: start.vy + dy };
      viewRef.current = next;
      setView(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setPanning(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // ---------------- 事件：键盘 / 滚轮 / 尺寸 / 自动适应 ----------------

  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e: KeyboardEvent) => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const target = e.target as HTMLElement | null;
    // 编辑框自己处理按键
    if (target && target.tagName === "TEXTAREA") {
      return;
    }
    const inside = !!target && root.contains(target);
    const activeEl = document.activeElement as HTMLElement | null;
    const activeInside = !!activeEl && root.contains(activeEl);
    if (!inside && !activeInside) {
      return;
    }
    if (editingIdRef.current) {
      return;
    }
    const key = e.key;
    const lower = key.toLowerCase();
    let handled = true;
    if (e.ctrlKey || e.metaKey) {
      if (e.altKey) {
        handled = false;
      } else if (lower === "z") {
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if (lower === "y") {
        redo();
      } else if (lower === "c") {
        copySelected();
      } else if (lower === "x") {
        cutSelected();
      } else if (lower === "v") {
        pasteSelected();
      } else if (lower === "d") {
        duplicateSelected();
      } else {
        handled = false;
      }
    } else if (e.altKey) {
      handled = false;
    } else if (key === "Tab") {
      addChildOf(selectedRef.current);
    } else if (key === "Enter") {
      addSiblingOf(selectedRef.current);
    } else if (key === "F2" || key === " ") {
      startEditing(selectedRef.current);
    } else if (key === "Delete" || key === "Backspace") {
      deleteSelected();
    } else if (key === "ArrowUp") {
      moveSelection(-1);
    } else if (key === "ArrowDown") {
      moveSelection(1);
    } else if (key === "ArrowLeft") {
      moveSelectionParent();
    } else if (key === "ArrowRight") {
      moveSelectionChild();
    } else {
      handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    } else if (inside || activeInside) {
      // 焦点在脑图里时，别让字母键触发下面 Excalidraw 的工具快捷键
      e.stopPropagation();
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const wheelHandlerRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelHandlerRef.current = (e: WheelEvent) => {
    e.preventDefault();
    const vp = viewportRef.current;
    if (!vp) {
      return;
    }
    const v = viewRef.current;
    if (e.ctrlKey || e.metaKey) {
      const rect = vp.getBoundingClientRect();
      const cx = e.clientX - rect.left - rect.width / 2;
      const cy = e.clientY - rect.top - rect.height / 2;
      zoomAt(Math.exp(-e.deltaY * 0.0016), cx, cy);
    } else {
      const dx = e.shiftKey ? e.deltaY : e.deltaX;
      const dy = e.shiftKey ? 0 : e.deltaY;
      const next = { ...v, x: v.x - dx, y: v.y - dy };
      viewRef.current = next;
      setView(next);
    }
  };

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) {
      return;
    }
    const onWheel = (e: WheelEvent) => wheelHandlerRef.current(e);
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) {
      return;
    }
    const apply = () => {
      const r = vp.getBoundingClientRect();
      const next = { w: r.width, h: r.height };
      sizeRef.current = next;
      setSize(next);
    };
    apply();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(apply);
      ro.observe(vp);
    }
    window.addEventListener("resize", apply);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, []);

  useEffect(() => {
    if (size.w > 0 && size.h > 0 && !didFitRef.current) {
      didFitRef.current = true;
      fitView();
    }
  }, [size.w, size.h]);

  useEffect(() => {
    if (fitNextRef.current) {
      fitNextRef.current = false;
      fitView();
    }
  }, [layout]);

  useEffect(() => {
    if (pendingRevealRef.current) {
      pendingRevealRef.current = false;
      revealSelected();
    }
  }, [layout]);

  // 尺寸就绪后，把命令面板 / 搜索定位的节点居中
  useEffect(() => {
    if (!size.w || !size.h) {
      return;
    }
    const id = focusPendingRef.current;
    if (!id) {
      return;
    }
    const n = layoutRef.current.byId[id];
    if (!n) {
      return;
    }
    focusPendingRef.current = null;
    centerNode(n);
  }, [size.w, size.h, layout]);

  // 命令面板 / 全局搜索 → 定位脑图节点（含从其他模式切过来时的挂载消费）
  const focusHandlerRef = useRef<() => void>(() => {});
  focusHandlerRef.current = () => {
    const id = Focus.consumeMindmapFocus();
    if (id) {
      jumpToNode(id);
    }
  };
  useEffect(() => {
    const onFocus = () => focusHandlerRef.current();
    window.addEventListener(Focus.MINDMAP_FOCUS_EVENT, onFocus);
    // 挂载时消费一次：从白板 / 笔记模式切过来时事件已先派发
    focusHandlerRef.current();
    return () => window.removeEventListener(Focus.MINDMAP_FOCUS_EVENT, onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 命令面板 → 导出脑图
  const exportHandlerRef = useRef<(fmt: "md" | "xmind" | "png") => void>(() => {});
  exportHandlerRef.current = (fmt) => {
    void runExport(fmt);
  };
  useEffect(() => {
    const onExport = (event: Event) => {
      const fmt = (event as CustomEvent).detail;
      if (fmt === "md" || fmt === "xmind" || fmt === "png") {
        exportHandlerRef.current(fmt);
      }
    };
    window.addEventListener(Focus.MINDMAP_EXPORT_EVENT, onExport);
    return () => window.removeEventListener(Focus.MINDMAP_EXPORT_EVENT, onExport);
  }, []);

  // 导出菜单：点击外部 / Esc 关闭
  useEffect(() => {
    if (!exportOpen) {
      return;
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && target.closest && target.closest('[data-testid="wbm-export-menu"]')) {
        return;
      }
      if (target && target.closest && target.closest('[data-testid="wbm-export"]')) {
        return;
      }
      setExportOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setExportOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [exportOpen]);

  useEffect(() => {
    focusRoot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!editingId) {
      return;
    }
    const el = editorRef.current;
    if (!el) {
      return;
    }
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
    el.select();
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [editingId]);

  // ---------------- 编辑框事件 ----------------

  const onEditorChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const v = e.target.value;
    editValueRef.current = v;
    setEditValue(v);
    const el = e.currentTarget;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  const onEditorKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      commitEditing();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelEditing();
    } else if (e.key === "Tab") {
      e.preventDefault();
      const id = editingIdRef.current;
      commitEditing();
      if (id) {
        addChildOf(id);
      }
    }
  };

  // ---------------- 派生状态 ----------------

  const selectedNode = data.nodes[selected] ?? null;
  const selIsRoot = selected === data.rootId;
  const selHasChildren =
    !!selectedNode && selectedNode.children.some((c) => data.nodes[c]);
  const selCollapsed = !!selectedNode?.collapsed;
  const canUndo = past.length > 0;
  const canRedo = future.length > 0;

  const activeColorIdx = useMemo(() => {
    if (selIsRoot) {
      return -1;
    }
    const topId = MM.getTopBranchAncestor(data, selected);
    if (!topId) {
      return 0;
    }
    const top = data.nodes[topId];
    if (typeof top?.color === "number") {
      return top.color % MM.BRANCH_COLORS.length;
    }
    const rootKids = data.nodes[data.rootId].children.filter(
      (c) => data.nodes[c],
    );
    const idx = rootKids.indexOf(topId);
    return (idx < 0 ? 0 : idx) % MM.BRANCH_COLORS.length;
  }, [data, selected, selIsRoot]);

  const zoomPct = Math.round(view.k * 100);
  const dragNode = drag ? data.nodes[drag.id] : null;
  const dragTarget = drag?.targetId ? data.nodes[drag.targetId] : null;

  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) {
      return [] as { id: string; text: string; depth: number; hidden: boolean }[];
    }
    const out: { id: string; text: string; depth: number; hidden: boolean }[] = [];
    const order = MM.getVisibleNodeIds(data);
    const walk = (id: string, depth: number, hidden: boolean) => {
      const node = data.nodes[id];
      if (!node) {
        return;
      }
      const text = node.text.replace(/\s*\n\s*/g, " ").trim() || "未命名主题";
      if (text.toLowerCase().includes(q)) {
        out.push({ id, text, depth, hidden });
      }
      for (const child of node.children) {
        walk(child, depth + 1, hidden || !!node.collapsed);
      }
    };
    walk(data.rootId, 0, false);
    void order;
    return out.slice(0, 12);
  }, [data, findQuery]);

  // ---------------- 渲染 ----------------

  const stageTransform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;

  return (
    <div
      ref={rootRef}
      className={`wbm-root${panning ? " is-panning" : ""}${
        drag ? " is-dragging-node" : ""
      }`}
      data-testid="wb-mindmap"
      data-structure={data.structure}
      data-node-count={Object.keys(data.nodes).length}
      data-root-id={data.rootId}
      data-selected-id={selected}
      tabIndex={-1}
      aria-label="思维脑图编辑器"
    >
      {/* 左上：节点搜索定位 */}
      <div className="wbm-find" data-testid="wbm-find">
        <span className="wbm-find__icon">
          <Icon name="search" size={14} />
        </span>
        <input
          ref={findInputRef}
          className="wbm-find__input"
          data-testid="wbm-find-input"
          value={findQuery}
          placeholder="搜索节点，回车定位"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setFindQuery(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              const first = findMatches[0];
              if (first) {
                jumpToNode(first.id);
                setFindQuery("");
                findInputRef.current?.blur();
              }
            } else if (e.key === "Escape") {
              e.preventDefault();
              setFindQuery("");
              findInputRef.current?.blur();
            }
          }}
        />
        {findQuery.trim() && (
          <div className="wbm-find__results" data-testid="wbm-find-results">
            {findMatches.length === 0 ? (
              <div className="wbm-find__empty" data-testid="wbm-find-empty">
                没有匹配的节点
              </div>
            ) : (
              findMatches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="wbm-find__item"
                  data-testid="wbm-find-result"
                  data-node-id={m.id}
                  data-depth={m.depth}
                  onClick={() => {
                    jumpToNode(m.id);
                    setFindQuery("");
                    findInputRef.current?.blur();
                  }}
                >
                  <span className="wbm-find__item-text">{m.text}</span>
                  {m.hidden && <span className="wbm-find__item-tag">折叠中</span>}
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div
        ref={viewportRef}
        className="wbm-viewport"
        data-testid="wbm-viewport"
        onPointerDown={onViewportPointerDown}
      >
        <div className="wbm-stage" style={{ transform: stageTransform }}>
          <svg className="wbm-edges" aria-hidden="true">
            {layout.edges.map((edge) => (
              <path
                key={edge.id}
                data-testid="wbm-edge"
                data-from={edge.from}
                data-to={edge.to}
                d={edge.d}
                fill="none"
                stroke={edge.color}
                strokeWidth={edge.width}
                strokeLinecap="round"
                strokeOpacity={0.85}
              />
            ))}
          </svg>

          {layout.nodes.map((n) => {
            const isRoot = n.depth === 0;
            const isMain = n.depth === 1;
            const isSelected = n.id === selected;
            const isEditing = n.id === editingId;
            const isDropTarget = drag?.targetId === n.id;
            const isDragSource = drag?.id === n.id;
            const collapsed = !!data.nodes[n.id]?.collapsed;
            const collapseSide =
              n.side === "left" ? "left" : n.side === "down" ? "down" : "right";
            const nodeClass = [
              "wbm-node",
              isRoot ? "wbm-node--root" : isMain ? "wbm-node--main" : "wbm-node--sub",
              isSelected ? "is-selected" : "",
              isEditing ? "is-editing" : "",
              isDropTarget ? "is-drop-target" : "",
              isDragSource ? "is-dragging" : "",
            ]
              .filter(Boolean)
              .join(" ");
            const vars: Record<string, string | number> = {
              "--branch": n.color || "#4c6ef5",
              "--pad-x": `${n.padX}px`,
              "--pad-y": `${n.padY}px`,
              "--line-h": `${n.lineHeight}px`,
              "--fs": `${n.fontSize}px`,
              "--fw": n.fontWeight,
            };
            const nodeStyle = {
              ...vars,
              left: n.x,
              top: n.y,
              width: n.width,
              height: n.height,
            } as CSSProperties;
            return (
              <div
                key={n.id}
                className={nodeClass}
                data-testid="wbm-node"
                data-node-id={n.id}
                data-depth={n.depth}
                data-side={n.side}
                data-selected={isSelected ? "true" : "false"}
                style={nodeStyle}
                onPointerDown={(e) => onNodePointerDown(e, n.id)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  startEditing(n.id);
                }}
              >
                <div
                  className="wbm-node__text"
                  style={{
                    padding: `${n.padY}px ${n.padX}px`,
                    fontSize: `${n.fontSize}px`,
                    lineHeight: `${n.lineHeight}px`,
                    fontWeight: n.fontWeight,
                    alignItems: n.depth <= 1 ? "center" : "stretch",
                    textAlign: n.depth <= 1 ? "center" : "left",
                  }}
                >
                  {n.lines.map((line, i) => (
                    <span key={i} className="wbm-node__line">
                      {line || "\u00A0"}
                    </span>
                  ))}
                </div>

                {isEditing && (
                  <textarea
                    ref={editorRef}
                    className={`wbm-editor${n.depth <= 1 ? " wbm-editor--center" : ""}`}
                    data-testid="wbm-editor"
                    value={editValue}
                    rows={1}
                    spellCheck={false}
                    maxLength={MM.MAX_NODE_TEXT}
                    onChange={onEditorChange}
                    onKeyDown={onEditorKeyDown}
                    onBlur={commitEditing}
                  />
                )}

                {n.hasChildren && (
                  <button
                    type="button"
                    className={`wbm-collapse wbm-collapse--${collapseSide}`}
                    data-testid="wbm-collapse"
                    data-node-id={n.id}
                    data-collapsed={collapsed ? "true" : "false"}
                    title={
                      collapsed
                        ? `展开 ${n.hiddenCount} 个被折叠的主题`
                        : "收起子主题"
                    }
                    aria-label={collapsed ? "展开子主题" : "收起子主题"}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCollapseOf(n.id);
                    }}
                  >
                    {collapsed ? `+${n.hiddenCount}` : "−"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 结构切换：移到顶栏第一排菜单栏（不再悬浮在画布左上角） */}
      <TopbarExtra>
        <div
          className="wbm-struct"
          role="group"
          aria-label="脑图结构"
          data-testid="wbm-structure"
          data-topbar-extra="mindmap"
        >
          {MM.STRUCTURES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`wbm-struct__btn${
                data.structure === s.id ? " is-active" : ""
              }`}
              aria-pressed={data.structure === s.id}
              aria-label={s.label}
              data-testid={`wbm-structure-${s.id}`}
              title={s.title}
              onClick={() => changeStructure(s.id)}
            >
              <StructureIcon id={s.id} />
            </button>
          ))}
        </div>
      </TopbarExtra>

      {/* 右上：分支配色 */}
      <div className="wbm-panel wbm-colors" data-testid="wbm-colors">
        <span className="wbm-colors__label">分支颜色</span>
        {MM.BRANCH_COLORS.map((c, i) => (
          <button
            key={c.key}
            type="button"
            className={`wbm-swatch${
              !selIsRoot && activeColorIdx === i ? " is-active" : ""
            }`}
            style={{ background: c.main }}
            data-testid={`wbm-color-${c.key}`}
            title={
              selIsRoot
                ? "选中分支主题后可换色"
                : `${c.label}（应用到整条分支）`
            }
            aria-label={c.label}
            disabled={selIsRoot}
            onClick={() => applyColor(i)}
          />
        ))}
        <button
          type="button"
          className="wbm-swatch wbm-swatch--auto"
          data-testid="wbm-color-auto"
          title={selIsRoot ? "选中分支主题后可恢复默认色" : "恢复默认配色"}
          aria-label="恢复默认配色"
          disabled={selIsRoot}
          onClick={() => applyColor(null)}
        />
      </div>

      {/* 底部中间：操作工具条 */}
      <div
        className="wbm-panel wbm-dock"
        role="toolbar"
        aria-label="思维脑图工具"
        data-testid="wbm-dock"
      >
        <DockBtn
          testid="wbm-undo"
          title="上一步（Ctrl+Z）"
          icon="undo"
          disabled={!canUndo}
          onClick={undo}
        />
        <DockBtn
          testid="wbm-redo"
          title="重做（Ctrl+Shift+Z）"
          icon="redo"
          disabled={!canRedo}
          onClick={redo}
        />
        <span className="wbm-sep" />
        <DockBtn
          testid="wbm-add-child"
          title="添加子主题（Tab）"
          icon="add-child"
          onClick={() => addChildOf(selected)}
        />
        <DockBtn
          testid="wbm-add-sibling"
          title={
            selIsRoot
              ? "中心主题不能加同级（按 Enter 添加子主题）"
              : "添加同级主题（Enter）"
          }
          icon="add-sibling"
          disabled={selIsRoot}
          onClick={() => addSiblingOf(selected)}
        />
        <DockBtn
          testid="wbm-edit"
          title="编辑文字（F2 / 空格）"
          icon="edit"
          onClick={() => startEditing(selected)}
        />
        <DockBtn
          testid="wbm-collapse-toggle"
          title={selCollapsed ? "展开子主题" : "收起子主题"}
          icon={selCollapsed ? "expand" : "collapse"}
          disabled={!selHasChildren}
          onClick={() => toggleCollapseOf(selected)}
        />
        <span className="wbm-sep" />
        <DockBtn
          testid="wbm-copy"
          title="复制（Ctrl+C）"
          icon="copy"
          onClick={copySelected}
        />
        <DockBtn
          testid="wbm-cut"
          title="剪切（Ctrl+X）"
          icon="cut"
          disabled={selIsRoot}
          onClick={cutSelected}
        />
        <DockBtn
          testid="wbm-paste"
          title="粘贴为子主题（Ctrl+V）"
          icon="paste"
          disabled={!clipReady}
          onClick={pasteSelected}
        />
        <DockBtn
          testid="wbm-duplicate"
          title="复制一份（Ctrl+D）"
          icon="duplicate"
          disabled={selIsRoot}
          onClick={duplicateSelected}
        />
        <span className="wbm-sep" />
        <DockBtn
          testid="wbm-delete"
          title="删除（Delete）"
          icon="trash"
          danger
          disabled={selIsRoot}
          onClick={deleteSelected}
        />
        <span className="wbm-sep" />
        <DockBtn
          testid="wbm-export"
          title="导出 Markdown / XMind / PNG"
          icon="download"
          active={exportOpen}
          disabled={!!exportBusy}
          onClick={() => setExportOpen((v) => !v)}
        />
      </div>

      {exportOpen && (
        <div
          ref={exportMenuRef}
          className="wbm-panel wbm-exportmenu"
          data-testid="wbm-export-menu"
          role="menu"
          aria-label="导出脑图"
        >
          <button
            type="button"
            role="menuitem"
            className="wbm-exportmenu__item"
            data-testid="wbm-export-md"
            onClick={() => void runExport("md")}
          >
            <span className="wbm-exportmenu__title">Markdown (.md)</span>
            <span className="wbm-exportmenu__hint">按层级输出标题与缩进列表</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wbm-exportmenu__item"
            data-testid="wbm-export-xmind"
            onClick={() => void runExport("xmind")}
          >
            <span className="wbm-exportmenu__title">XMind (.xmind)</span>
            <span className="wbm-exportmenu__hint">XMind 2020+ 可直接打开</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wbm-exportmenu__item"
            data-testid="wbm-export-png"
            onClick={() => void runExport("png")}
          >
            <span className="wbm-exportmenu__title">PNG 图片 (.png)</span>
            <span className="wbm-exportmenu__hint">2x 清晰度，白底适合分享</span>
          </button>
        </div>
      )}

      {/* 左下：缩放 */}
      <div className="wbm-panel wbm-zoom" data-testid="wbm-zoom">
        <DockBtn
          testid="wbm-zoom-out"
          title="缩小（Ctrl+滚轮）"
          icon="minus"
          onClick={() => zoomAt(1 / 1.2)}
        />
        <button
          type="button"
          className="wbm-zoom__pct"
          data-testid="wbm-zoom-pct"
          title="重置为 100%"
          onClick={() => setView({ x: 0, y: 0, k: 1 })}
        >
          {zoomPct}%
        </button>
        <DockBtn
          testid="wbm-zoom-in"
          title="放大（Ctrl+滚轮）"
          icon="plus"
          onClick={() => zoomAt(1.2)}
        />
        <span className="wbm-sep" />
        <DockBtn
          testid="wbm-zoom-fit"
          title="适应画布"
          icon="fit"
          onClick={fitView}
        />
      </div>

      <div className="wbm-hint" data-testid="wbm-hint">
        双击编辑 · Tab 子主题 · Enter 同级 · 拖拽节点调整层级 · 滚轮平移 · Ctrl+滚轮缩放
      </div>

      {drag && dragNode && (
        <div
          className="wbm-drag-ghost"
          data-testid="wbm-drag-ghost"
          data-drop={drag.targetId ? "true" : "false"}
          style={{ left: drag.x + 16, top: drag.y + 14 }}
        >
          <span className="wbm-drag-ghost__text">
            {dragNode.text.replace(/\n/g, " ").slice(0, 24)}
          </span>
          <span className="wbm-drag-ghost__badge">
            {dragTarget
              ? `成为「${dragTarget.text.replace(/\n/g, " ").slice(0, 12)}」的子主题`
              : "拖到目标主题上"}
          </span>
        </div>
      )}
    </div>
  );
};

/**
 * 根据白板当前模式，在画布区域上层渲染思维脑图。
 * 独立成组件，避免白板状态（保存状态 / 草稿等）频繁变化时重渲染整个 Excalidraw 包装层。
 */
export const MindMapLayer = () => {
  const st = useWhiteboard();
  if (st.mode !== "mindmap") {
    return null;
  }
  const page =
    st.doc.pages.find((p) => p.id === st.doc.activePageId) || st.doc.pages[0];
  if (!page) {
    return null;
  }
  return (
    <MindMapMode
      // 仅按页面 id 作为 key：首次保存后 doc.id 由 null 变为云端 id，避免整棵脑图重挂载丢失视图与撤销栈
      key={page.id}
      pageId={page.id}
      raw={page.mindmap}
    />
  );
};
