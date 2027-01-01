import clsx from "clsx";
import { useState } from "react";

import { KEYS } from "@excalidraw/common";

import { trackEvent } from "../analytics";
import { useTunnels } from "../context/tunnels";
import { TOOLBAR_FOLD_ORDER } from "../hooks/useToolbarFolding";
import { t } from "../i18n";

import {
  useEditorInterface,
  useExcalidrawActionManager,
  useStylesPanelMode,
} from "./App.context";
import { HintViewer } from "./HintViewer";
import { IconButton } from "./IconButton";
import { Island } from "./Island";
import { LockButton } from "./LockButton";
import { PenModeButton } from "./PenModeButton";
import Stack from "./Stack";
import DropdownMenu from "./dropdownMenu/DropdownMenu";
import {
  drawShapeToolIcon,
  EmbedIcon,
  frameToolIcon,
  ImageIcon,
  LassoIcon,
  laserPointerToolIcon,
  bucketFillIcon,
  MagicIcon,
  mermaidLogoIcon,
  DotsIcon,
  gridDotsIcon,
  gridIcon,
} from "./icons";
import {
  ArrowToolButton,
  AutoShapeToolButton,
  BucketFillToolButton,
  DiamondToolButton,
  EllipseToolButton,
  EraserToolButton,
  FreedrawToolPopover,
  FreedrawToolButton,
  FrameToolButton,
  getToolLetter,
  getToolShortcut,
  HandToolButton,
  ImageToolButton,
  LassoToolButton,
  LineToolButton,
  RectangleToolButton,
  SelectionToolButton,
  SelectionToolPopover,
  StickyNoteToolButton,
  TextToolButton,
  TOOLS,
} from "./Tools";
import { isToolButtonDisabled } from "./toolButtons";

import type { FoldableToolType } from "../hooks/useToolbarFolding";

import type {
  AppClassProperties,
  AppProps,
  AppState,
  UIAppState,
} from "../types";

const ExtraToolsDropdown = ({
  app,
  activeTool,
  setAppState,
  UIOptions,
  foldedTools,
  promotedTools = false,
}: {
  app: AppClassProperties;
  activeTool: UIAppState["activeTool"];
  setAppState: React.Component<any, AppState>["setState"];
  UIOptions: AppProps["UIOptions"];
  /** toolbar tools that didn't fit the toolbar, in toolbar order */
  foldedTools: readonly FoldableToolType[];
  /**
   * 定制：两列工具栏把 套索 / 画框 / 插入图像 / 油漆桶 / 手绘转形状 提到了外侧列，
   * 下拉里就不再重复放这几项
   */
  promotedTools?: boolean;
}) => {
  const [isExtraToolsMenuOpen, setIsExtraToolsMenuOpen] = useState(false);
  const isFullStylesPanel = useStylesPanelMode() === "full";
  const { TTDDialogTriggerTunnel } = useTunnels();

  const imageToolSelected = !promotedTools && activeTool.type === "image";
  const frameToolSelected = !promotedTools && activeTool.type === "frame";
  const drawShapeToolSelected =
    !promotedTools && activeTool.type === "autoshape";
  const laserToolSelected = activeTool.type === "laser";
  const bucketFillToolSelected =
    !promotedTools && activeTool.type === "bucketfill";
  const lassoToolSelected =
    !promotedTools &&
    isFullStylesPanel &&
    activeTool.type === "lasso" &&
    app.state.preferredSelectionTool.type !== "lasso";
  const embeddableToolSelected = activeTool.type === "embeddable";
  const foldedToolSelected = foldedTools.find(
    (type) => activeTool.type === type,
  );

  return (
    <DropdownMenu open={isExtraToolsMenuOpen}>
      <DropdownMenu.Trigger
        className={clsx("App-toolbar__extra-tools-trigger", {
          "App-toolbar__extra-tools-trigger--selected":
            !!foldedToolSelected ||
            imageToolSelected ||
            frameToolSelected ||
            embeddableToolSelected ||
            (isFullStylesPanel && drawShapeToolSelected) ||
            lassoToolSelected ||
            bucketFillToolSelected ||
            // in collab we're already highlighting the laser button
            // outside toolbar, so let's not highlight extra-tools button
            // on top of it
            (laserToolSelected && !app.props.isCollaborating),
        })}
        onToggle={() => {
          setIsExtraToolsMenuOpen(!isExtraToolsMenuOpen);
          setAppState({ openMenu: null, openPopup: null });
        }}
        title={t("toolBar.extraTools")}
      >
        {foldedToolSelected
          ? TOOLS[foldedToolSelected].icon
          : imageToolSelected
          ? ImageIcon
          : frameToolSelected
          ? frameToolIcon
          : embeddableToolSelected
          ? EmbedIcon
          : isFullStylesPanel && drawShapeToolSelected
          ? drawShapeToolIcon
          : laserToolSelected && !app.props.isCollaborating
          ? laserPointerToolIcon
          : lassoToolSelected
          ? LassoIcon
          : bucketFillToolSelected
          ? bucketFillIcon
          : DotsIcon}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        onClickOutside={() => setIsExtraToolsMenuOpen(false)}
        onSelect={() => setIsExtraToolsMenuOpen(false)}
        className="App-toolbar__extra-tools-dropdown"
      >
        {foldedTools.map((type) => (
          <DropdownMenu.Item
            key={type}
            onSelect={() => {
              if (app.state.activeTool.type !== type) {
                trackEvent("toolbar", type, "ui");
                app.setActiveTool({ type });
              }
            }}
            icon={<>{TOOLS[type].icon}</>}
            shortcut={getToolLetter(type) || TOOLS[type].numericKey}
            data-testid={`toolbar-${type}`}
            selected={activeTool.type === type}
            disabled={isToolButtonDisabled(app, type)}
          >
            {t(`toolBar.${type}`)}
          </DropdownMenu.Item>
        ))}
        {foldedTools.length > 0 && <DropdownMenu.Separator />}
        {!promotedTools && UIOptions.tools?.image !== false && (
          <DropdownMenu.Item
            onSelect={() => app.setActiveTool({ type: "image" })}
            icon={ImageIcon}
            shortcut={KEYS["9"]}
            data-testid="toolbar-image"
            selected={imageToolSelected}
            disabled={isToolButtonDisabled(app, "image")}
          >
            {t("toolBar.image")}
          </DropdownMenu.Item>
        )}
        {!promotedTools && (
          <DropdownMenu.Item
            onSelect={() => app.setActiveTool({ type: "frame" })}
            icon={frameToolIcon}
            shortcut={KEYS.F.toLocaleUpperCase()}
            data-testid="toolbar-frame"
            selected={frameToolSelected}
            disabled={isToolButtonDisabled(app, "frame")}
          >
            {t("toolBar.frame")}
          </DropdownMenu.Item>
        )}
        <DropdownMenu.Item
          onSelect={() => app.setActiveTool({ type: "embeddable" })}
          icon={EmbedIcon}
          data-testid="toolbar-embeddable"
          selected={embeddableToolSelected}
          disabled={isToolButtonDisabled(app, "embeddable")}
        >
          {t("toolBar.embeddable")}
        </DropdownMenu.Item>
        {!promotedTools && (
          <DropdownMenu.Item
            onSelect={() => app.setActiveTool({ type: "autoshape" })}
            icon={drawShapeToolIcon}
            shortcut={getToolShortcut("autoshape")}
            data-testid="toolbar-autoshape"
            selected={drawShapeToolSelected}
            disabled={isToolButtonDisabled(app, "autoshape")}
          >
            {t("toolBar.autoshape")}
          </DropdownMenu.Item>
        )}
        <DropdownMenu.Item
          onSelect={() => app.setActiveTool({ type: "laser" })}
          icon={laserPointerToolIcon}
          data-testid="toolbar-laser"
          selected={laserToolSelected}
          shortcut={KEYS.K.toLocaleUpperCase()}
          disabled={isToolButtonDisabled(app, "laser")}
        >
          {t("toolBar.laser")}
        </DropdownMenu.Item>
        {!promotedTools && (
          <DropdownMenu.Item
            onSelect={() => app.setActiveTool({ type: "bucketfill" })}
            icon={bucketFillIcon}
            data-testid="toolbar-bucketfill"
            selected={bucketFillToolSelected}
            shortcut={KEYS.B.toLocaleUpperCase()}
            disabled={isToolButtonDisabled(app, "bucketfill")}
          >
            {t("toolBar.bucketfill")}
          </DropdownMenu.Item>
        )}
        {isFullStylesPanel && !promotedTools && (
          <DropdownMenu.Item
            onSelect={() => app.setActiveTool({ type: "lasso" })}
            icon={LassoIcon}
            data-testid="toolbar-lasso"
            selected={lassoToolSelected}
            disabled={isToolButtonDisabled(app, "lasso")}
          >
            {t("toolBar.lasso")}
          </DropdownMenu.Item>
        )}
        <div style={{ margin: "6px 0", fontSize: 14, fontWeight: 600 }}>
          Generate
        </div>
        {app.props.aiEnabled !== false && <TTDDialogTriggerTunnel.Out />}
        <DropdownMenu.Item
          onSelect={() => app.setOpenDialog({ name: "ttd", tab: "mermaid" })}
          icon={mermaidLogoIcon}
          data-testid="toolbar-embeddable"
        >
          {t("toolBar.mermaidToExcalidraw")}
        </DropdownMenu.Item>
        {app.props.aiEnabled !== false && app.plugins.diagramToCode && (
          <DropdownMenu.Item
            onSelect={() => app.onMagicframeToolSelect()}
            icon={MagicIcon}
            data-testid="toolbar-magicframe"
            badge={<DropdownMenu.Item.Badge>AI</DropdownMenu.Item.Badge>}
            disabled={isToolButtonDisabled(app, "magicframe")}
          >
            {t("toolBar.magicframe")}
          </DropdownMenu.Item>
        )}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};

/** the main (desktop/tablet) toolbar island */
export const Toolbar = ({
  app,
  appState,
  setAppState,
  UIOptions,
  onPenModeToggle,
  onLockToggle,
  heading,
  foldedCount = 0,
  extraItems,
  twoColumn = false,
}: {
  app: AppClassProperties;
  appState: UIAppState;
  setAppState: React.Component<any, AppState>["setState"];
  UIOptions: AppProps["UIOptions"];
  onPenModeToggle: AppClassProperties["togglePenMode"];
  onLockToggle: () => void;
  heading: React.ReactNode;
  /**
   * how many tools (in `TOOLBAR_FOLD_ORDER`) didn't fit the toolbar's column
   * and render in the extra-tools dropdown instead (see `useToolbarFolding`)
   */
  foldedCount?: number;
  /** 定制：追加在工具栏末尾的按钮（如素材库入口） */
  extraItems?: React.ReactNode;
  /**
   * 定制：把工具栏拆成两竖列。常用工具在内侧列（靠近画布），
   * 不常用工具 / 模式开关 / 更多 / 素材库在靠屏幕边缘一列。
   */
  twoColumn?: boolean;
}) => {
  const editorInterface = useEditorInterface();
  const actionManager = useExcalidrawActionManager();
  const isCompactStylesPanel = useStylesPanelMode() === "compact";
  const isFullStylesPanel = useStylesPanelMode() === "full";

  const activeTool = appState.activeTool;
  const toolProps = { app, activeTool };

  const folded = new Set<FoldableToolType>(
    TOOLBAR_FOLD_ORDER.slice(0, foldedCount),
  );
  // in toolbar order
  const foldedTools = [...TOOLBAR_FOLD_ORDER]
    .reverse()
    .filter((type) => folded.has(type));
  const shows = (type: FoldableToolType) => !folded.has(type);

  const selectionTool = isCompactStylesPanel ? (
    <SelectionToolPopover {...toolProps} setAppState={setAppState} />
  ) : appState.preferredSelectionTool.type === "lasso" ? (
    <LassoToolButton {...toolProps} />
  ) : (
    <SelectionToolButton {...toolProps} />
  );

  const freedrawTool = shows("freedraw")
    ? isCompactStylesPanel
      ? <FreedrawToolPopover {...toolProps} />
      : <FreedrawToolButton {...toolProps} />
    : null;

  const penModeButton = !isCompactStylesPanel && (
    <PenModeButton
      checked={appState.penMode}
      onChange={() => onPenModeToggle(null)}
      title={t("toolBar.penMode")}
      penDetected={appState.penDetected}
    />
  );

  const lockButton = app.props.activeTool == null && (
    <LockButton
      checked={appState.activeTool.locked}
      onChange={onLockToggle}
      title={t("toolBar.lock")}
      // the active tool — including its lock state — is host-controlled
      disabled={app.props.activeTool != null}
    />
  );

  // 定制：网格按钮三态循环——网格显示（线条）→ 网点显示（点阵）→ 关闭 → 网格显示
  const gridModeState = !appState.gridModeEnabled
    ? "off"
    : (app.state.gridType ?? "lines") === "dots"
    ? "dots"
    : "lines";
  const gridModeLabel =
    gridModeState === "lines"
      ? "网格显示"
      : gridModeState === "dots"
      ? "网点显示"
      : "关闭";
  const gridNextLabel =
    gridModeState === "lines"
      ? "网点显示"
      : gridModeState === "dots"
      ? "关闭"
      : "网格显示";

  const gridButton = (
    <IconButton
      type="toggle"
      icon={gridModeState === "dots" ? gridDotsIcon : gridIcon}
      checked={appState.gridModeEnabled}
      title={`${gridModeLabel}（点击切换为${gridNextLabel}）`}
      aria-label={`切换网格显示：当前${gridModeLabel}`}
      data-testid="toolbar-grid"
      data-grid-mode={gridModeState}
      onSelect={() => {
        trackEvent("toolbar", "grid", "ui");
        const nextGridType = gridModeState === "lines" ? "dots" : "lines";
        try {
          window.localStorage.setItem(
            "infinite-whiteboard:grid-type",
            nextGridType,
          );
        } catch {
          // ignore storage errors
        }
        if (gridModeState === "lines") {
          setAppState({ gridModeEnabled: true, gridType: "dots" });
        } else if (gridModeState === "dots") {
          setAppState({ gridModeEnabled: false });
        } else {
          setAppState({ gridModeEnabled: true, gridType: "lines" });
        }
      }}
    />
  );

  const extraToolsDropdown = (
    <ExtraToolsDropdown
      app={app}
      activeTool={activeTool}
      setAppState={setAppState}
      UIOptions={UIOptions}
      foldedTools={foldedTools}
      promotedTools={twoColumn}
    />
  );

  const diamondButton = shows("diamond") ? (
    <DiamondToolButton {...toolProps} />
  ) : null;

  // 常用工具（两列布局里的内侧列）：抓手 / 选择 / 矩形 / 菱形 / 椭圆 / 箭头 / 直线 / 画笔 / 文字 / 橡皮擦
  const commonTools = (
    <>
      <HandToolButton {...toolProps} hideKeyBinding />
      {selectionTool}
      {shows("rectangle") && <RectangleToolButton {...toolProps} />}
      {twoColumn && diamondButton}
      {shows("ellipse") && <EllipseToolButton {...toolProps} />}
      {shows("arrow") && <ArrowToolButton {...toolProps} />}
      {shows("line") && <LineToolButton {...toolProps} />}
      {freedrawTool}
      {shows("text") && <TextToolButton {...toolProps} />}
      {shows("eraser") && <EraserToolButton {...toolProps} />}
    </>
  );

  // 定制：从「更多」提到外侧边缘列的工具：套索 / 画框 / 插入图像 / 油漆桶 / 手绘转形状
  const promotedEdgeTools = twoColumn ? (
    <>
      {isFullStylesPanel && <LassoToolButton {...toolProps} hideKeyBinding />}
      <FrameToolButton {...toolProps} />
      {UIOptions.tools?.image !== false && <ImageToolButton {...toolProps} />}
      <BucketFillToolButton {...toolProps} />
      <AutoShapeToolButton {...toolProps} hideKeyBinding />
    </>
  ) : null;

  // 不常用工具 / 模式开关 / 提升的工具 / 素材库 / 更多（靠近屏幕边缘一列）
  // 定制：两列布局里不插入占位的分隔线，保证左右两列的图标逐行对齐；
  // 「更多」放在最后一格，与内侧列的橡皮擦同一行
  const uncommonTools = (
    <>
      {penModeButton}
      {lockButton}
      {!twoColumn && diamondButton}
      {promotedEdgeTools}
      {shows("stickynote") && <StickyNoteToolButton {...toolProps} />}
      {gridButton}
      {extraItems}
      {extraToolsDropdown}
    </>
  );

  return (
    <Island
      padding={1}
      className={clsx("App-toolbar", {
        "zen-mode": appState.zenModeEnabled,
        "App-toolbar--compact": isCompactStylesPanel,
      })}
      data-viewport-ui="top"
    >
      <HintViewer
        appState={appState}
        isMobile={editorInterface.formFactor === "phone"}
        editorInterface={editorInterface}
        app={app}
      />
      {heading}
      <Stack.Row
        gap={isCompactStylesPanel ? 0.5 : 1}
        className={clsx({ "wb-toolbar-columns": twoColumn })}
      >
        {twoColumn ? (
          <>
            <div
              className="wb-toolbar-column wb-toolbar-column--edge"
              data-testid="wb-toolbar-column-edge"
            >
              {uncommonTools}
            </div>
            <div
              className="wb-toolbar-column wb-toolbar-column--main"
              data-testid="wb-toolbar-column-main"
            >
              {commonTools}
            </div>
          </>
        ) : (
          <>
            {penModeButton}
            {lockButton}
            {app.props.activeTool == null && (
              <div
                className="App-toolbar__divider"
                style={{ marginRight: "0.25rem" }}
              />
            )}
            {commonTools}
            {diamondButton}
            {shows("stickynote") && <StickyNoteToolButton {...toolProps} />}
            <div
              className="App-toolbar__divider"
              style={{ marginLeft: "0.25rem" }}
            />
            {gridButton}
            {extraToolsDropdown}
            {extraItems}
          </>
        )}
      </Stack.Row>
    </Island>
  );
};
