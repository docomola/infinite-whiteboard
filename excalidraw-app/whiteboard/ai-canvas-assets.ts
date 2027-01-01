/**
 * AI 画板图片资源库（IndexedDB）。
 *
 * - 生成的图片体积较大（1024 级 JPEG/PNG 约 0.1–1 MB），实时文档里保留 dataURL 以便云端文件 / 导出可移植；
 * - 每次保存的 30 个历史快照只保留 assetId，不重复存 base64：保存快照前把 dataURL 写入资源库并从快照副本移除，
 *   恢复快照后再按 assetId 从资源库还原，避免 30 份快照把浏览器存储撑爆。
 */

import { createStore, get, set } from "idb-keyval";

import type { AiCanvasData, AiCanvasImage, AiCanvasRef } from "./ai-canvas";

const store = createStore("infinite-whiteboard-ai-assets-db", "wb-ai-assets");

/** 内容哈希（双 32 位 FNV-1a + 长度），同一张图得到同一个 assetId，天然去重 */
export function computeAssetId(dataUrl: string): string {
  let h1 = 0x811c9dc5 | 0;
  let h2 = 0x9747b28c | 0;
  for (let i = 0; i < dataUrl.length; i++) {
    const c = dataUrl.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) | 0;
    h2 = (h2 + c) | 0;
    h2 = Math.imul(h2 ^ (h2 >>> 15), 0x2c1b3c6d);
    h2 = Math.imul(h2 ^ (h2 >>> 12), 0x297a2d39);
  }
  return `a${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}_${dataUrl.length.toString(36)}`;
}

/** 写入资源库（已存在同内容则直接复用），返回 assetId */
export async function saveAsset(dataUrl: string): Promise<string> {
  const id = computeAssetId(dataUrl);
  try {
    const exists = await get<string>(id, store);
    if (!exists) {
      await set(id, dataUrl, store);
    }
  } catch {
    // 存储不可用（隐私模式等）时忽略：实时文档仍然带 dataURL
  }
  return id;
}

export async function loadAsset(assetId: string): Promise<string | null> {
  if (!assetId) {
    return null;
  }
  try {
    const v = await get<string>(assetId, store);
    return typeof v === "string" && v.startsWith("data:image/") ? v : null;
  } catch {
    return null;
  }
}

/** 为 AI 画板数据中缺少 dataUrl 的图片 / 参考图（如快照恢复）按 assetId 补回原图 */
export async function hydrateAiCanvas(data: AiCanvasData): Promise<AiCanvasData> {
  const missing = new Set<string>();
  for (const n of data.nodes) {
    for (const img of n.images || []) {
      if (!img.dataUrl && img.assetId) {
        missing.add(img.assetId);
      }
    }
    for (const ref of n.refs || []) {
      if (!ref.dataUrl && ref.assetId) {
        missing.add(ref.assetId);
      }
    }
  }
  if (!missing.size) {
    return data;
  }
  const resolved = new Map<string, string>();
  await Promise.all(
    [...missing].map(async (id) => {
      const url = await loadAsset(id);
      if (url) {
        resolved.set(id, url);
      }
    }),
  );
  if (!resolved.size) {
    return data;
  }
  let changed = false;
  const nodes = data.nodes.map((n) => {
    let nodeChanged = false;
    const images: AiCanvasImage[] = (n.images || []).map((img) => {
      if (!img.dataUrl && img.assetId && resolved.has(img.assetId)) {
        nodeChanged = true;
        return { ...img, dataUrl: resolved.get(img.assetId) as string };
      }
      return img;
    });
    const refs: AiCanvasRef[] = (n.refs || []).map((ref) => {
      if (!ref.dataUrl && ref.assetId && resolved.has(ref.assetId)) {
        nodeChanged = true;
        return { ...ref, dataUrl: resolved.get(ref.assetId) as string };
      }
      return ref;
    });
    if (!nodeChanged) {
      return n;
    }
    changed = true;
    return { ...n, images, refs };
  });
  return changed ? { ...data, nodes } : data;
}

/** 收集 AI 画板数据里全部 dataURL（导出 / 复制用） */
export function collectAiCanvasDataUrls(data: AiCanvasData): string[] {
  const out: string[] = [];
  for (const n of data.nodes) {
    for (const img of n.images || []) {
      if (img.dataUrl) out.push(img.dataUrl);
    }
    for (const ref of n.refs || []) {
      if (ref.dataUrl) out.push(ref.dataUrl);
    }
  }
  return out;
}

/**
 * 保存历史快照前处理：把文档里各页 aicanvas 的 dataURL 写入资源库后从快照副本中剥离，
 * 大幅缩减快照体积（30 个快照不再重复保存 30 份 base64 图片）。
 * 传入的是可修改的文档副本，返回同一对象。
 */
export async function stripDocSnapshotAssets(doc: any): Promise<any> {
  const pages = Array.isArray(doc?.pages) ? doc.pages : [];
  for (const p of pages) {
    const ac = p?.aicanvas;
    if (!ac || !Array.isArray(ac.nodes)) {
      continue;
    }
    for (const node of ac.nodes) {
      for (const img of Array.isArray(node.images) ? node.images : []) {
        if (img && img.dataUrl) {
          if (!img.assetId) {
            img.assetId = await saveAsset(img.dataUrl);
          } else {
            await saveAsset(img.dataUrl);
          }
          delete img.dataUrl;
        }
      }
      for (const ref of Array.isArray(node.refs) ? node.refs : []) {
        if (ref && ref.dataUrl) {
          if (!ref.assetId) {
            ref.assetId = await saveAsset(ref.dataUrl);
          } else {
            await saveAsset(ref.dataUrl);
          }
          delete ref.dataUrl;
        }
      }
    }
  }
  return doc;
}
