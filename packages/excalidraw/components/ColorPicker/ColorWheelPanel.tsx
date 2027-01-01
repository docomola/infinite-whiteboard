import clsx from "clsx";

import { t } from "../../i18n";

import { ColorInput } from "./ColorInput";
import { ColorWheel } from "./ColorWheel";

import type { ColorPickerType } from "./colorPickerUtils";

/**
 * 定制：独立的「专业取色盘」面板（色相环 + 明度/饱和度三角形 + 十六进制输入）。
 * 由颜色面板里的「取色盘」按钮弹出，顶部吸附在顶栏下方、右侧紧贴属性栏左侧，
 * 高度按内容自适应（不铺满整个画布高度）。
 */
export const ColorWheelPanel = ({
  color,
  onChange,
  onClose,
  label,
  type,
}: {
  color: string | null;
  onChange: (color: string) => void;
  onClose: () => void;
  label: string;
  type: ColorPickerType;
}) => {
  const hasColor = !!color && color !== "transparent";

  return (
    <div
      className="wb-color-wheel-panel"
      data-testid="wb-color-wheel-panel"
      role="dialog"
      aria-label="取色盘"
    >
      <div className="wb-color-wheel-panel__head">
        <span className="wb-color-wheel-panel__title">取色盘</span>
        <span
          className="wb-color-wheel-panel__target"
          data-testid="wb-color-wheel-target"
        >
          {label}
        </span>
        <button
          type="button"
          className="wb-color-wheel-panel__close"
          data-testid="wb-color-wheel-close"
          aria-label="关闭取色盘"
          title="关闭取色盘"
          onPointerDown={(event) => event.preventDefault()}
          onClick={onClose}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d="M3.5 3.5l9 9M12.5 3.5l-9 9"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
      <div className="wb-color-wheel-panel__stage">
        <ColorWheel color={color} onChange={onChange} showHeader={false} />
      </div>
      <div className="wb-color-wheel-panel__hex wb-color-hex-row">
        <span
          className={clsx("wb-color-current-swatch", {
            "is-transparent": !hasColor,
          })}
          data-testid="wb-color-wheel-swatch"
          style={hasColor ? { backgroundColor: color! } : undefined}
          title={hasColor ? color! : t("colors.transparent")}
        />
        <ColorInput
          color={color || ""}
          label={label}
          onChange={onChange}
          colorPickerType={type}
          placeholder={t("colorPicker.color")}
          disableAutoFocus
        />
      </div>
    </div>
  );
};
