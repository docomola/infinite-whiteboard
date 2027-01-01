import clsx from "clsx";
import { Popover } from "radix-ui";
import { useState } from "react";

import {
  ROUNDNESS,
  STROKE_WIDTH_KEYS,
  getStrokeWidthByKey,
  type StrokeWidthKey,
} from "@excalidraw/common";

import { isArrowElement } from "@excalidraw/element";

import { getFormValue } from "../actions/actionProperties";
import { t } from "../i18n";
import { getTargetElements } from "../scene";

import {
  useExcalidrawActionManager,
  useExcalidrawContainer,
} from "./App.context";
import {
  EdgeRoundIcon,
  EdgeSharpIcon,
  SloppinessArchitectIcon,
  SloppinessArtistIcon,
  SloppinessCartoonistIcon,
  StrokeStyleDashedIcon,
  StrokeStyleDottedIcon,
  StrokeWidthBaseIcon,
  StrokeWidthBoldIcon,
  StrokeWidthExtraBoldIcon,
} from "./icons";

import type {
  ExcalidrawElement,
  NonDeletedElementsMap,
  NonDeletedSceneElementsMap,
} from "@excalidraw/element/types";

import type { AppClassProperties, UIAppState } from "../types";

import type { JSX } from "react";

type StyleOption<T> = {
  value: T;
  text: string;
  icon: JSX.Element;
  testId: string;
};

type StyleKey = "strokeWidth" | "strokeStyle" | "sloppiness" | "roundness";

// 编辑文字时点下拉不应把焦点抢走（否则 wysiwyg 失焦提交、面板消失）
const keepEditorFocus = (event: React.PointerEvent) => event.preventDefault();

const StyleDropdown = <T,>({
  dropdownKey,
  label,
  options,
  value,
  fallbackValue,
  container,
  openKey,
  setOpenKey,
  onSelect,
}: {
  dropdownKey: StyleKey;
  label: string;
  options: StyleOption<T>[];
  value: T | null;
  fallbackValue: T | null | undefined;
  container: HTMLDivElement | null;
  openKey: StyleKey | null;
  setOpenKey: (key: StyleKey | null) => void;
  onSelect: (value: T) => void;
}) => {
  const activeOption = options.find((option) => option.value === value) ?? null;
  const displayOption =
    activeOption ??
    options.find((option) => option.value === fallbackValue) ??
    options[0];
  const isOpen = openKey === dropdownKey;
  const isMixed = activeOption === null;

  return (
    <div className="wb-style-dd">
      <Popover.Root
        open={isOpen}
        onOpenChange={(next) => {
          setOpenKey(next ? dropdownKey : null);
        }}
      >
        <Popover.Trigger asChild>
          <button
            type="button"
            className={clsx("wb-style-dd__btn", { "is-mixed": isMixed })}
            title={`${label}：${activeOption ? activeOption.text : "混合"}`}
            aria-label={label}
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            data-testid={`wb-style-dd-${dropdownKey}`}
            data-value={activeOption ? String(activeOption.value) : ""}
            data-mixed={isMixed ? "true" : "false"}
            onPointerDown={keepEditorFocus}
          >
            <span className="wb-style-dd__icon">{displayOption.icon}</span>
            <svg
              className="wb-style-dd__caret"
              viewBox="0 0 8 8"
              aria-hidden="true"
            >
              <path
                d="M1.2 2.6 4 5.4l2.8-2.8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </Popover.Trigger>
        {isOpen && (
          <Popover.Portal container={container}>
            <Popover.Content
              className="wb-style-menu focus-visible-none"
              data-testid="wb-style-menu"
              data-menu-key={dropdownKey}
              side="bottom"
              align="start"
              sideOffset={4}
              collisionBoundary={container ?? undefined}
              onOpenAutoFocus={(event) => event.preventDefault()}
              onCloseAutoFocus={(event) => event.preventDefault()}
              onEscapeKeyDown={(event) => {
                // 只关下拉，不让 Esc 冒泡到白板去取消元素选中
                event.stopPropagation();
                event.preventDefault();
                setOpenKey(null);
              }}
            >
              <div className="wb-style-menu__title">{label}</div>
              {options.map((option) => {
                const isActive = activeOption?.value === option.value;
                return (
                  <button
                    key={String(option.value)}
                    type="button"
                    className={clsx("wb-style-menu__item", {
                      "is-active": isActive,
                    })}
                    data-testid={option.testId}
                    data-active={isActive ? "true" : "false"}
                    onPointerDown={keepEditorFocus}
                    onClick={() => {
                      onSelect(option.value);
                      setOpenKey(null);
                    }}
                  >
                    <span className="wb-style-menu__icon">{option.icon}</span>
                    <span className="wb-style-menu__text">{option.text}</span>
                    {isActive && (
                      <svg
                        className="wb-style-menu__check"
                        viewBox="0 0 16 16"
                        aria-hidden="true"
                      >
                        <path
                          d="M3.5 8.5l3 3 6-7"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>
                );
              })}
            </Popover.Content>
          </Popover.Portal>
        )}
      </Popover.Root>
      <span className="wb-style-dd__label" aria-hidden="true">
        {label}
      </span>
    </div>
  );
};

/**
 * 定制：属性面板的「描边宽度 / 边框样式 / 线条风格 / 边角」四个样式组，
 * 不再各占一行按钮组，而是收进同一行的四个下拉选择器里（图标显示当前值，
 * 点开下拉菜单选具体选项，按钮下方用文字标明名称），大幅压缩面板高度。
 */
export const ShapeStyleRow = ({
  appState,
  app,
  elementsMap,
  showStrokeWidth,
  showStrokeStyle,
  showSloppiness,
  showRoundness,
}: {
  appState: UIAppState;
  app: AppClassProperties;
  elementsMap: NonDeletedElementsMap | NonDeletedSceneElementsMap;
  showStrokeWidth: boolean;
  showStrokeStyle: boolean;
  showSloppiness: boolean;
  showRoundness: boolean;
}) => {
  const actionManager = useExcalidrawActionManager();
  const { container } = useExcalidrawContainer();
  const [openKey, setOpenKey] = useState<StyleKey | null>(null);

  const elements = app.scene.getNonDeletedElements();
  const targetElements = getTargetElements(elementsMap, appState);
  const hasLegacyRoundness = targetElements.some(
    (el) => el.roundness?.type === ROUNDNESS.LEGACY,
  );

  const strokeWidthOptions: StyleOption<StrokeWidthKey>[] = [
    {
      value: "thin",
      text: t("labels.thin"),
      icon: StrokeWidthBaseIcon,
      testId: "strokeWidth-thin",
    },
    {
      value: "medium",
      text: t("labels.medium"),
      icon: StrokeWidthBoldIcon,
      testId: "strokeWidth-medium",
    },
    {
      value: "bold",
      text: t("labels.bold"),
      icon: StrokeWidthExtraBoldIcon,
      testId: "strokeWidth-bold",
    },
  ];
  const strokeWidthValue = getFormValue<StrokeWidthKey | null>(
    elements,
    app,
    (element) =>
      STROKE_WIDTH_KEYS.find(
        (key) =>
          getStrokeWidthByKey(element.type, key) === element.strokeWidth,
      ) ?? null,
    (element) => element.hasOwnProperty("strokeWidth"),
    (hasSelection) =>
      hasSelection ? null : appState.currentItemStrokeWidthKey,
  );

  const strokeStyleOptions: StyleOption<ExcalidrawElement["strokeStyle"]>[] = [
    {
      value: "solid",
      text: t("labels.strokeStyle_solid"),
      icon: StrokeWidthBaseIcon,
      testId: "strokeStyle-solid",
    },
    {
      value: "dashed",
      text: t("labels.strokeStyle_dashed"),
      icon: StrokeStyleDashedIcon,
      testId: "strokeStyle-dashed",
    },
    {
      value: "dotted",
      text: t("labels.strokeStyle_dotted"),
      icon: StrokeStyleDottedIcon,
      testId: "strokeStyle-dotted",
    },
  ];
  const strokeStyleValue = getFormValue(
    elements,
    app,
    (element) => element.strokeStyle,
    (element) => element.hasOwnProperty("strokeStyle"),
    (hasSelection) => (hasSelection ? null : appState.currentItemStrokeStyle),
  );

  const sloppinessOptions: StyleOption<number>[] = [
    {
      value: 0,
      text: t("labels.architect"),
      icon: SloppinessArchitectIcon,
      testId: "sloppiness-architect",
    },
    {
      value: 1,
      text: t("labels.artist"),
      icon: SloppinessArtistIcon,
      testId: "sloppiness-artist",
    },
    {
      value: 2,
      text: t("labels.cartoonist"),
      icon: SloppinessCartoonistIcon,
      testId: "sloppiness-cartoonist",
    },
  ];
  const sloppinessValue = getFormValue(
    elements,
    app,
    (element) => element.roughness,
    (element) => element.hasOwnProperty("roughness"),
    (hasSelection) => (hasSelection ? null : appState.currentItemRoughness),
  );

  const roundnessOptions: StyleOption<"sharp" | "round">[] = [
    {
      value: "sharp",
      text: t("labels.sharp"),
      icon: EdgeSharpIcon,
      testId: "roundness-sharp",
    },
    {
      value: "round",
      text: t("labels.round"),
      icon: EdgeRoundIcon,
      testId: "roundness-round",
    },
  ];
  const roundnessValue = getFormValue(
    elements,
    app,
    (element) =>
      hasLegacyRoundness ? null : element.roundness ? "round" : "sharp",
    (element) => !isArrowElement(element) && element.hasOwnProperty("roundness"),
    (hasSelection) => (hasSelection ? null : appState.currentItemRoundness),
  );

  return (
    <div
      className="wb-style-row"
      data-testid="wb-style-row"
      role="group"
      aria-label="样式快捷设置"
    >
      {showStrokeWidth && (
        <StyleDropdown
          dropdownKey="strokeWidth"
          label={t("labels.strokeWidth")}
          options={strokeWidthOptions}
          value={strokeWidthValue}
          fallbackValue={appState.currentItemStrokeWidthKey}
          container={container}
          openKey={openKey}
          setOpenKey={setOpenKey}
          onSelect={(value) => {
            actionManager.executeAction(
              actionManager.actions.changeStrokeWidth,
              "ui",
              value,
            );
          }}
        />
      )}
      {showStrokeStyle && (
        <StyleDropdown
          dropdownKey="strokeStyle"
          label={t("labels.strokeStyle")}
          options={strokeStyleOptions}
          value={strokeStyleValue}
          fallbackValue={appState.currentItemStrokeStyle}
          container={container}
          openKey={openKey}
          setOpenKey={setOpenKey}
          onSelect={(value) => {
            actionManager.executeAction(
              actionManager.actions.changeStrokeStyle,
              "ui",
              value,
            );
          }}
        />
      )}
      {showSloppiness && (
        <StyleDropdown
          dropdownKey="sloppiness"
          label={t("labels.sloppiness")}
          options={sloppinessOptions}
          value={sloppinessValue}
          fallbackValue={appState.currentItemRoughness}
          container={container}
          openKey={openKey}
          setOpenKey={setOpenKey}
          onSelect={(value) => {
            actionManager.executeAction(
              actionManager.actions.changeSloppiness,
              "ui",
              value,
            );
          }}
        />
      )}
      {showRoundness && (
        <StyleDropdown
          dropdownKey="roundness"
          label={t("labels.edges")}
          options={roundnessOptions}
          value={roundnessValue as "sharp" | "round" | null}
          fallbackValue={
            appState.currentItemRoundness as "sharp" | "round" | null
          }
          container={container}
          openKey={openKey}
          setOpenKey={setOpenKey}
          onSelect={(value) => {
            actionManager.executeAction(
              actionManager.actions.changeRoundness,
              "ui",
              value,
            );
          }}
        />
      )}
    </div>
  );
};
