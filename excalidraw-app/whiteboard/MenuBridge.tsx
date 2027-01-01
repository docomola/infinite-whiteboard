import { useEffect, useMemo } from "react";

import { Emitter, isDevEnv } from "@excalidraw/common";
import { HistoryChangedEvent } from "@excalidraw/history";
import {
  actionClearCanvas,
  actionDeleteSelected,
  actionDuplicateSelection,
  actionLoadScene,
  actionSaveToActiveFile,
  actionSelectAll,
  actionShortcuts,
  actionToggleArrowBinding,
  actionToggleGridMode,
  actionToggleMidpointSnapping,
  actionToggleMinimap,
  actionToggleObjectsSnapMode,
  actionToggleSearchMenu,
  actionToggleShowHints,
  actionToggleStats,
  actionToggleZenMode,
} from "@excalidraw/excalidraw/actions/index";
import {
  actionCopy,
  actionCut,
  actionPaste,
} from "@excalidraw/excalidraw/actions/actionClipboard";
import { actionToggleViewMode } from "@excalidraw/excalidraw/actions/actionToggleViewMode";
import { activeConfirmDialogAtom } from "@excalidraw/excalidraw/components/ActiveConfirmDialog";
import {
  useApp,
  useExcalidrawActionManager,
  useExcalidrawAppState,
  useExcalidrawSetAppState,
} from "@excalidraw/excalidraw/components/App.context";
import { resolveInputDevice } from "@excalidraw/excalidraw/appState";
import { editorJotaiStore } from "@excalidraw/excalidraw/editor-jotai";
import { useEmitter } from "@excalidraw/excalidraw/hooks/useEmitter";
import { languages } from "@excalidraw/excalidraw/i18n";

import { useAppLangCode } from "../app-language/language-state";
import { saveDebugState } from "../components/DebugCanvas";

import { registerNativeMenus } from "./native";

import type { History } from "@excalidraw/history";
import type { NativeMenus } from "./native";
import type { Theme } from "@excalidraw/element/types";

const FALLBACK_HISTORY_EMITTER = new Emitter<[HistoryChangedEvent]>();

/**
 * 把 Excalidraw 的原生 action / 偏好状态注册给顶部菜单。
 * 本身不渲染任何 UI（原左侧汉堡菜单由顶部菜单栏取代）。
 */
export const WhiteboardMenuBridge = ({
  theme,
  onThemeChange,
  isCollabEnabled,
  onCollabDialogOpen,
  onShareDialogOpen,
  refresh,
}: {
  theme: Theme | "system";
  onThemeChange: (theme: Theme | "system") => void;
  isCollabEnabled: boolean;
  onCollabDialogOpen: () => void;
  onShareDialogOpen: () => void;
  refresh: () => void;
}) => {
  const app = useApp();
  const actionManager = useExcalidrawActionManager();
  const setAppState = useExcalidrawSetAppState();
  const appState = useExcalidrawAppState();
  const [langCode, setLangCode] = useAppLangCode();

  // 撤销 / 重做栈状态挂在 App 的 history 上（TS 里是 private，运行时存在）；
  // 订阅 history 变更事件，保证画图 / 撤销后菜单项的可用状态立刻刷新
  const appHistory = (app as unknown as { history?: History }).history;
  const historyEvent = useEmitter<HistoryChangedEvent>(
    appHistory?.onHistoryChangedEmitter ?? FALLBACK_HISTORY_EMITTER,
    new HistoryChangedEvent(
      appHistory?.isUndoStackEmpty ?? true,
      appHistory?.isRedoStackEmpty ?? true,
    ),
  );

  const menus: NativeMenus = useMemo(() => {
    const run = (action: any) => {
      if (action && actionManager.isActionEnabled(action)) {
        actionManager.executeAction(action);
      }
    };

    const hasSelection = Object.keys(appState.selectedElementIds || {}).length > 0;

    return {
      loadLocalFile: () => run(actionLoadScene),
      saveLocalFile: () => run(actionSaveToActiveFile),
      exportImage: () => setAppState({ openDialog: { name: "imageExport" } }),

      canUndo: !!appHistory && !historyEvent.isUndoStackEmpty,
      canRedo: !!appHistory && !historyEvent.isRedoStackEmpty,
      undo: () => run(actionManager.actions.undo),
      redo: () => run(actionManager.actions.redo),
      hasSelection,
      canSelectAll: app.scene.getNonDeletedElements().length > 0,
      cut: () => run(actionCut),
      copy: () => run(actionCopy),
      paste: () => {
        // 从顶栏菜单粘贴时焦点停在菜单按钮上（在 Excalidraw 容器之外），
        // 先把焦点还给画布容器，并把「最后指针位置」放到画布中心，
        // 否则 Excalidraw 的粘贴守卫（要求焦点在容器内且指针在画布上）会直接返回
        app.focusContainer();
        const viewport = (
          app as unknown as {
            viewport?: {
              lastPosition?: { x: number; y: number };
            };
          }
        ).viewport;
        const canvas = app.ownerDocument.querySelector(
          "canvas.excalidraw__canvas.interactive",
        );
        if (viewport?.lastPosition && canvas) {
          const rect = canvas.getBoundingClientRect();
          viewport.lastPosition.x = rect.left + rect.width / 2;
          viewport.lastPosition.y = rect.top + rect.height / 2;
        }
        run(actionPaste);
      },
      duplicateSelection: () => run(actionDuplicateSelection),
      selectAll: () => run(actionSelectAll),
      deleteSelected: () => run(actionDeleteSelected),

      openCommandPalette: () =>
        setAppState({ openDialog: { name: "commandPalette" } }),
      toggleSearchMenu: () => run(actionToggleSearchMenu),
      openShortcuts: () => run(actionShortcuts),
      canResetCanvas: actionManager.isActionEnabled(actionClearCanvas),
      resetCanvas: () =>
        editorJotaiStore.set(activeConfirmDialogAtom, "clearCanvas"),
      toggleVisualDebug: isDevEnv()
        ? () => {
            if (window.visualDebug) {
              delete window.visualDebug;
              saveDebugState({ enabled: false });
            } else {
              window.visualDebug = { data: [] };
              saveDebugState({ enabled: true });
            }
            refresh();
          }
        : null,

      collabEnabled: isCollabEnabled,
      openCollab: onCollabDialogOpen,
      openShare: onShareDialogOpen,

      appTheme: theme,
      setAppTheme: onThemeChange,
      langCode,
      setLangCode,
      languages,
      viewBackgroundColor: appState.viewBackgroundColor ?? "#ffffff",
      setViewBackgroundColor: (color: string) =>
        setAppState({ viewBackgroundColor: color }),

      boxSelectionMode: appState.boxSelectionMode,
      setBoxSelectionMode: (mode) => setAppState({ boxSelectionMode: mode }),
      inputDevice: resolveInputDevice(appState.inputDevice),
      setInputDevice: (device) => setAppState({ inputDevice: device }),

      toolLock: !!appState.activeTool.locked,
      toggleToolLock: () => app.toggleLock(),
      snapMode: appState.objectsSnapModeEnabled,
      toggleSnapMode: () => run(actionToggleObjectsSnapMode),
      gridMode: appState.gridModeEnabled,
      toggleGridMode: () => run(actionToggleGridMode),
      zenMode: appState.zenModeEnabled,
      toggleZenMode: () => run(actionToggleZenMode),
      viewMode: appState.viewModeEnabled,
      toggleViewMode: () => run(actionToggleViewMode),
      minimap: appState.minimapEnabled,
      toggleMinimap: () => run(actionToggleMinimap),
      statsOpen: appState.stats.open,
      toggleStats: () => run(actionToggleStats),
      arrowBinding: appState.bindingPreference === "enabled",
      toggleArrowBinding: () => run(actionToggleArrowBinding),
      midpointSnapping: appState.isMidpointSnappingEnabled,
      toggleMidpointSnapping: () => run(actionToggleMidpointSnapping),
      showHints: appState.showHints,
      toggleShowHints: () => run(actionToggleShowHints),
    };
  }, [
    app,
    appHistory,
    historyEvent,
    actionManager,
    setAppState,
    appState,
    theme,
    onThemeChange,
    langCode,
    setLangCode,
    isCollabEnabled,
    onCollabDialogOpen,
    onShareDialogOpen,
    refresh,
  ]);

  useEffect(() => {
    registerNativeMenus(menus);
  }, [menus]);

  useEffect(() => {
    return () => registerNativeMenus(null);
  }, []);

  return null;
};
