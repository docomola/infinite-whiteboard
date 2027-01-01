/**
 * 顶部菜单与 Excalidraw 编辑器原生能力之间的桥。
 *
 * WhiteboardChrome 在 <Excalidraw> 外层渲染，拿不到编辑器上下文；由
 * MenuBridge（挂在 <Excalidraw> children 内）把原生 action、主题、语言、
 * 偏好开关等汇总后注册到这里，TopBar 的菜单再统一调用。
 */

import { useSyncExternalStore } from "react";

import type { Theme } from "@excalidraw/element/types";

export interface NativeLanguage {
  code: string;
  label: string;
}

export interface NativeMenus {
  // ---- 文件 ----
  loadLocalFile: () => void;
  saveLocalFile: () => void;
  exportImage: () => void;

  // ---- 编辑 ----
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  hasSelection: boolean;
  canSelectAll: boolean;
  cut: () => void;
  copy: () => void;
  paste: () => void;
  duplicateSelection: () => void;
  selectAll: () => void;
  deleteSelected: () => void;

  // ---- 视图 ----
  openCommandPalette: () => void;
  toggleSearchMenu: () => void;
  openShortcuts: () => void;
  /** 是否可执行重置画布（没有内容时为 false） */
  canResetCanvas: boolean;
  resetCanvas: () => void;
  toggleVisualDebug: (() => void) | null;

  // ---- 协作 ----
  collabEnabled: boolean;
  openCollab: () => void;
  /** 打开「分享」对话框（原画布右上角分享按钮） */
  openShare: () => void;

  // ---- 外观 / 语言 / 画布 ----
  appTheme: Theme | "system";
  setAppTheme: (theme: Theme | "system") => void;
  langCode: string;
  setLangCode: (code: string) => void;
  languages: readonly NativeLanguage[];
  viewBackgroundColor: string;
  setViewBackgroundColor: (color: string) => void;

  // ---- 首选项：框选模式 / 输入设备 ----
  boxSelectionMode: "contain" | "overlap";
  setBoxSelectionMode: (mode: "contain" | "overlap") => void;
  inputDevice: "mouse" | "trackpad";
  setInputDevice: (device: "mouse" | "trackpad") => void;

  // ---- 首选项：开关 ----
  toolLock: boolean;
  toggleToolLock: () => void;
  snapMode: boolean;
  toggleSnapMode: () => void;
  gridMode: boolean;
  toggleGridMode: () => void;
  zenMode: boolean;
  toggleZenMode: () => void;
  viewMode: boolean;
  toggleViewMode: () => void;
  minimap: boolean;
  toggleMinimap: () => void;
  statsOpen: boolean;
  toggleStats: () => void;
  arrowBinding: boolean;
  toggleArrowBinding: () => void;
  midpointSnapping: boolean;
  toggleMidpointSnapping: () => void;
  showHints: boolean;
  toggleShowHints: () => void;
}

let current: NativeMenus | null = null;
const listeners = new Set<() => void>();

export function registerNativeMenus(next: NativeMenus | null) {
  current = next;
  listeners.forEach((listener) => listener());
}

function subscribeNativeMenus(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getNativeMenus(): NativeMenus | null {
  return current;
}

export function useNativeMenus(): NativeMenus | null {
  return useSyncExternalStore(
    subscribeNativeMenus,
    getNativeMenus,
    getNativeMenus,
  );
}
