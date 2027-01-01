import clsx from "clsx";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import "./ColorWheel.scss";

type HSV = { h: number; s: number; v: number };

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

const parseColorHex = (color?: string | null): [number, number, number] | null => {
  if (!color) {
    return null;
  }
  let value = color.trim().toLowerCase();
  if (value === "transparent") {
    return null;
  }
  if (!value.startsWith("#")) {
    return null;
  }
  value = value.slice(1);
  if (value.length === 3 || value.length === 4) {
    value = value
      .slice(0, 3)
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }
  if (value.length !== 6 && value.length !== 8) {
    return null;
  }
  const num = parseInt(value.slice(0, 6), 16);
  if (Number.isNaN(num)) {
    return null;
  }
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
};

const rgbToHsv = ([r, g, b]: [number, number, number]): HSV => {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) {
      h = ((gn - bn) / d) % 6;
    } else if (max === gn) {
      h = (bn - rn) / d + 2;
    } else {
      h = (rn - gn) / d + 4;
    }
    h *= 60;
    if (h < 0) {
      h += 360;
    }
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
};

const hsvToRgb = (h: number, s: number, v: number): [number, number, number] => {
  const hh = (((h % 360) + 360) % 360) / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 1) {
    r = c;
    g = x;
  } else if (hh < 2) {
    r = x;
    g = c;
  } else if (hh < 3) {
    g = c;
    b = x;
  } else if (hh < 4) {
    g = x;
    b = c;
  } else if (hh < 5) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
};

const toHexPair = (n: number) =>
  Math.min(255, Math.max(0, Math.round(n)))
    .toString(16)
    .padStart(2, "0");

const hsvToHex = (hsv: HSV) => {
  const [r, g, b] = hsvToRgb(hsv.h, hsv.s, hsv.v);
  return `#${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}`;
};

const rgbToHex = ([r, g, b]: [number, number, number]) =>
  `#${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}`;

type Geometry = {
  cx: number;
  cy: number;
  /** 外圈半径 */
  R: number;
  /** 色环宽度 */
  W: number;
  /** 色环中心线半径 */
  Rc: number;
  /** 三角形外接圆半径 */
  rt: number;
  A: { x: number; y: number };
  B: { x: number; y: number };
  C: { x: number; y: number };
};

const getGeometry = (size: number): Geometry => {
  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2 - 1;
  const W = Math.max(10, size * 0.085);
  const Rc = R - W / 2;
  // 三角形顶点离色环内缘留出一点距离，旋钮不至于压到色环上
  const rt = Math.max(10, R - W - Math.max(4, size * 0.032));
  return {
    cx,
    cy,
    R,
    W,
    Rc,
    rt,
    // 顶角（黑）、左下（白）、右下（当前色相）
    A: { x: cx, y: cy - rt },
    B: { x: cx - (rt * Math.sqrt(3)) / 2, y: cy + rt / 2 },
    C: { x: cx + (rt * Math.sqrt(3)) / 2, y: cy + rt / 2 },
  };
};

const barycentric = (x: number, y: number, geo: Geometry) => {
  const { A, B, C } = geo;
  const denom =
    (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y) || 1;
  const a = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (y - C.y)) / denom;
  const b = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (y - C.y)) / denom;
  const c = 1 - a - b;
  return { a, b, c };
};

/** 色相环（按当前尺寸/像素比缓存，不随拖动重绘） */
const renderHueRing = (size: number, dpr: number, geo: Geometry) => {
  const px = Math.max(1, Math.round(size * dpr));
  const canvas = document.createElement("canvas");
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return canvas;
  }
  ctx.scale(px / size, px / size);
  ctx.lineWidth = geo.W;
  // 每 1° 画一小段，稍微重叠避免弧段间出现缝隙；色相 0（红）在正上方，顺时针增加
  for (let degree = 0; degree < 360; degree += 1) {
    const start = ((degree - 0.5 - 90) * Math.PI) / 180;
    const end = ((degree + 1.5 - 90) * Math.PI) / 180;
    ctx.beginPath();
    ctx.arc(geo.cx, geo.cy, geo.Rc, start, end);
    ctx.strokeStyle = `hsl(${degree}, 100%, 50%)`;
    ctx.stroke();
  }
  return canvas;
};

/** 明度/饱和度三角形（按色相缓存），逐像素计算以保证渐变准确 */
const renderTriangle = (hue: number, size: number, scale: number, geo: Geometry) => {
  const px = Math.max(1, Math.ceil(size * scale));
  const canvas = document.createElement("canvas");
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return canvas;
  }
  const image = ctx.createImageData(px, px);
  const data = image.data;
  const [hr, hg, hb] = hsvToRgb(hue, 1, 1);

  const { A, B, C } = geo;
  const denom =
    (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y) || 1;
  // 等边三角形：顶点到对边的距离（CSS 像素）
  const alt = B.y - A.y;
  const altPx = alt * scale;

  const x0 = Math.max(0, Math.floor(Math.min(B.x, C.x) * scale) - 1);
  const x1 = Math.min(px - 1, Math.ceil(Math.max(B.x, C.x) * scale) + 1);
  const y0 = Math.max(0, Math.floor(A.y * scale) - 1);
  const y1 = Math.min(px - 1, Math.ceil(B.y * scale) + 1);

  for (let py = y0; py <= y1; py += 1) {
    const y = (py + 0.5) / scale;
    for (let pxi = x0; pxi <= x1; pxi += 1) {
      const x = (pxi + 0.5) / scale;
      const a = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (y - C.y)) / denom;
      const b = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (y - C.y)) / denom;
      const c = 1 - a - b;
      const inside = Math.min(a, b, c);
      if (inside <= 0) {
        continue;
      }
      const v = clamp01(b + c);
      const s = v > 1e-5 ? clamp01(c / (b + c)) : 0;
      // 顶点权重：A=黑、B=白、C=纯色相 → rgb = v * ((1-s)*白 + s*色相)
      const rf = v * ((1 - s) * 255 + s * hr);
      const gf = v * ((1 - s) * 255 + s * hg);
      const bf = v * ((1 - s) * 255 + s * hb);
      const alpha = Math.min(1, inside * altPx + 0.5);
      const idx = (py * px + pxi) * 4;
      data[idx] = Math.round(rf);
      data[idx + 1] = Math.round(gf);
      data[idx + 2] = Math.round(bf);
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
};

const initialState = (color: string | null): HSV => {
  const rgb = parseColorHex(color);
  if (rgb) {
    return rgbToHsv(rgb);
  }
  return { h: 210, s: 0, v: 1 };
};

export const ColorWheel = ({
  color,
  onChange,
  showHeader = true,
}: {
  /** 当前颜色（十六进制，如 #ff8787）；透明 / null 时取色盘保持上次状态 */
  color: string | null;
  onChange: (color: string) => void;
  /** 显示自带的「取色盘」折叠标题（独立取色盘面板里不需要） */
  showHeader?: boolean;
}) => {
  const [open, setOpen] = useState(true);
  const [hsv, setHsv] = useState<HSV>(() => initialState(color));
  const [size, setSize] = useState(0);

  const hsvRef = useRef(hsv);
  const lastEmittedRef = useRef<string | null>(
    parseColorHex(color) ? rgbToHex(parseColorHex(color)!) : null,
  );
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ringCacheRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(
    null,
  );
  const triCacheRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(
    null,
  );
  const dragRef = useRef<{ mode: "ring" | "triangle"; pointerId: number } | null>(
    null,
  );

  // 跟随外部颜色（色板 / 十六进制输入 / 吸管 / 已选图形切换）
  useEffect(() => {
    const rgb = parseColorHex(color);
    if (!rgb) {
      lastEmittedRef.current = null;
      return;
    }
    const hex = rgbToHex(rgb);
    if (hex === lastEmittedRef.current) {
      // 自己刚刚发出的颜色，避免回写时把色相带偏
      return;
    }
    lastEmittedRef.current = hex;
    const next = rgbToHsv(rgb);
    setHsv((prev) => {
      const h = next.s > 0.004 ? next.h : prev.h;
      if (
        Math.abs(prev.h - h) < 1e-4 &&
        Math.abs(prev.s - next.s) < 1e-4 &&
        Math.abs(prev.v - next.v) < 1e-4
      ) {
        return prev;
      }
      const merged = { h, s: next.s, v: next.v };
      hsvRef.current = merged;
      return merged;
    });
  }, [color]);

  // 测量画布实际宽度（面板宽度自适应）
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || !open) {
      return;
    }
    const measure = () => {
      const width = Math.floor(stage.getBoundingClientRect().width);
      if (width > 0) {
        setSize((prev) => (prev === width ? prev : width));
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [open]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || size <= 0) {
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const px = Math.round(size * dpr);
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
      ringCacheRef.current = null;
      triCacheRef.current = null;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    const geo = getGeometry(size);

    const ringKey = `${size}@${dpr}`;
    if (!ringCacheRef.current || ringCacheRef.current.key !== ringKey) {
      ringCacheRef.current = {
        key: ringKey,
        canvas: renderHueRing(size, dpr, geo),
      };
    }
    const { h, s, v } = hsv;
    const triKey = `${size}@${dpr}#${h.toFixed(2)}`;
    if (!triCacheRef.current || triCacheRef.current.key !== triKey) {
      triCacheRef.current = {
        key: triKey,
        canvas: renderTriangle(h, size, dpr, geo),
      };
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, px, px);
    ctx.drawImage(ringCacheRef.current.canvas, 0, 0);
    ctx.drawImage(triCacheRef.current.canvas, 0, 0);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 色相环上的旋钮（当前色相）
    const angle = ((h - 90) * Math.PI) / 180;
    const ringX = geo.cx + geo.Rc * Math.cos(angle);
    const ringY = geo.cy + geo.Rc * Math.sin(angle);
    const [pr, pg, pb] = hsvToRgb(h, 1, 1);
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 3;
    ctx.beginPath();
    ctx.arc(ringX, ringY, 6, 0, Math.PI * 2);
    ctx.fillStyle = `rgb(${pr}, ${pg}, ${pb})`;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(ringX, ringY, 6, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ringX, ringY, 7, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
    ctx.stroke();

    // 三角形里的旋钮（当前饱和度 / 明度）
    const wxA = 1 - v;
    const wxB = v * (1 - s);
    const wxC = v * s;
    const triX = geo.A.x * wxA + geo.B.x * wxB + geo.C.x * wxC;
    const triY = geo.A.y * wxA + geo.B.y * wxB + geo.C.y * wxC;
    const [sr, sg, sb] = hsvToRgb(h, s, v);
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = 3;
    ctx.beginPath();
    ctx.arc(triX, triY, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgb(${sr}, ${sg}, ${sb})`;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(triX, triY, 5.5, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
  }, [hsv, size]);

  useEffect(() => {
    if (open) {
      draw();
    }
  }, [draw, open]);

  const emit = useCallback(
    (next: HSV) => {
      const merged = {
        h: ((next.h % 360) + 360) % 360,
        s: clamp01(next.s),
        v: clamp01(next.v),
      };
      hsvRef.current = merged;
      setHsv(merged);
      const hex = hsvToHex(merged);
      if (hex !== lastEmittedRef.current) {
        lastEmittedRef.current = hex;
        onChange(hex);
      }
    },
    [onChange],
  );

  const getLocalPoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * size,
      y: ((event.clientY - rect.top) / rect.height) * size,
    };
  };

  const updateFromPoint = useCallback(
    (x: number, y: number, mode: "ring" | "triangle") => {
      const geo = getGeometry(size);
      const prev = hsvRef.current;
      if (mode === "ring") {
        let deg = (Math.atan2(y - geo.cy, x - geo.cx) * 180) / Math.PI + 90;
        deg = ((deg % 360) + 360) % 360;
        emit({ h: deg, s: prev.s, v: prev.v });
        return;
      }
      const w = barycentric(x, y, geo);
      let a = Math.max(0, w.a);
      let b = Math.max(0, w.b);
      let c = Math.max(0, w.c);
      const sum = a + b + c || 1;
      a /= sum;
      b /= sum;
      c /= sum;
      const v = clamp01(b + c);
      const s = v > 1e-5 ? clamp01(c / (b + c)) : 0;
      emit({ h: prev.h, s, v });
    },
    [emit, size],
  );

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    if (size <= 0) {
      return;
    }
    event.preventDefault();
    const { x, y } = getLocalPoint(event);
    const geo = getGeometry(size);
    const w = barycentric(x, y, geo);
    const insideTriangle = w.a >= 0 && w.b >= 0 && w.c >= 0;
    const dist = Math.hypot(x - geo.cx, y - geo.cy);
    // 三角形内 → 调饱和度/明度；其余（含色环及环与三角形之间的空隙）→ 调色相
    const mode: "ring" | "triangle" = insideTriangle
      ? "triangle"
      : dist >= geo.rt * 0.5
      ? "ring"
      : "triangle";
    dragRef.current = { mode, pointerId: event.pointerId };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    updateFromPoint(x, y, mode);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    event.preventDefault();
    const { x, y } = getLocalPoint(event);
    updateFromPoint(x, y, drag.mode);
  };

  const endDrag = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
  };

  const hex = hsvToHex(hsv);

  return (
    <div
      className="wb-color-wheel"
      data-testid="wb-color-wheel"
      data-hue={Math.round(hsv.h)}
      data-saturation={hsv.s.toFixed(3)}
      data-value={hsv.v.toFixed(3)}
      data-hex={hex}
    >
      {showHeader && (
        <button
          type="button"
          className="wb-color-wheel__toggle"
          data-testid="wb-color-wheel-toggle"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span>取色盘</span>
          <span
            className={clsx("wb-color-wheel__caret", { "is-collapsed": !open })}
            aria-hidden="true"
          >
            ▾
          </span>
        </button>
      )}
      {open && (
        <div className="wb-color-wheel__stage" ref={stageRef}>
          <canvas
            ref={canvasRef}
            className="wb-color-wheel__canvas"
            data-testid="wb-color-wheel-canvas"
            aria-label="取色盘：拖动外圈色环选择色相，拖动三角形选择饱和度与明度"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        </div>
      )}
    </div>
  );
};
