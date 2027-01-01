/**
 * 万象工坊：思维脑图导出（Markdown / XMind / PNG）。
 *
 * - Markdown：按层级输出标题与缩进列表，方便贴进笔记或别的工具
 * - XMind：生成 XMind 2020+ 可直接打开的 .xmind（ZIP 内 content.json，无压缩 store 模式）
 * - PNG：按自动布局的坐标离屏绘制节点、连线与文字（2x 清晰度）
 */

import type { MindMapData, MindMapLayout, PositionedNode } from "./mindmap";

const FONT_STACK =
  '"鸿蒙黑体", "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';

export function safeFileName(name: string, fallback = "未命名脑图"): string {
  const cleaned = String(name ?? "")
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || fallback).slice(0, 60);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }, 4000);
}

const oneLine = (text: string, fallback = "未命名主题") =>
  String(text ?? "")
    .replace(/\s*\n\s*/g, " ")
    .trim() || fallback;

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

export function mindmapToMarkdown(data: MindMapData, title?: string): string {
  const out: string[] = [];
  if (title && title.trim()) {
    out.push(`# ${oneLine(title, "思维脑图")}`, "");
  }
  const walk = (id: string, depth: number) => {
    const node = data.nodes[id];
    if (!node) {
      return;
    }
    const text = oneLine(node.text);
    if (depth === 0) {
      out.push(`# ${text}`);
    } else if (depth === 1) {
      out.push(`## ${text}`);
    } else if (depth === 2) {
      out.push(`- ${text}`);
    } else {
      out.push(`${"  ".repeat(depth - 3)}- ${text}`);
    }
    for (const child of node.children) {
      walk(child, depth + 1);
    }
  };
  walk(data.rootId, 0);
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// XMind（ZIP store，无第三方依赖）
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files: { name: string; data: Uint8Array }[]): Blob {
  const enc = new TextEncoder();
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true); // store
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    chunks.push(local, f.data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);

    offset += local.length + size;
  }

  const centralOffset = offset;
  let centralSize = 0;
  for (const c of central) {
    centralSize += c.length;
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralOffset, true);
  ev.setUint16(20, 0, true);

  const parts = [...chunks, ...central, eocd] as unknown as BlobPart[];
  return new Blob(parts, {
    type: "application/vnd.xmind.workbook",
  });
}

interface XMindTopic {
  id: string;
  class: "topic";
  title: string;
  structureClass?: string;
  children?: { attached: XMindTopic[] };
}

export function buildXMindBlob(data: MindMapData, sheetTitle = "画布 1"): Blob {
  const safeId = (prefix: string, id: string) =>
    `${prefix}-${String(id).replace(/[^a-zA-Z0-9_-]/g, "") || "x"}`;
  const toTopic = (id: string, depth: number): XMindTopic | null => {
    const node = data.nodes[id];
    if (!node) {
      return null;
    }
    const topic: XMindTopic = {
      id: safeId("t", id),
      class: "topic",
      title: oneLine(node.text),
    };
    if (depth === 0) {
      topic.structureClass =
        data.structure === "logic"
          ? "org.xmind.ui.logic.right"
          : data.structure === "org"
            ? "org.xmind.ui.org-chart.down"
            : "org.xmind.ui.map.unbalanced";
    }
    const kids = node.children
      .map((c) => toTopic(c, depth + 1))
      .filter((t): t is XMindTopic => !!t);
    if (kids.length) {
      topic.children = { attached: kids };
    }
    return topic;
  };
  const root = toTopic(data.rootId, 0) ?? {
    id: "t-root",
    class: "topic" as const,
    title: "思维脑图",
  };
  const content = [
    {
      id: "sheet-1",
      class: "sheet",
      title: sheetTitle,
      rootTopic: root,
    },
  ];
  const metadata = {
    creator: { name: "万象工坊", version: "1.0" },
    activeSheetId: "sheet-1",
  };
  const manifest = {
    "file-entries": {
      "content.json": {},
      "metadata.json": {},
    },
  };
  const enc = new TextEncoder();
  return zipStore([
    {
      name: "content.json",
      data: enc.encode(JSON.stringify(content)),
    },
    {
      name: "metadata.json",
      data: enc.encode(JSON.stringify(metadata)),
    },
    {
      name: "manifest.json",
      data: enc.encode(JSON.stringify(manifest)),
    },
  ]);
}

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawNode(ctx: CanvasRenderingContext2D, n: PositionedNode): void {
  const isRoot = n.depth === 0;
  const isMain = n.depth === 1;
  const radius = isRoot ? 14 : isMain ? 10 : 8;

  ctx.save();
  if (isRoot) {
    const grad = ctx.createLinearGradient(n.x, n.y, n.x + n.width, n.y + n.height);
    grad.addColorStop(0, "#4c6ef5");
    grad.addColorStop(0.58, "#7048e8");
    grad.addColorStop(1, "#9c36b5");
    ctx.fillStyle = grad;
  } else if (isMain) {
    ctx.fillStyle = n.color || "#4c6ef5";
  } else {
    ctx.fillStyle = "#ffffff";
  }
  ctx.shadowColor = "rgba(25, 25, 60, 0.14)";
  ctx.shadowBlur = isRoot ? 18 : 8;
  ctx.shadowOffsetY = isRoot ? 6 : 3;
  roundRectPath(ctx, n.x, n.y, n.width, n.height, radius);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  if (isMain) {
    // 顶部高光，贴近界面上的渐变质感和白字可读性
    ctx.save();
    roundRectPath(ctx, n.x, n.y, n.width, n.height, radius);
    ctx.clip();
    const hl = ctx.createLinearGradient(n.x, n.y, n.x, n.y + n.height);
    hl.addColorStop(0, "rgba(255,255,255,0.18)");
    hl.addColorStop(0.55, "rgba(255,255,255,0)");
    hl.addColorStop(1, "rgba(0,0,0,0.08)");
    ctx.fillStyle = hl;
    ctx.fillRect(n.x, n.y, n.width, n.height);
    ctx.restore();
  } else if (!isRoot) {
    ctx.save();
    roundRectPath(ctx, n.x, n.y, n.width, n.height, radius);
    ctx.clip();
    ctx.fillStyle = n.color || "#4c6ef5";
    ctx.fillRect(n.x, n.y, 3, n.height);
    ctx.restore();
  }

  if (!isRoot && !isMain) {
    roundRectPath(ctx, n.x + 0.5, n.y + 0.5, n.width - 1, n.height - 1, radius - 0.5);
    ctx.strokeStyle = "#e4e5ef";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.fillStyle = isRoot || isMain ? "#ffffff" : "#1b1b1f";
  ctx.textBaseline = "middle";
  ctx.textAlign = isRoot || isMain ? "center" : "left";
  ctx.font = `${n.fontWeight} ${n.fontSize}px ${FONT_STACK}`;
  const blockH = n.lines.length * n.lineHeight;
  const top = n.y + (n.height - blockH) / 2;
  const tx = isRoot || isMain ? n.x + n.width / 2 : n.x + n.padX;
  for (let i = 0; i < n.lines.length; i++) {
    const line = n.lines[i] || " ";
    ctx.fillText(line, tx, top + n.lineHeight * (i + 0.5));
  }
  ctx.restore();
}

export async function renderMindmapPng(
  data: MindMapData,
  layout: MindMapLayout,
  opts?: { scale?: number },
): Promise<Blob> {
  const allText = Object.values(data.nodes)
    .map((n) => n.text || "")
    .join("");
  try {
    const fontSet = document.fonts;
    if (fontSet) {
      await Promise.all([
        fontSet.load(`700 20px "鸿蒙黑体"`, allText).catch(() => null),
        fontSet.load(`400 14px "鸿蒙黑体"`, allText).catch(() => null),
      ]);
      await fontSet.ready.catch(() => null);
    }
  } catch {
    // 字体加载失败也继续画（回退系统字体）
  }

  const pad = 56;
  const b = layout.bounds;
  const worldW = Math.max(120, b.width);
  const worldH = Math.max(80, b.height);
  const outW = worldW + pad * 2;
  const outH = worldH + pad * 2;
  let scale = opts?.scale ?? 2;
  const maxDim = 8000;
  if (outW * scale > maxDim) {
    scale = maxDim / outW;
  }
  if (outH * scale > maxDim) {
    scale = Math.min(scale, maxDim / outH);
  }
  scale = Math.max(0.5, scale);

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(outW * scale);
  canvas.height = Math.ceil(outH * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("无法创建画布上下文");
  }
  ctx.scale(scale, scale);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);

  const dx = pad - b.minX;
  const dy = pad - b.minY;
  ctx.save();
  ctx.translate(dx, dy);

  for (const edge of layout.edges) {
    try {
      const path = new Path2D(edge.d);
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = edge.color;
      ctx.lineWidth = edge.width;
      ctx.lineCap = "round";
      ctx.stroke(path);
      ctx.restore();
    } catch {
      const from = layout.byId[edge.from];
      const to = layout.byId[edge.to];
      if (from && to) {
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = edge.color;
        ctx.lineWidth = edge.width;
        ctx.beginPath();
        ctx.moveTo(from.x + from.width / 2, from.y + from.height / 2);
        ctx.lineTo(to.x + to.width / 2, to.y + to.height / 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }
  // 先画更深层节点，让父节点盖在上面，层级更清晰
  const ordered = [...layout.nodes].sort((a, b2) => b2.depth - a.depth);
  for (const n of ordered) {
    drawNode(ctx, n);
  }
  ctx.restore();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("生成 PNG 失败"));
        }
      },
      "image/png",
    );
  });
}

export const mindmapExportApi = {
  toMarkdown: mindmapToMarkdown,
  toXMind: buildXMindBlob,
  toPng: renderMindmapPng,
  safeFileName,
  download: downloadBlob,
};

export type { MindMapData, MindMapLayout };
