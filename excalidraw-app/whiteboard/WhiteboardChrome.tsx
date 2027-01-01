import { useEffect, useMemo, useRef, useState } from "react";

import * as Backup from "./backup";
import { useNativeMenus } from "./native";
import * as WB from "./store";
import { useWhiteboard } from "./store";
import { setTopbarExtraSlot } from "./TopbarSlot";
import { AiRoot } from "./ai/AiRoot";
import { openAiModal, toggleAiPanel, useAiUi } from "./ai/aiUiStore";
import CommandPalette from "./CommandPalette";
import { getSnapshot } from "./history";

import type { DocSnapshot } from "./history";

import type { CloudFileEntry } from "./types";

import "./whiteboard.scss";

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatClock(ts: number | null): string {
  if (!ts) {
    return "";
  }
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatFullTime(ts: number | null): string {
  if (!ts) {
    return "";
  }
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(
    d.getHours(),
  )}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function formatDateTime(ts: number | null): string {
  if (!ts) {
    return "";
  }
  const d = new Date(ts);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const date = sameYear
    ? `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return `${date} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// 菜单项
// ---------------------------------------------------------------------------

const MenuItem = ({
  label,
  shortcut,
  danger,
  disabled,
  testid,
  onClick,
}: {
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  testid?: string;
  onClick: () => void;
}) => (
  <button
    type="button"
    role="menuitem"
    className={`wb-menu__item${danger ? " is-danger" : ""}`}
    disabled={disabled}
    data-testid={testid}
    onClick={onClick}
  >
    <span className="wb-menu__label">{label}</span>
    {shortcut && <span className="wb-menu__shortcut">{shortcut}</span>}
  </button>
);

// ---------------------------------------------------------------------------
// 图标
// ---------------------------------------------------------------------------

const SunIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
  </svg>
);

const MoonIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
);

const MonitorIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </svg>
);

const BoardIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </svg>
);

const MindMapIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="9" y="9.5" width="6" height="5" rx="1.4" />
    <path d="M9 12H5.5M14.5 12h4" />
    <rect x="2.5" y="9.5" width="3" height="5" rx="1" />
    <rect x="18.5" y="9.5" width="3" height="5" rx="1" />
  </svg>
);

const NotebookIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 3.5h11a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6Z" />
    <path d="M6 3.5v17" />
    <path d="M10 8h5.5M10 11.5h5.5M10 15h3.5" />
  </svg>
);

const AiCanvasIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="4" width="18" height="16" rx="2.2" />
    <path d="M4 16l4.2-4.2 3 3L14 12l6 6" />
    <circle cx="8.6" cy="8.6" r="1.3" />
  </svg>
);

// ---------------------------------------------------------------------------
// 顶部菜单栏（品牌 + 菜单 + 文件名 + 模式切换器合并为单行；已移除页面标签栏与「页面」菜单）
// ---------------------------------------------------------------------------

type MenuKey = "file" | "edit" | "view" | "settings" | "help" | null;

const CANVAS_BG_SWATCHES: { color: string; label: string }[] = [
  { color: "#ffffff", label: "白色" },
  { color: "#1e1e1e", label: "深灰" },
  // 与深色思维脑图画布背景一致（mindmap.scss [data-wb-theme="dark"] --wbm-bg）
  { color: "#15151a", label: "脑图深色" },
  { color: "#000000", label: "黑色" },
  { color: "#f4ecd8", label: "羊皮纸" },
  { color: "#6f4e37", label: "咖啡色" },
];

const TopBar = () => {
  const st = useWhiteboard();
  const nat = useNativeMenus();
  const aiUi = useAiUi();
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const navRef = useRef<HTMLDivElement>(null);

  // 顶栏品牌名随模式同步：白板 / 脑图 / 笔记 / AI 画板
  const brandName =
    st.mode === "mindmap"
      ? "无限脑图"
      : st.mode === "notebook"
      ? "无限笔记"
      : st.mode === "ai-canvas"
      ? "无限 AI 画板"
      : "无限白板";

  useEffect(() => {
    document.title = brandName;
  }, [brandName]);

  useEffect(() => {
    if (!openMenu) {
      return;
    }
    const onDown = (event: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

  const toggleMenu = (key: Exclude<MenuKey, null>) => {
    setOpenMenu((prev) => (prev === key ? null : key));
  };
  const closeAnd = (fn: () => void) => () => {
    setOpenMenu(null);
    fn();
  };

  const hasCloudFile = !!st.doc.id;

  let statusKind: "saving" | "error" | "dirty" | "new" | "saved" = "saved";
  let statusText = "";
  if (st.saving) {
    statusKind = "saving";
    statusText = "保存中…";
  } else if (st.saveError) {
    statusKind = "error";
    statusText = "保存失败";
  } else if (st.dirty) {
    statusKind = "dirty";
    statusText = "未保存";
  } else if (!hasCloudFile) {
    statusKind = "new";
    statusText = "尚未保存到云端";
  } else {
    statusKind = "saved";
    statusText = st.savedAt ? `已保存 ${formatClock(st.savedAt)}` : "已保存";
  }

  const backupEnabled = WB.getEnabledBackupProviders();
  const backupError = backupEnabled.some(
    (id) => st.backup.status[id].ok === false,
  );
  const backupSyncing = backupEnabled.some(
    (id) => st.backup.status[id].syncing,
  );
  const backupState: "idle" | "ok" | "syncing" | "error" = backupError
    ? "error"
    : backupSyncing
    ? "syncing"
    : backupEnabled.length
    ? "ok"
    : "idle";
  const backupTitle = backupError
    ? "云端备份出错，点击查看备份设置"
    : backupSyncing
    ? "正在备份到网盘…"
    : backupEnabled.length
    ? `云端备份已启用：${backupEnabled.map(WB.backupProviderLabel).join("、")}`
    : "云端备份（WebDAV / 微软云盘 / 谷歌云盘）";

  return (
    <div className="wb-topbar">
      <div className="wb-topbar__left" ref={navRef}>
        <span className="wb-brand" title={brandName} data-mode={st.mode}>
          <span className="wb-brand__mark" aria-hidden="true" />
          <span className="wb-brand__text" data-testid="wb-brand-text">
            {brandName}
          </span>
        </span>

        <div className="wb-menubar" role="menubar" aria-label="主菜单">
          {/* ---------------- 文件 ---------------- */}
          <div className="wb-menubar__slot">
            <button
              type="button"
              className={`wb-menubtn${openMenu === "file" ? " is-open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === "file"}
              data-testid="wb-menu-file"
              onClick={() => toggleMenu("file")}
            >
              文件
            </button>
            {openMenu === "file" && (
              <div className="wb-menu" role="menu" data-testid="wb-menu-file-list">
                <MenuItem
                  label="新建白板"
                  testid="wb-item-new"
                  onClick={closeAnd(() => WB.requestNewDocument())}
                />
                <MenuItem
                  label="打开本地文件…"
                  shortcut="Ctrl+O"
                  disabled={!nat}
                  testid="wb-item-load-local"
                  onClick={closeAnd(() => nat?.loadLocalFile())}
                />
                <MenuItem
                  label="打开云端文件…"
                  testid="wb-item-open"
                  onClick={closeAnd(() => WB.openDialog({ type: "open" }))}
                />
                <div className="wb-menu__sep" />
                <MenuItem
                  label="保存到云端"
                  shortcut="Ctrl+S"
                  testid="wb-item-save"
                  onClick={closeAnd(() => WB.requestSave())}
                />
                <MenuItem
                  label="另存为…"
                  testid="wb-item-saveas"
                  onClick={closeAnd(() => WB.openDialog({ type: "saveAs" }))}
                />
                <MenuItem
                  label="备份与同步…"
                  testid="wb-item-backup"
                  onClick={closeAnd(() => WB.openDialog({ type: "backup" }))}
                />
                <MenuItem
                  label="历史快照…"
                  testid="wb-item-history"
                  onClick={closeAnd(() => WB.openDialog({ type: "history" }))}
                />
                <div className="wb-menu__sep" />
                <MenuItem
                  label="保存到本地文件…"
                  disabled={!nat}
                  testid="wb-item-save-local"
                  onClick={closeAnd(() => nat?.saveLocalFile())}
                />
                <MenuItem
                  label="导出图片…"
                  shortcut="Ctrl+Shift+E"
                  disabled={!nat}
                  testid="wb-item-export-image"
                  onClick={closeAnd(() => nat?.exportImage())}
                />
                {nat?.collabEnabled && (
                  <>
                    <div className="wb-menu__sep" />
                    <MenuItem
                      label="分享…"
                      testid="wb-item-share"
                      onClick={closeAnd(() => nat.openShare())}
                    />
                    <MenuItem
                      label="实时协作…"
                      testid="wb-item-collab"
                      onClick={closeAnd(() => nat.openCollab())}
                    />
                  </>
                )}
                <div className="wb-menu__sep" />
                <MenuItem
                  label="删除云端文件…"
                  danger
                  disabled={!hasCloudFile}
                  testid="wb-item-delete"
                  onClick={closeAnd(() => WB.requestDeleteCurrentCloudFile())}
                />
              </div>
            )}
          </div>

          {/* ---------------- 编辑 ---------------- */}
          <div className="wb-menubar__slot">
            <button
              type="button"
              className={`wb-menubtn${openMenu === "edit" ? " is-open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === "edit"}
              data-testid="wb-menu-edit"
              onClick={() => toggleMenu("edit")}
            >
              编辑
            </button>
            {openMenu === "edit" && (
              <div className="wb-menu" role="menu" data-testid="wb-menu-edit-list">
                <MenuItem
                  label="上一步"
                  shortcut="Ctrl+Z"
                  disabled={!nat || !nat.canUndo}
                  testid="wb-item-undo"
                  onClick={closeAnd(() => nat?.undo())}
                />
                <MenuItem
                  label="重做"
                  shortcut="Ctrl+Shift+Z"
                  disabled={!nat || !nat.canRedo}
                  testid="wb-item-redo"
                  onClick={closeAnd(() => nat?.redo())}
                />
                <div className="wb-menu__sep" />
                <MenuItem
                  label="剪切"
                  shortcut="Ctrl+X"
                  disabled={!nat || !nat.hasSelection}
                  testid="wb-item-cut"
                  onClick={closeAnd(() => nat?.cut())}
                />
                <MenuItem
                  label="复制"
                  shortcut="Ctrl+C"
                  disabled={!nat || !nat.hasSelection}
                  testid="wb-item-copy"
                  onClick={closeAnd(() => nat?.copy())}
                />
                <MenuItem
                  label="粘贴"
                  shortcut="Ctrl+V"
                  disabled={!nat}
                  testid="wb-item-paste"
                  onClick={closeAnd(() => nat?.paste())}
                />
                <MenuItem
                  label="复制一份"
                  shortcut="Ctrl+D"
                  disabled={!nat || !nat.hasSelection}
                  testid="wb-item-duplicate"
                  onClick={closeAnd(() => nat?.duplicateSelection())}
                />
                <div className="wb-menu__sep" />
                <MenuItem
                  label="全选"
                  shortcut="Ctrl+A"
                  disabled={!nat || !nat.canSelectAll}
                  testid="wb-item-select-all"
                  onClick={closeAnd(() => nat?.selectAll())}
                />
                <MenuItem
                  label="清除所选"
                  shortcut="Delete"
                  disabled={!nat || !nat.hasSelection}
                  testid="wb-item-delete-selected"
                  onClick={closeAnd(() => nat?.deleteSelected())}
                />
                <MenuItem
                  label="清除画布…"
                  danger
                  disabled={!nat || !nat.canResetCanvas}
                  testid="wb-item-clear-canvas"
                  onClick={closeAnd(() => nat?.resetCanvas())}
                />
              </div>
            )}
          </div>

          {/* ---------------- 视图 ---------------- */}
          <div className="wb-menubar__slot">
            <button
              type="button"
              className={`wb-menubtn${openMenu === "view" ? " is-open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === "view"}
              data-testid="wb-menu-view"
              onClick={() => toggleMenu("view")}
            >
              视图
            </button>
            {openMenu === "view" && (
              <div className="wb-menu" role="menu" data-testid="wb-menu-view-list">
                <MenuItem
                  label="全局搜索与命令…"
                  shortcut="Ctrl+K"
                  testid="wb-item-palette"
                  onClick={closeAnd(() => WB.openPalette())}
                />
                <MenuItem
                  label="命令面板"
                  shortcut="Ctrl+/"
                  disabled={!nat}
                  testid="wb-item-command-palette"
                  onClick={closeAnd(() => nat?.openCommandPalette())}
                />
                <MenuItem
                  label="在画布上查找"
                  shortcut="Ctrl+F"
                  disabled={!nat}
                  testid="wb-item-search"
                  onClick={closeAnd(() => nat?.toggleSearchMenu())}
                />
                <div className="wb-menu__sep" />
                <MenuItem
                  label="重置画布"
                  danger
                  disabled={!nat || !nat.canResetCanvas}
                  testid="wb-item-reset-canvas"
                  onClick={closeAnd(() => nat?.resetCanvas())}
                />
                {nat?.toggleVisualDebug && (
                  <>
                    <div className="wb-menu__sep" />
                    <MenuItem
                      label="Visual Debug"
                      testid="wb-item-visual-debug"
                      onClick={closeAnd(() => nat.toggleVisualDebug?.())}
                    />
                  </>
                )}
              </div>
            )}
          </div>

          {/* ---------------- 设置（含首选项，AI 设置也整合在这里） ---------------- */}
          <div className="wb-menubar__slot">
            <button
              type="button"
              className={`wb-menubtn${openMenu === "settings" ? " is-open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === "settings"}
              data-testid="wb-menu-settings"
              onClick={() => toggleMenu("settings")}
            >
              设置
            </button>
            {openMenu === "settings" && (
              <div
                className="wb-menu wb-menu--settings"
                role="menu"
                data-testid="wb-menu-settings-list"
              >
                <SettingsMenu onClose={() => setOpenMenu(null)} />
              </div>
            )}
          </div>

          {/* ---------------- 帮助 ---------------- */}
          <div className="wb-menubar__slot">
            <button
              type="button"
              className={`wb-menubtn${openMenu === "help" ? " is-open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === "help"}
              data-testid="wb-menu-help"
              onClick={() => toggleMenu("help")}
            >
              帮助
            </button>
            {openMenu === "help" && (
              <div className="wb-menu" role="menu" data-testid="wb-menu-help-list">
                <MenuItem
                  label="使用说明"
                  testid="wb-item-help"
                  onClick={closeAnd(() => WB.openDialog({ type: "help" }))}
                />
                <MenuItem
                  label="键盘快捷键"
                  shortcut="?"
                  disabled={!nat}
                  testid="wb-item-shortcuts"
                  onClick={closeAnd(() => nat?.openShortcuts())}
                />
              </div>
            )}
          </div>
        </div>

        {/* 当前模式专属按钮（脑图结构 / 笔记视图）：由浮层 Portal 到第一排菜单栏 */}
        <div
          className="wb-topbar__extra"
          data-testid="wb-topbar-extra"
          ref={setTopbarExtraSlot}
          onPointerDown={() => setOpenMenu(null)}
        />
      </div>

      <div className="wb-topbar__center">
        <FilenameInput />
      </div>

      <div className="wb-topbar__right">
        <button
          type="button"
          className="wb-search-btn"
          data-testid="wb-quick-search"
          title="全局搜索与命令（Ctrl+K）"
          aria-label="全局搜索与命令"
          onClick={() => {
            setOpenMenu(null);
            WB.openPalette();
          }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.2-3.2" />
          </svg>
        </button>
        <button
          type="button"
          className={`wb-ai-gen-btn${aiUi.panelOpen ? " is-open" : ""}`}
          aria-pressed={aiUi.panelOpen}
          aria-controls="wb-ai-panel"
          data-mode={st.mode}
          title={
            st.mode === "mindmap"
              ? "AI 生成思维脑图（点击从最右侧滑出面板）"
              : st.mode === "notebook"
              ? "AI 生成笔记（点击从最右侧滑出面板）"
              : st.mode === "ai-canvas"
              ? "AI 画板生图（点击从最右侧滑出面板）"
              : "AI 生成白板图形（点击从最右侧滑出面板）"
          }
          data-testid="wb-ai-generate-open"
          onClick={() => {
            setOpenMenu(null);
            toggleAiPanel();
          }}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M12 2.5l2.2 6.1 6.1 2.2-6.1 2.2L12 19.1l-2.2-6.1L3.7 10.8l6.1-2.2L12 2.5z" />
            <path d="M19 15.5l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9.9-2.4z" opacity="0.75" />
          </svg>
          <span>AI 生成</span>
        </button>
        <div
          className="wb-mode-switch"
          role="group"
          aria-label="编辑模式"
          data-testid="wb-mode-switch"
        >
          <button
            type="button"
            className={`wb-mode-switch__btn${
              st.mode === "whiteboard" ? " is-active" : ""
            }`}
            aria-pressed={st.mode === "whiteboard"}
            data-testid="wb-mode-whiteboard"
            title="白板模式（自由绘制）"
            onClick={() => WB.setMode("whiteboard")}
          >
            <BoardIcon />
            <span>白板</span>
          </button>
          <button
            type="button"
            className={`wb-mode-switch__btn${
              st.mode === "mindmap" ? " is-active" : ""
            }`}
            aria-pressed={st.mode === "mindmap"}
            data-testid="wb-mode-mindmap"
            title="思维脑图模式（自动布局的脑图）"
            onClick={() => WB.setMode("mindmap")}
          >
            <MindMapIcon />
            <span>脑图</span>
          </button>
          <button
            type="button"
            className={`wb-mode-switch__btn${
              st.mode === "notebook" ? " is-active" : ""
            }`}
            aria-pressed={st.mode === "notebook"}
            data-testid="wb-mode-notebook"
            title="笔记本模式（文档列表 / Markdown 笔记 / 待做清单 / Emoji）"
            onClick={() => WB.setMode("notebook")}
          >
            <NotebookIcon />
            <span>笔记</span>
          </button>
          <button
            type="button"
            className={`wb-mode-switch__btn${
              st.mode === "ai-canvas" ? " is-active" : ""
            }`}
            aria-pressed={st.mode === "ai-canvas"}
            data-testid="wb-mode-aicanvas"
            title="AI 画板模式（无限画布 · 文生图 / 图生图 / 提示词库 / 画布助手）"
            onClick={() => WB.setMode("ai-canvas")}
          >
            <AiCanvasIcon />
            <span>AI 画板</span>
          </button>
        </div>
        <button
          type="button"
          className={`wb-backup-btn wb-backup-btn--${backupState}`}
          data-testid="wb-backup-indicator"
          data-state={backupState}
          title={backupTitle}
          aria-label="云端备份"
          onClick={() => WB.openDialog({ type: "backup" })}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M7 18a4.5 4.5 0 0 1-.7-8.95A6 6 0 0 1 17.8 9.5 3.5 3.5 0 0 1 17.5 18" />
            <path d="M12 20v-7M9 15.5l3-3 3 3" />
          </svg>
        </button>
        <span
          className={`wb-status wb-status--${statusKind}`}
          title={
            st.saveError
              ? `上次保存失败：${st.saveError}`
              : st.savedAt
              ? `上次保存：${formatDateTime(st.savedAt)}（每 30 秒自动保存到云端）`
              : "每 30 秒自动保存到云端"
          }
          data-testid="wb-save-status"
          data-status={statusKind}
        >
          <span className="wb-status__dot" aria-hidden="true" />
          {statusText}
        </span>
        <button
          type="button"
          className="wb-btn wb-btn--primary wb-save-btn"
          data-testid="wb-save"
          disabled={st.saving}
          title="保存到云端（Ctrl+S）"
          onClick={() => WB.requestSave()}
        >
          {st.saving ? "保存中…" : "保存"}
        </button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 设置菜单：主题 / 语言 / 画布背景 / 首选项
// ---------------------------------------------------------------------------

const PrefCheck = ({
  label,
  checked,
  testid,
  onToggle,
}: {
  label: string;
  checked: boolean;
  testid: string;
  onToggle: () => void;
}) => (
  <button
    type="button"
    role="menuitemcheckbox"
    aria-checked={checked}
    className="wb-menu__item wb-menu__item--check"
    data-testid={testid}
    onClick={onToggle}
  >
    <span className="wb-menu__label">{label}</span>
    <span className={`wb-check${checked ? " is-on" : ""}`} aria-hidden="true">
      {checked ? "✓" : ""}
    </span>
  </button>
);

const PrefPills = ({
  label,
  options,
  value,
  testidPrefix,
  onPick,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  testidPrefix: string;
  onPick: (value: string) => void;
}) => (
  <div className="wb-pref-pills">
    <span className="wb-pref-pills__label">{label}</span>
    <div className="wb-pills" role="group" aria-label={label}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={`wb-pill${value === opt.value ? " is-active" : ""}`}
          aria-pressed={value === opt.value}
          data-testid={`${testidPrefix}-${opt.value}`}
          onClick={() => onPick(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  </div>
);

const THEME_OPTIONS: {
  value: "light" | "dark" | "system";
  label: string;
  icon: React.ReactNode;
}[] = [
  { value: "light", label: "浅色", icon: <SunIcon /> },
  { value: "dark", label: "深色", icon: <MoonIcon /> },
  { value: "system", label: "跟随系统", icon: <MonitorIcon /> },
];

const SettingsMenu = ({ onClose }: { onClose?: () => void }) => {
  const nat = useNativeMenus();
  const wb = useWhiteboard();

  const bg = (nat?.viewBackgroundColor || "").toLowerCase();
  const enabledBackups = WB.getEnabledBackupProviders();
  const backupFailed = enabledBackups.some(
    (id) => wb.backup.status[id].ok === false,
  );

  return (
    <div className="wb-settings" data-testid="wb-settings">
      {nat && (
        <>
      <div className="wb-settings__pane wb-settings__pane--general">
        <div className="wb-settings__title">外观</div>
        <div className="wb-setting-row">
          <span className="wb-setting-row__label">主题</span>
          <div className="wb-seg" role="group" aria-label="主题">
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`wb-seg__btn${
                  nat.appTheme === opt.value ? " is-active" : ""
                }`}
                aria-pressed={nat.appTheme === opt.value}
                aria-label={opt.label}
                title={opt.label}
                data-testid={`wb-theme-${opt.value}`}
                onClick={() => nat.setAppTheme(opt.value)}
              >
                {opt.icon}
              </button>
            ))}
          </div>
        </div>

        <div className="wb-setting-row wb-setting-row--stack">
          <span className="wb-setting-row__label">语言</span>
          <select
            className="wb-select"
            data-testid="wb-lang-select"
            aria-label="语言"
            value={nat.langCode}
            onChange={(event) => nat.setLangCode(event.target.value)}
          >
            {nat.languages.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </div>

        <div className="wb-setting-row wb-setting-row--stack">
          <span className="wb-setting-row__label">画布背景</span>
          <div className="wb-swatches" role="group" aria-label="画布背景色">
            {CANVAS_BG_SWATCHES.map((swatch) => {
              const active = bg === swatch.color;
              return (
                <button
                  key={swatch.color}
                  type="button"
                  className={`wb-swatch${active ? " is-active" : ""}`}
                  style={{ background: swatch.color }}
                  title={swatch.label}
                  aria-label={`画布背景：${swatch.label}`}
                  aria-pressed={active}
                  data-testid={`wb-bg-${swatch.color.slice(1)}`}
                  onClick={() => nat.setViewBackgroundColor(swatch.color)}
                />
              );
            })}
          </div>
        </div>

        <div className="wb-setting-row wb-setting-row--stack">
          <span className="wb-setting-row__label">云端备份</span>
          <button
            type="button"
            className="wb-btn wb-backup-entry"
            data-testid="wb-backup-open"
            data-state={
              backupFailed ? "error" : enabledBackups.length ? "on" : "off"
            }
            onClick={() => WB.openDialog({ type: "backup" })}
          >
            <span className="wb-backup-entry__text">
              {enabledBackups.length
                ? `已启用 ${enabledBackups.length} 个目标`
                : "WebDAV / 微软云盘 / 谷歌云盘"}
            </span>
            <span className="wb-backup-entry__action">
              {backupFailed ? "备份异常 · 查看" : "管理…"}
            </span>
          </button>
        </div>
      </div>

      <div className="wb-settings__divider" aria-hidden="true" />

      <div
        className="wb-settings__pane wb-settings__pane--prefs"
        role="group"
        aria-label="首选项"
        data-testid="wb-prefs-menu"
      >
        <div className="wb-settings__title">首选项</div>
        <PrefPills
          label="框选模式"
          value={nat.boxSelectionMode}
          testidPrefix="wb-pref-box"
          options={[
            { value: "contain", label: "包含" },
            { value: "overlap", label: "重叠" },
          ]}
          onPick={(value) =>
            nat.setBoxSelectionMode(value as "contain" | "overlap")
          }
        />
        <PrefPills
          label="输入设备"
          value={nat.inputDevice}
          testidPrefix="wb-pref-input"
          options={[
            { value: "mouse", label: "鼠标" },
            { value: "trackpad", label: "触控板" },
          ]}
          onPick={(value) =>
            nat.setInputDevice(value as "mouse" | "trackpad")
          }
        />
        <div className="wb-settings__checks">
          <PrefCheck
            label="工具锁定"
            checked={nat.toolLock}
            testid="wb-pref-tool-lock"
            onToggle={() => nat.toggleToolLock()}
          />
          <PrefCheck
            label="对象吸附"
            checked={nat.snapMode}
            testid="wb-pref-snap"
            onToggle={() => nat.toggleSnapMode()}
          />
          <PrefCheck
            label="网格模式"
            checked={nat.gridMode}
            testid="wb-pref-grid"
            onToggle={() => nat.toggleGridMode()}
          />
          <PrefCheck
            label="禅模式"
            checked={nat.zenMode}
            testid="wb-pref-zen"
            onToggle={() => nat.toggleZenMode()}
          />
          <PrefCheck
            label="视图模式"
            checked={nat.viewMode}
            testid="wb-pref-view"
            onToggle={() => nat.toggleViewMode()}
          />
          <PrefCheck
            label="小地图"
            checked={nat.minimap}
            testid="wb-pref-minimap"
            onToggle={() => nat.toggleMinimap()}
          />
          <PrefCheck
            label="元素统计"
            checked={nat.statsOpen}
            testid="wb-pref-stats"
            onToggle={() => nat.toggleStats()}
          />
          <PrefCheck
            label="箭头绑定"
            checked={nat.arrowBinding}
            testid="wb-pref-arrow-binding"
            onToggle={() => nat.toggleArrowBinding()}
          />
          <PrefCheck
            label="中点吸附"
            checked={nat.midpointSnapping}
            testid="wb-pref-midpoint"
            onToggle={() => nat.toggleMidpointSnapping()}
          />
          <PrefCheck
            label="显示操作提示"
            checked={nat.showHints}
            testid="wb-pref-hints"
            onToggle={() => nat.toggleShowHints()}
          />
        </div>
      </div>
        </>
      )}

      <div className="wb-settings__divider" aria-hidden="true" />

      <div
        className="wb-settings__pane wb-settings__pane--ai"
        role="group"
        aria-label="AI"
        data-testid="wb-settings-ai"
      >
        <div className="wb-settings__title">AI</div>
        <div className="wb-settings__ai-list">
          <button
            type="button"
            className="wb-settings__ai-btn"
            data-testid="wb-item-ai-settings"
            onClick={() => {
              onClose?.();
              openAiModal("settings");
            }}
          >
            <span className="wb-settings__ai-btn__label">AI 设置…</span>
            <span className="wb-settings__ai-btn__sub">模型与 API Key</span>
          </button>
          <button
            type="button"
            className="wb-settings__ai-btn"
            data-testid="wb-item-ai-integrations"
            onClick={() => {
              onClose?.();
              openAiModal("integrations");
            }}
          >
            <span className="wb-settings__ai-btn__label">MCP / CLI 接入…</span>
            <span className="wb-settings__ai-btn__sub">外部 Agent 调用</span>
          </button>
          <button
            type="button"
            className="wb-settings__ai-btn"
            data-testid="wb-item-ai-docs"
            onClick={() => {
              onClose?.();
              openAiModal("docs");
            }}
          >
            <span className="wb-settings__ai-btn__label">文档与 Skills</span>
            <span className="wb-settings__ai-btn__sub">接口说明与示例</span>
          </button>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 文件名（就地编辑）
// ---------------------------------------------------------------------------

const FilenameInput = () => {
  const st = useWhiteboard();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(st.doc.name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) {
      setValue(st.doc.name);
    }
  }, [st.doc.name, editing]);

  const commit = () => {
    setEditing(false);
    const next = value.trim();
    if (!next || next === st.doc.name) {
      setValue(st.doc.name);
      return;
    }
    WB.renameDocument(next);
  };

  return (
    <div className="wb-filename-wrap">
      <input
        ref={inputRef}
        className={`wb-filename${editing ? " is-editing" : ""}`}
        data-testid="wb-filename"
        aria-label="文件名"
        title="点击修改文件名"
        spellCheck={false}
        autoComplete="off"
        value={value}
        onFocus={(event) => {
          setEditing(true);
          const el = event.currentTarget;
          window.setTimeout(() => el.select(), 0);
        }}
        onChange={(event) => setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setValue(st.doc.name);
            setEditing(false);
            event.currentTarget.blur();
          }
        }}
      />
      {st.dirty && (
        <span className="wb-filename__dirty" aria-hidden="true">
          ●
        </span>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 对话框
// ---------------------------------------------------------------------------

const Modal = ({
  title,
  onClose,
  width,
  testid,
  children,
}: {
  title: string;
  onClose: () => void;
  width?: number;
  testid?: string;
  children: React.ReactNode;
}) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="wb-modal-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="wb-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testid}
        style={width ? { width } : undefined}
      >
        <div className="wb-modal__header">
          <h2 className="wb-modal__title">{title}</h2>
          <button
            type="button"
            className="wb-modal__close"
            aria-label="关闭"
            data-testid="wb-modal-close"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="wb-modal__body">{children}</div>
      </div>
    </div>
  );
};

const OpenCloudDialog = () => {
  const st = useWhiteboard();
  const list = st.cloudList;

  useEffect(() => {
    void WB.loadCloudList();
  }, []);

  return (
    <Modal
      title="打开云端文件"
      testid="wb-open-dialog"
      width={560}
      onClose={() => WB.openDialog(null)}
    >
      <div className="wb-open__bar">
        <span className="wb-open__hint">
          当前云端来源：
          <b data-testid="wb-open-origin">{typeof window !== "undefined" ? window.location.host : ""}</b>
          。同一来源的浏览器都能打开（注意：3001 开发端口与 4174 预览端口默认是不同的云端目录）。
        </span>
        <button
          type="button"
          className="wb-btn"
          data-testid="wb-cloud-refresh"
          disabled={list.loading}
          onClick={() => void WB.loadCloudList()}
        >
          {list.loading ? "刷新中…" : "刷新"}
        </button>
      </div>
      {list.error && (
        <div className="wb-open__error" data-testid="wb-open-error">
          读取失败：{list.error}
        </div>
      )}
      {list.loading && list.entries.length === 0 && (
        <div className="wb-open__empty">正在读取云端文件…</div>
      )}
      {!list.loading && !list.error && list.entries.length === 0 && (
        <div className="wb-open__empty" data-testid="wb-open-empty">
          云端还没有保存过文件。在画布上画点东西后点右上角「保存」试试。
        </div>
      )}
      <div className="wb-open__list">
        {list.entries.map((entry, index) => (
          <CloudRow key={entry.remoteFileName} entry={entry} index={index} />
        ))}
      </div>
    </Modal>
  );
};

const CloudRow = ({
  entry,
  index,
}: {
  entry: CloudFileEntry;
  index: number;
}) => {
  const st = useWhiteboard();
  const isCurrent = !!st.doc.id && st.doc.id === entry.id;
  const meta = useMemo(() => {
    const parts = [formatBytes(entry.size)];
    if (entry.mtime) {
      parts.push(formatDateTime(entry.mtime));
    }
    parts.push(`ID ${entry.id}`);
    if (isCurrent) {
      parts.push("当前打开");
    }
    return parts.join(" · ");
  }, [entry.size, entry.mtime, entry.id, isCurrent]);

  return (
    <div
      className={`wb-open__row${isCurrent ? " is-current" : ""}`}
      data-testid={`wb-cloud-file-${index}`}
    >
      <button
        type="button"
        className="wb-open__pick"
        title={`打开 ${entry.name}`}
        data-testid={`wb-cloud-open-${index}`}
        onClick={() => WB.pickCloudEntry(entry)}
      >
        <span className="wb-open__name">{entry.name}</span>
        <span className="wb-open__meta">{meta}</span>
      </button>
      <button
        type="button"
        className="wb-open__del"
        title="删除云端文件"
        aria-label={`删除 ${entry.name}`}
        data-testid={`wb-cloud-delete-${index}`}
        onClick={() => WB.deleteCloudEntry(entry)}
      >
        删除
      </button>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 历史快照：预览 / 对比当前 / 恢复
// ---------------------------------------------------------------------------

interface DocSummary {
  pages: number;
  elements: number;
  texts: string[];
  mindmapNodes: number;
  mindmapLines: string[];
  notes: { title: string; emoji: string; chars: number; snippet: string }[];
  noteChars: number;
  aiNodes: number;
  aiEdges: number;
  aiImages: number;
  aiPrompts: string[];
}

function summarizeDoc(doc: any): DocSummary {
  const pages: any[] = Array.isArray(doc?.pages) ? doc.pages : [];
  const texts: string[] = [];
  const mindmapLines: string[] = [];
  const notes: DocSummary["notes"] = [];
  let elements = 0;
  let mindmapNodes = 0;
  let noteChars = 0;
  let aiNodes = 0;
  let aiEdges = 0;
  let aiImages = 0;
  const aiPrompts: string[] = [];
  const flatten = (v: any) =>
    String(v ?? "")
      .replace(/\s+/g, " ")
      .trim();
  for (const p of pages) {
    const els = Array.isArray(p?.elements) ? p.elements : [];
    for (const el of els) {
      if (!el || el.isDeleted || el.deleted) {
        continue;
      }
      elements++;
      if (el.type === "text" && typeof el.text === "string") {
        const t = flatten(el.text);
        if (t) {
          texts.push(t.length > 120 ? `${t.slice(0, 120)}…` : t);
        }
      }
    }
    const mm = p?.mindmap;
    if (mm && mm.nodes && typeof mm.nodes === "object") {
      mindmapNodes += Object.keys(mm.nodes).length;
      const guard = new Set<string>();
      const walk = (id: string, depth: number) => {
        const n = mm.nodes[id];
        if (!n || guard.has(id) || depth > 10 || mindmapLines.length >= 120) {
          return;
        }
        guard.add(id);
        const label = flatten(n.text) || "（空节点）";
        mindmapLines.push(`${"  ".repeat(Math.min(depth, 6))}${label}`);
        for (const c of Array.isArray(n.children) ? n.children : []) {
          walk(c, depth + 1);
        }
      };
      if (mm.rootId) {
        walk(mm.rootId, 0);
      }
    }
    const nb = p?.notebook;
    if (nb && Array.isArray(nb.notes)) {
      for (const n of nb.notes) {
        if (!n) {
          continue;
        }
        const md = String(n.markdown ?? "");
        const title = String(n.title ?? "").trim() || "未命名笔记";
        noteChars += md.length + (n.title ? String(n.title).length : 0);
        notes.push({
          title,
          emoji: String(n.emoji ?? "📝"),
          chars: md.length,
          snippet: flatten(md).slice(0, 80),
        });
      }
    }
    const ac = p?.aicanvas;
    if (ac && Array.isArray(ac.nodes)) {
      aiEdges += Array.isArray(ac.edges) ? ac.edges.length : 0;
      for (const n of ac.nodes) {
        if (!n) {
          continue;
        }
        aiNodes++;
        if (Array.isArray(n.images)) {
          aiImages += n.images.length;
        }
        const pt = flatten(n.prompt);
        if (pt && aiPrompts.length < 80) {
          aiPrompts.push(pt.length > 120 ? `${pt.slice(0, 120)}…` : pt);
        }
      }
    }
  }
  return {
    pages: pages.length,
    elements,
    texts,
    mindmapNodes,
    mindmapLines,
    notes,
    noteChars,
    aiNodes,
    aiEdges,
    aiImages,
    aiPrompts,
  };
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

const SnapshotPreviewBody = ({
  snap,
  current,
}: {
  snap: DocSnapshot;
  current: DocSummary;
}) => {
  const sum = useMemo(() => summarizeDoc(snap.doc), [snap.doc]);
  const dEl = sum.elements - current.elements;
  const dMm = sum.mindmapNodes - current.mindmapNodes;
  const dNotes = sum.notes.length - current.notes.length;
  const dChars = sum.noteChars - current.noteChars;
  const dAiNodes = sum.aiNodes - current.aiNodes;
  const dAiImages = sum.aiImages - current.aiImages;
  return (
    <div
      className="wb-hpreview"
      data-testid="wb-history-preview-panel"
      data-snapshot-id={snap.id}
    >
      <div className="wb-hpreview__head">
        <span className="wb-hpreview__title">
          快照预览 · {formatFullTime(snap.savedAt)} · {snap.name}
        </span>
        <span className="wb-hpreview__kinds">
          {sum.pages} 页 · {sum.elements} 图元 · 脑图 {sum.mindmapNodes} 节点 · 笔记{" "}
          {sum.notes.length} 篇 · AI 画板 {sum.aiNodes} 节点 / {sum.aiImages} 图
        </span>
      </div>
      <div
        className="wb-hpreview__diff"
        data-testid="wb-history-diff"
        data-d-elements={dEl}
        data-d-mindmap={dMm}
        data-d-notes={dNotes}
        data-d-chars={dChars}
        data-d-ainodes={dAiNodes}
        data-d-aiimages={dAiImages}
      >
        与当前相比：图元 {signed(dEl)} · 脑图节点 {signed(dMm)} · 笔记篇数{" "}
        {signed(dNotes)} · 笔记字数 {signed(dChars)} · AI 画板节点{" "}
        {signed(dAiNodes)} · AI 生图 {signed(dAiImages)}
      </div>
      <div className="wb-hpreview__sections">
        <section className="wb-hpreview__sec">
          <h4 className="wb-hpreview__sec-title">
            白板文字（{sum.texts.length}）
          </h4>
          {sum.texts.length === 0 ? (
            <div className="wb-hpreview__none">该快照没有文字图元</div>
          ) : (
            <ul className="wb-hpreview__list">
              {sum.texts.slice(0, 30).map((t, i) => (
                <li key={i} data-testid="wb-history-preview-text">
                  {t}
                </li>
              ))}
              {sum.texts.length > 30 && (
                <li className="wb-hpreview__more">
                  … 另有 {sum.texts.length - 30} 段文字
                </li>
              )}
            </ul>
          )}
        </section>
        <section className="wb-hpreview__sec">
          <h4 className="wb-hpreview__sec-title">
            思维脑图（{sum.mindmapNodes} 节点）
          </h4>
          {sum.mindmapLines.length === 0 ? (
            <div className="wb-hpreview__none">该快照没有脑图内容</div>
          ) : (
            <pre
              className="wb-hpreview__mindmap"
              data-testid="wb-history-preview-mindmap"
            >
              {sum.mindmapLines.join("\n")}
            </pre>
          )}
        </section>
        <section className="wb-hpreview__sec">
          <h4 className="wb-hpreview__sec-title">
            笔记（{sum.notes.length} 篇 · {sum.noteChars} 字）
          </h4>
          {sum.notes.length === 0 ? (
            <div className="wb-hpreview__none">该快照没有笔记</div>
          ) : (
            <ul className="wb-hpreview__list">
              {sum.notes.slice(0, 20).map((n, i) => (
                <li key={i} data-testid="wb-history-preview-note">
                  <span className="wb-hpreview__note-title">
                    {n.emoji} {n.title}
                  </span>
                  <span className="wb-hpreview__note-meta">
                    {n.chars} 字{n.snippet ? ` · ${n.snippet}` : ""}
                  </span>
                </li>
              ))}
              {sum.notes.length > 20 && (
                <li className="wb-hpreview__more">
                  … 另有 {sum.notes.length - 20} 篇笔记
                </li>
              )}
            </ul>
          )}
        </section>
        <section className="wb-hpreview__sec">
          <h4 className="wb-hpreview__sec-title">
            AI 画板（{sum.aiNodes} 节点 · {sum.aiImages} 张图 · {sum.aiEdges} 条连线）
          </h4>
          {sum.aiPrompts.length === 0 ? (
            <div className="wb-hpreview__none">该快照没有 AI 画板内容</div>
          ) : (
            <ul className="wb-hpreview__list">
              {sum.aiPrompts.slice(0, 30).map((t, i) => (
                <li key={i} data-testid="wb-history-preview-aicanvas">
                  {t}
                </li>
              ))}
              {sum.aiPrompts.length > 30 && (
                <li className="wb-hpreview__more">
                  … 另有 {sum.aiPrompts.length - 30} 个节点
                </li>
              )}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};

const HistoryDialog = () => {
  const st = useWhiteboard();
  const h = st.history;
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewSnap, setPreviewSnap] = useState<DocSnapshot | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    void WB.loadHistory();
  }, []);

  useEffect(() => {
    if (!previewId || !st.doc.id) {
      setPreviewSnap(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    setPreviewSnap(null);
    getSnapshot(st.doc.id, previewId)
      .then((snap) => {
        if (cancelled) {
          return;
        }
        if (!snap) {
          setPreviewError("快照内容不存在（可能已被新的保存清理）");
        } else {
          setPreviewSnap(snap);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setPreviewError(String(error?.message || error));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPreviewLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [previewId, st.doc.id]);

  const currentSummary = useMemo(() => summarizeDoc(st.doc), [st.doc]);

  return (
    <Modal
      title="历史快照（最近 30 个）"
      testid="wb-history-dialog"
      width={640}
      onClose={() => WB.openDialog(null)}
    >
      <div className="wb-open__bar">
        <span className="wb-open__hint">
          {st.doc.id
            ? "每次保存到云端（手动 / 自动保存，内容有变化时）都会生成一个快照，最多保留最近 30 个，保存在本机浏览器；可预览快照内容、对比当前版本并恢复。"
            : "当前文件还没有保存到云端；保存后会自动生成第 1 个快照。"}
        </span>
        <button
          type="button"
          className="wb-btn"
          data-testid="wb-history-refresh"
          disabled={h.loading}
          onClick={() => void WB.loadHistory()}
        >
          {h.loading ? "读取中…" : "刷新"}
        </button>
      </div>
      {h.error && (
        <div className="wb-open__error" data-testid="wb-history-error">
          {h.error}
        </div>
      )}
      {h.loading && h.entries.length === 0 && (
        <div className="wb-open__empty">正在读取快照…</div>
      )}
      {!h.loading && h.entries.length === 0 && (
        <div className="wb-open__empty" data-testid="wb-history-empty">
          还没有快照。点击右上角「保存」或等待自动保存后会自动记录。
        </div>
      )}
      <div className="wb-history__list" data-testid="wb-history-list">
        {h.entries.map((entry, index) => {
          const metaParts = [
            entry.name,
            `${entry.pages} 页`,
            `${entry.elements} 个图元`,
          ];
          if (entry.mindmapNodes > 0) {
            metaParts.push(`脑图 ${entry.mindmapNodes} 节点`);
          }
          if (entry.notes > 0) {
            metaParts.push(`笔记 ${entry.notes} 篇 / ${entry.noteChars} 字`);
          }
          if (entry.aiNodes > 0) {
            metaParts.push(`AI 画板 ${entry.aiNodes} 节点 / ${entry.aiImages} 图`);
          }
          metaParts.push(formatBytes(entry.size));
          const isPreview = previewId === entry.id;
          return (
            <div className="wb-history__item" key={entry.id}>
              <div
                className="wb-history__row"
                data-testid={`wb-history-row-${index}`}
                data-snapshot-id={entry.id}
                data-saved-at={entry.savedAt}
              >
                <div className="wb-history__info">
                  <span
                    className="wb-history__time"
                    data-testid={`wb-history-time-${index}`}
                  >
                    {index === 0 ? "最新 · " : ""}
                    {formatFullTime(entry.savedAt)}
                  </span>
                  <span className="wb-history__meta">
                    {metaParts.join(" · ")}
                  </span>
                </div>
                <button
                  type="button"
                  className={`wb-btn wb-history__preview${
                    isPreview ? " is-active" : ""
                  }`}
                  data-testid={`wb-history-preview-${index}`}
                  title="预览这个快照里的白板文字、脑图与笔记，并对比当前版本"
                  aria-expanded={isPreview}
                  onClick={() =>
                    setPreviewId(isPreview ? null : entry.id)
                  }
                >
                  {isPreview ? "收起" : "预览"}
                </button>
                <button
                  type="button"
                  className="wb-btn wb-history__restore"
                  data-testid={`wb-history-restore-${index}`}
                  title="恢复这个快照的内容（恢复后标记为未保存，可再保存）"
                  onClick={() => void WB.restoreSnapshot(entry.id)}
                >
                  恢复
                </button>
              </div>
              {isPreview && (
                <div className="wb-history__preview-slot">
                  {previewLoading && (
                    <div
                      className="wb-hpreview wb-hpreview--state"
                      data-testid="wb-history-preview-loading"
                    >
                      正在读取快照内容…
                    </div>
                  )}
                  {previewError && (
                    <div
                      className="wb-hpreview wb-hpreview--state wb-hpreview--error"
                      data-testid="wb-history-preview-error"
                    >
                      {previewError}
                    </div>
                  )}
                  {previewSnap && previewSnap.id === entry.id && (
                    <>
                      <SnapshotPreviewBody
                        snap={previewSnap}
                        current={currentSummary}
                      />
                      <div className="wb-hpreview__actions">
                        <button
                          type="button"
                          className="wb-btn"
                          data-testid="wb-history-preview-close"
                          onClick={() => setPreviewId(null)}
                        >
                          关闭预览
                        </button>
                        <button
                          type="button"
                          className="wb-btn wb-btn--primary"
                          data-testid={`wb-history-preview-restore-${index}`}
                          onClick={() => void WB.restoreSnapshot(entry.id)}
                        >
                          恢复此版本
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Modal>
  );
};

const SaveAsDialog = () => {
  const st = useWhiteboard();
  const [name, setName] = useState(
    st.doc.name === "未命名白板" ? "" : st.doc.name,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, []);

  const submit = () => {
    const value = name.trim();
    if (!value) {
      WB.showToast("请输入文件名", "info");
      inputRef.current?.focus();
      return;
    }
    WB.submitSaveAs(value);
  };

  return (
    <Modal
      title="保存到云端"
      testid="wb-saveas-dialog"
      width={420}
      onClose={() => WB.openDialog(null)}
    >
      <label className="wb-field">
        <span className="wb-field__label">文件名</span>
        <input
          ref={inputRef}
          className="wb-input"
          data-testid="wb-saveas-input"
          value={name}
          placeholder="未命名白板"
          maxLength={60}
          spellCheck={false}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              submit();
            }
          }}
        />
      </label>
      <p className="wb-field__hint">
        保存后会生成一个新的云端文件，之后可在「文件 → 打开云端文件」中打开。
      </p>
      <div className="wb-modal__actions">
        <button
          type="button"
          className="wb-btn"
          onClick={() => WB.openDialog(null)}
        >
          取消
        </button>
        <button
          type="button"
          className="wb-btn wb-btn--primary"
          data-testid="wb-saveas-confirm"
          onClick={submit}
        >
          保存
        </button>
      </div>
    </Modal>
  );
};

// ---------------------------------------------------------------------------
// 云端备份：WebDAV / 微软云盘 OneDrive / 谷歌云盘 Google Drive
// ---------------------------------------------------------------------------

const Toggle = ({
  checked,
  onChange,
  testid,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  testid: string;
  label: string;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    title={checked ? "已启用" : "未启用"}
    className={`wb-switch${checked ? " is-on" : ""}`}
    data-testid={testid}
    onClick={() => onChange(!checked)}
  >
    <span className="wb-switch__thumb" aria-hidden="true" />
  </button>
);

const BackupStatus = ({ id }: { id: Backup.BackupProviderId }) => {
  const st = useWhiteboard();
  const s = st.backup.status[id];
  const cfg = st.backup.config;
  let kind: "idle" | "syncing" | "ok" | "error" = "idle";
  let text = "未启用";
  if (s.syncing) {
    kind = "syncing";
    text = "正在备份…";
  } else if (s.error) {
    kind = "error";
    text = `备份失败：${s.error}`;
  } else if (s.ok && s.lastSyncAt) {
    kind = "ok";
    const account = id === "webdav" ? null : st.backup.tokens[id]?.account;
    text = `已备份 ${formatDateTime(s.lastSyncAt)}${
      account ? ` · ${account}` : ""
    }`;
  } else if (id === "webdav") {
    if (cfg.webdav.enabled) {
      text = cfg.webdav.url.trim()
        ? "已启用，等待下次保存或点击「立即备份」"
        : "已启用，请先填写 WebDAV 目录地址";
    }
  } else {
    const token = st.backup.tokens[id];
    if (token?.accessToken) {
      text = `已授权${token.account ? ` · ${token.account}` : ""}`;
    } else if (cfg[id].enabled) {
      text = "已启用，尚未授权";
    }
  }
  return (
    <span
      className={`wb-backup__status is-${kind}`}
      data-testid={`wb-backup-status-${id}`}
      data-state={kind}
      title={s.error || undefined}
    >
      <span className="wb-backup__dot" aria-hidden="true" />
      {text}
    </span>
  );
};

const OAuthBackupCard = ({
  id,
  title,
  badge,
  desc,
}: {
  id: Backup.OAuthBackupProviderId;
  title: string;
  badge: string;
  desc: React.ReactNode;
}) => {
  const st = useWhiteboard();
  const cfg = st.backup.config;
  const app = cfg[id];
  const token = st.backup.tokens[id];
  const connected = !!token?.accessToken;
  const redirectUri = Backup.getOAuthRedirectUri();

  const setApp = (
    patch: Partial<{ enabled: boolean; clientId: string; clientSecret: string }>,
  ) => {
    WB.updateBackupConfig((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch },
    }));
  };

  const copyRedirect = () => {
    void (async () => {
      try {
        await navigator.clipboard.writeText(redirectUri);
        WB.showToast("已复制授权回调地址", "success");
      } catch {
        WB.showToast("复制失败，请手动选中复制", "error");
      }
    })();
  };

  const onToggle = (next: boolean) => {
    setApp({ enabled: next });
    if (next && !connected) {
      void WB.connectBackupProvider(id);
    }
  };

  return (
    <section className="wb-backup__card" data-testid={`wb-backup-${id}`}>
      <header className="wb-backup__head">
        <div className="wb-backup__title-wrap">
          <span className={`wb-backup__badge wb-backup__badge--${id}`}>
            {badge}
          </span>
          <div>
            <h3 className="wb-backup__name">{title}</h3>
            <p className="wb-backup__desc">{desc}</p>
          </div>
        </div>
        <Toggle
          checked={app.enabled}
          onChange={onToggle}
          testid={`wb-backup-${id}-enabled`}
          label={`启用${title}`}
        />
      </header>
      <div className="wb-backup__grid">
        <label className="wb-field">
          <span className="wb-field__label">Client ID（应用 / 客户端 ID）</span>
          <input
            className="wb-input"
            data-testid={`wb-backup-${id}-client-id`}
            value={app.clientId}
            spellCheck={false}
            autoComplete="off"
            placeholder={
              id === "onedrive"
                ? "Azure 应用注册里的「应用程序(客户端) ID」"
                : "Google Cloud OAuth 客户端 ID（xxx.apps.googleusercontent.com）"
            }
            onChange={(event) => setApp({ clientId: event.target.value })}
          />
        </label>
        {id === "gdrive" && (
          <label className="wb-field">
            <span className="wb-field__label">客户端密钥（Web 应用类型必填）</span>
            <input
              className="wb-input"
              type="password"
              data-testid="wb-backup-gdrive-client-secret"
              value={cfg.gdrive.clientSecret}
              spellCheck={false}
              autoComplete="off"
              placeholder="GOCSPX-…"
              onChange={(event) =>
                setApp({ clientSecret: event.target.value })
              }
            />
          </label>
        )}
        <div className="wb-field wb-backup__wide">
          <span className="wb-field__label">
            授权回调地址（填到
            {id === "onedrive"
              ? " Azure 应用的「重定向 URI」"
              : " Google OAuth 客户端的「已获授权的重定向 URI」"}
            ）
          </span>
          <div className="wb-backup__uri">
            <code data-testid={`wb-backup-${id}-redirect`}>{redirectUri}</code>
            <button
              type="button"
              className="wb-btn"
              data-testid={`wb-backup-${id}-copy-redirect`}
              onClick={copyRedirect}
            >
              复制
            </button>
          </div>
        </div>
      </div>
      <footer className="wb-backup__foot">
        <BackupStatus id={id} />
        <div className="wb-backup__foot-actions">
          {connected ? (
            <>
              <button
                type="button"
                className="wb-btn"
                data-testid={`wb-backup-${id}-connect`}
                onClick={() => void WB.connectBackupProvider(id)}
              >
                重新授权
              </button>
              <button
                type="button"
                className="wb-btn"
                data-testid={`wb-backup-${id}-disconnect`}
                onClick={() => WB.disconnectBackupProvider(id)}
              >
                断开
              </button>
            </>
          ) : (
            <button
              type="button"
              className="wb-btn wb-btn--primary"
              data-testid={`wb-backup-${id}-connect`}
              onClick={() => void WB.connectBackupProvider(id)}
            >
              {id === "onedrive" ? "连接 OneDrive" : "连接 Google Drive"}
            </button>
          )}
        </div>
      </footer>
    </section>
  );
};

const BackupDialog = () => {
  const st = useWhiteboard();
  const cfg = st.backup.config;
  const enabledCount = WB.getEnabledBackupProviders().length;

  const setWebdav = (patch: Partial<Backup.WebDavConfig>) => {
    WB.updateBackupConfig((prev) => ({
      ...prev,
      webdav: { ...prev.webdav, ...patch },
    }));
  };

  return (
    <Modal
      title="云端备份"
      testid="wb-backup-dialog"
      width={640}
      onClose={() => WB.openDialog(null)}
    >
      <div className="wb-backup">
        <p className="wb-backup__intro">
          每次保存到云端（含每 30 秒自动保存）成功后，会同时把同一份白板文件镜像备份到下面已启用的目标。
          备份配置和授权令牌只保存在当前浏览器里，不会上传到本机以外的服务器。
        </p>

        <section className="wb-backup__card" data-testid="wb-backup-webdav">
          <header className="wb-backup__head">
            <div className="wb-backup__title-wrap">
              <span className="wb-backup__badge wb-backup__badge--webdav">
                DA
              </span>
              <div>
                <h3 className="wb-backup__name">WebDAV 备份</h3>
                <p className="wb-backup__desc">
                  Nextcloud、坚果云、群晖等支持 WebDAV 的网盘：文件以「文件名.id.json」写入你填写的目录。
                </p>
              </div>
            </div>
            <Toggle
              checked={cfg.webdav.enabled}
              onChange={(next) => setWebdav({ enabled: next })}
              testid="wb-backup-webdav-enabled"
              label="启用 WebDAV 备份"
            />
          </header>
          <div className="wb-backup__grid">
            <label className="wb-field wb-backup__wide">
              <span className="wb-field__label">WebDAV 目录地址</span>
              <input
                className="wb-input"
                data-testid="wb-backup-webdav-url"
                value={cfg.webdav.url}
                spellCheck={false}
                autoComplete="off"
                placeholder="https://dav.example.com/remote.php/dav/files/me/whiteboard/"
                onChange={(event) => setWebdav({ url: event.target.value })}
              />
            </label>
            <label className="wb-field">
              <span className="wb-field__label">用户名</span>
              <input
                className="wb-input"
                data-testid="wb-backup-webdav-username"
                value={cfg.webdav.username}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) =>
                  setWebdav({ username: event.target.value })
                }
              />
            </label>
            <label className="wb-field">
              <span className="wb-field__label">密码 / 应用密码</span>
              <input
                className="wb-input"
                type="password"
                data-testid="wb-backup-webdav-password"
                value={cfg.webdav.password}
                autoComplete="new-password"
                onChange={(event) =>
                  setWebdav({ password: event.target.value })
                }
              />
            </label>
          </div>
          <footer className="wb-backup__foot">
            <BackupStatus id="webdav" />
            <div className="wb-backup__foot-actions">
              <button
                type="button"
                className="wb-btn"
                data-testid="wb-backup-webdav-test"
                onClick={() => void WB.testWebdavBackup()}
              >
                测试连接
              </button>
            </div>
          </footer>
        </section>

        <OAuthBackupCard
          id="onedrive"
          title="微软云盘 OneDrive 备份"
          badge="OD"
          desc="通过 Microsoft Graph 备份到 OneDrive 的「应用专属目录」（Apps/应用名）。需要在 Azure 应用注册里添加「单页应用程序」平台并把下面的回调地址填进「重定向 URI」。"
        />

        <OAuthBackupCard
          id="gdrive"
          title="谷歌云盘 Google Drive 备份"
          badge="GD"
          desc="通过 Google Drive API 备份到应用创建的 JSON 文件（drive.file 权限，只能看到本应用自己建的文件）。需要在 Google Cloud 创建 OAuth「Web 应用」客户端，并启用 Google Drive API。"
        />

        <div className="wb-backup__actions">
          <span className="wb-backup__hint" data-testid="wb-backup-summary">
            {enabledCount
              ? `已启用 ${enabledCount} 个备份目标 · 保存到云端后自动备份`
              : "尚未启用任何备份目标"}
          </span>
          <button
            type="button"
            className="wb-btn wb-btn--primary"
            data-testid="wb-backup-now"
            onClick={() => WB.backupNow()}
          >
            立即备份
          </button>
        </div>

        <p className="wb-backup__note">
          提示：WebDAV 与云盘接口都由浏览器直接请求，目标服务需要允许跨域（CORS）；
          OneDrive / Google Drive 首次「连接」会跳转到微软 / 谷歌授权页，同意后自动回到本页并立即备份当前白板。
        </p>
      </div>
    </Modal>
  );
};

const HelpDialog = () => (
  <Modal
    title="使用说明"
    testid="wb-help-dialog"
    width={520}
    onClose={() => WB.openDialog(null)}
  >
    <div className="wb-help">
      <h3>文件与云端保存</h3>
      <ul>
        <li>
          画布内容会实时暂存在本机浏览器（本地草稿）。有改动时
          <b>每 30 秒自动保存到云端</b>（右上角状态显示「未保存 / 保存中… / 已保存
          HH:MM」），也可以随时点右上角<b>「保存」</b>或按 <code>Ctrl+S</code> 立即保存。
        </li>
        <li>
          新白板在 30 秒自动保存时会按当前文件名生成云端文件；下次打开页面时会
          <b>自动恢复上次未保存的内容</b>。
        </li>
        <li>
          直接点顶部中间的文件名即可修改；已保存的文件改名后再次保存会同步更新云端文件名。
        </li>
        <li>
          「文件 → 另存为」会复制成新的云端文件，原文件保持不变；「文件 → 打开云端文件」可查看、打开或删除云端文件。
        </li>
      </ul>
      <h3>云端备份（WebDAV / 微软云盘 / 谷歌云盘）</h3>
      <ul>
        <li>
          在「设置 → 云端备份」或「文件 → 备份与同步…」里可以启用 WebDAV、OneDrive、Google Drive
          备份；每次云端保存成功后会自动把同一份白板文件再备份一份到已启用的目标。
        </li>
        <li>
          WebDAV 填写支持跨域（CORS）的目录地址与账号密码即可；OneDrive / Google Drive
          需要填写你自己申请的 OAuth Client ID（填写回调地址后点「连接」完成授权）。
        </li>
      </ul>
      <h3>编辑菜单</h3>
      <ul>
        <li>
          顶部「编辑」菜单提供：<b>上一步</b>（<code>Ctrl+Z</code>）、<b>重做</b>（<code>Ctrl+Shift+Z</code>）、
          <b>剪切</b>（<code>Ctrl+X</code>）、<b>复制</b>（<code>Ctrl+C</code>）、<b>粘贴</b>（<code>Ctrl+V</code>）、
          <b>复制一份</b>（<code>Ctrl+D</code>）、<b>全选</b>（<code>Ctrl+A</code>）、
          <b>清除所选</b>（<code>Delete</code>）与<b>清除画布…</b>（带确认）。
        </li>
        <li>未选中图形时，剪切 / 复制 / 复制一份 / 清除所选会自动置灰；撤销栈为空时「上一步」也会置灰。</li>
      </ul>
      <h3>思维脑图模式</h3>
      <ul>
        <li>
          顶部右侧的「白板 / 脑图 / 笔记 / AI 画板」开关切换工作模式；四种模式的数据存在同一页面的同一份文件里（云端 / 草稿 / 备份），随时切回不会丢失。
        </li>
        <li>
          键盘：<code>Tab</code> 添加子主题、<code>Enter</code> 添加同级主题（中心主题按 Enter 添加子主题）、
          <code>F2</code> / 空格编辑文字（<code>Shift+Enter</code> 换行、<code>Esc</code> 取消）、
          <code>Delete</code> 删除、方向键在主题之间移动、<code>Ctrl+Z / Ctrl+Shift+Z</code> 撤销重做。
        </li>
        <li>
          鼠标：双击主题编辑文字；按住主题拖到另一个主题上可调整层级（把它变成对方的子主题）；
          点主题边缘的圆点收起 / 展开分支；拖拽空白处平移，滚轮平移，<code>Ctrl+滚轮</code> 缩放。
        </li>
        <li>
          顶栏菜单栏上可切换结构：思维导图（左右发散）/ 逻辑图（向右）/ 组织图（向下）；选中分支后可在右上角换整条分支的颜色。
        </li>
      </ul>
      <h3>笔记本模式</h3>
      <ul>
        <li>
          专为文字笔记设计：左侧是「文档」列表，像笔记软件一样按分组整理多篇笔记——点右上角 <b>＋</b> 新建笔记、<b>📁＋</b>
          新建分组；点分组可折叠 / 展开，点击笔记即可在右侧切换；悬停可重命名 / 复制 / 删除（删除前会弹出确认，删除分组时里面的笔记会保留到顶层）。
        </li>
        <li>
          右侧是当前笔记：标题左边的大图标可换成任意 Emoji，上方输入标题，正文用 Markdown 书写；顶栏菜单栏上有「编辑 / 预览」两个视图按钮，预览里可以直接勾选待做清单。
        </li>
        <li>
          Emoji：点工具栏的 <b>😀</b> 选择表情插入到光标处；点侧栏或标题旁的图标可把选中的 Emoji 设为笔记 / 分组的图标；也可以直接用系统输入法输入 Emoji。
        </li>
        <li>
          支持标题（<code>#</code> ~ <code>####</code>）、<b>加粗</b>（<code>**文字**</code> 或 <code>Ctrl+B</code>）、
          <i>斜体</i>（<code>*文字*</code> 或 <code>Ctrl+I</code>）、<s>删除线</s>（<code>~~文字~~</code>）、
          行内代码（<code>`代码`</code>）、链接（<code>[文字](https://…)</code>）、引用（<code>&gt; 引用</code>）、
          代码块（<code>```</code>）、分割线（<code>---</code>）。
        </li>
        <li>
          列表：无序列表（<code>- </code>）、有序列表（<code>1. </code>，回车自动递增）、缩进子列表（<code>Tab</code> 或两个空格）；
          在列表项末尾回车会自动续写下一项，空项再回车即可退出列表。
        </li>
        <li>
          待做清单：用 <code>- [ ] 事项</code> 书写，预览里直接点复选框即可勾选 / 取消并回写到正文；顶部会实时显示待办完成进度。
        </li>
        <li>
          工具栏提供格式按钮与「模板」下拉（待做清单 / 会议纪要 / 周计划 / 读书笔记）；空笔记时也会在页面中间给出模板卡片。
          分组、笔记、图标与内容都会自动保存到当前页面的笔记本数据里，切到白板 / 脑图 / AI 画板再回来仍在，四种模式随同一个文件保存。
        </li>
      </ul>
      <h3>四种模式（同一文件共存）</h3>
      <ul>
        <li>
          每个白板文件只对应一个工作区，里面可以<b>同时</b>保存<b>白板画布、思维脑图、笔记本和 AI 画板</b>四份内容，互不覆盖、互不影响。
        </li>
        <li>
          用顶栏右侧的「<b>白板 / 脑图 / 笔记 / AI 画板</b>」切换器随时切换查看，切换只改变当前视图，不会清空另外三种内容；四份内容随同一个文件一起保存到云端。
        </li>
        <li>
          点击顶栏中间的文件名可直接修改文件名称；修改画布、脑图、笔记或 AI 画板后点「保存」（<code>Ctrl+S</code>）或等待 30 秒自动保存到云端。
        </li>
      </ul>
      <h3>AI 生成与 AI 设置</h3>
      <ul>
        <li>
          顶栏右侧的「<b>AI 生成</b>」按钮点击后从最右侧滑出 AI 面板，并<b>按当前模式自动适配</b>：白板模式生成白板图形（流程图 / 架构图 / 时序图等）、脑图模式生成思维脑图（思维导图 / 逻辑图 / 组织图）、笔记模式生成或改写笔记、AI 画板模式创建生图节点并自动开始生成；再点一次按钮或面板右上角 × 可关闭。
        </li>
        <li>
          AI 设置已整合进「<b>设置</b>」菜单右侧的 AI 区域：「AI 设置…」（模型与 API：文本模型、生图模型、模型列表、连接测试与保存）、「MCP / CLI 接入…」（MCP 配置、wb CLI、OpenAPI、访问令牌）与「文档与 Skills」。
        </li>
      </ul>
      <h3>AI 画板模式</h3>
      <ul>
        <li>
          在画板上按节点生成图片：输入提示词、选择模型 / 比例 / 数量后点「生成」，生成结果作为卡片节点保存在同一工作区里，可拖动、缩放、复制、删除、保存到本地，或作为参考图继续改图。
        </li>
        <li>
          内置提示词库（摄影写真、插画绘本、海报设计、产品电商、建筑空间、3D 渲染、国风水墨、科幻概念、头像图标等分类），点选即可填入提示词。
        </li>
        <li>
          支持 AI 画板助手对话：用自然语言描述想画的画面，由模型生成图片节点并自动摆放到画布空位。
        </li>
      </ul>
      <h3>笔记 AI 写作（文生笔记）</h3>
      <ul>
        <li>
          笔记模式下点击工具栏的「AI 写作」按钮即可打开右侧 AI 写作面板（也可点顶栏右侧「AI 生成」在面板中新建 / 改写 / 润色笔记）。
        </li>
        <li>
          内置 9 个任务：文生笔记、生成大纲、续写、润色、扩写、总结摘要、提取待办、翻译、自由提问；在编辑区选中文字时只处理选中部分，否则处理整篇笔记。
        </li>
        <li>
          生成结果可「存入新笔记 / 追加到文末 / 插入到光标处 / 替换选中 / 复制」；刷新后保留面板开关与上次使用的任务。
        </li>
      </ul>
      <h3>快捷键</h3>
      <ul>
        <li>
          <code>Ctrl+S</code> 保存到云端
        </li>
      </ul>
    </div>
  </Modal>
);

const ConfirmDialog = () => {
  const st = useWhiteboard();
  const confirm = st.confirm;
  if (!confirm) {
    return null;
  }
  return (
    <Modal
      title={confirm.title}
      testid="wb-confirm-dialog"
      width={420}
      onClose={() => WB.resolveConfirm(false)}
    >
      <p className="wb-confirm__message">{confirm.message}</p>
      <div className="wb-modal__actions">
        <button
          type="button"
          className="wb-btn"
          data-testid="wb-confirm-cancel"
          onClick={() => WB.resolveConfirm(false)}
        >
          取消
        </button>
        <button
          type="button"
          className={`wb-btn ${
            confirm.danger ? "wb-btn--danger" : "wb-btn--primary"
          }`}
          data-testid="wb-confirm-ok"
          onClick={() => WB.resolveConfirm(true)}
        >
          {confirm.confirmLabel || "确定"}
        </button>
      </div>
    </Modal>
  );
};

const Toast = () => {
  const st = useWhiteboard();
  if (!st.toast) {
    return null;
  }
  return (
    <div
      className={`wb-toast wb-toast--${st.toast.kind}`}
      role="status"
      data-testid="wb-toast"
    >
      {st.toast.message}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 组合导出
// ---------------------------------------------------------------------------

export const WhiteboardChrome = () => {
  const st = useWhiteboard();

  // Ctrl+S / Cmd+S 保存
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        key === "k"
      ) {
        event.preventDefault();
        event.stopPropagation();
        WB.togglePalette();
        return;
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        key === "s"
      ) {
        event.preventDefault();
        event.stopPropagation();
        WB.requestSave();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className="wb-chrome">
      <TopBar />
      {st.dialog?.type === "open" && <OpenCloudDialog />}
      {st.dialog?.type === "saveAs" && <SaveAsDialog />}
      {st.dialog?.type === "backup" && <BackupDialog />}
      {st.dialog?.type === "history" && <HistoryDialog />}
      {st.dialog?.type === "help" && <HelpDialog />}
      <AiRoot />
      <CommandPalette />
      <ConfirmDialog />
      <Toast />
    </div>
  );
};
