/**
 * 万象工坊：文档保存快照（历史版本）。
 *
 * 每次成功保存到云端（手动保存 / 30 秒自动保存 / 另存为）都会把保存的那份文档内容
 * 记成一个快照；同一文件最多保留最近 30 个（按保存时间倒序），内容指纹相同的重复保存不重复记录。
 * 快照保存在本机 IndexedDB（infinite-whiteboard-history-db / wb-history），不占用云端文件大小。
 */

import { createStore, get, set } from "idb-keyval";

export const MAX_SNAPSHOTS = 30;

export interface DocSnapshot {
  id: string;
  /** 快照生成时间（= 保存时间） */
  savedAt: number;
  name: string;
  /** 序列化后的文档大小（字节，按 JSON 字符串长度估算） */
  size: number;
  /** 文档内容指纹：与上次保存相同则不再新增快照 */
  signature: string;
  /** Cloud.serializeDoc(doc) 的完整结果 */
  doc: any;
}

export interface SnapshotMeta {
  id: string;
  savedAt: number;
  name: string;
  size: number;
  pages: number;
  elements: number;
  /** 脑图节点总数（所有页面） */
  mindmapNodes: number;
  /** 笔记篇数 */
  notes: number;
  /** 笔记正文与标题总字数（近似字符数） */
  noteChars: number;
  /** AI 画板节点总数（所有页面） */
  aiNodes: number;
  /** AI 画板生成图片总数（所有页面） */
  aiImages: number;
}

// 注意：idb-keyval 的 createStore 会立刻以 store 名打开 / 创建版本 1 的数据库，
// 同一个库名只能有一个 store，所以历史快照单独用一个数据库，避免挤掉草稿的 wb-store。
const store = createStore("infinite-whiteboard-history-db", "wb-history");

const keyOf = (fileId: string) => `history:${fileId}`;

function newSnapId(): string {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function toMeta(snap: DocSnapshot): SnapshotMeta {
  const pages: any[] = Array.isArray(snap.doc?.pages) ? snap.doc.pages : [];
  let elements = 0;
  let mindmapNodes = 0;
  let notes = 0;
  let noteChars = 0;
  let aiNodes = 0;
  let aiImages = 0;
  for (const p of pages) {
    const els = p?.elements;
    if (Array.isArray(els)) {
      for (const el of els) {
        if (el && !el.isDeleted && !el.deleted) {
          elements++;
        }
      }
    }
    const mmNodes = p?.mindmap?.nodes;
    if (mmNodes && typeof mmNodes === "object") {
      mindmapNodes += Object.keys(mmNodes).length;
    }
    const nb = p?.notebook;
    if (nb && Array.isArray(nb.notes)) {
      notes += nb.notes.length;
      for (const n of nb.notes) {
        if (n && typeof n.markdown === "string") {
          noteChars += n.markdown.length + (n.title ? n.title.length : 0);
        }
      }
    }
    const ac = p?.aicanvas;
    if (ac && Array.isArray(ac.nodes)) {
      aiNodes += ac.nodes.length;
      for (const n of ac.nodes) {
        if (n && Array.isArray(n.images)) {
          aiImages += n.images.length;
        }
      }
    }
  }
  return {
    id: snap.id,
    savedAt: snap.savedAt,
    name: snap.name,
    size: snap.size,
    pages: pages.length,
    elements,
    mindmapNodes,
    notes,
    noteChars,
    aiNodes,
    aiImages,
  };
}

export async function listSnapshots(fileId: string): Promise<SnapshotMeta[]> {
  try {
    const arr = await get<DocSnapshot[]>(keyOf(fileId), store);
    if (!Array.isArray(arr)) {
      return [];
    }
    return arr.slice(0, MAX_SNAPSHOTS).map(toMeta);
  } catch {
    return [];
  }
}

export async function getSnapshot(
  fileId: string,
  snapshotId: string,
): Promise<DocSnapshot | null> {
  try {
    const arr = await get<DocSnapshot[]>(keyOf(fileId), store);
    if (!Array.isArray(arr)) {
      return null;
    }
    return arr.find((s) => s && s.id === snapshotId) ?? null;
  } catch {
    return null;
  }
}

/**
 * 新增一个保存快照：与最新快照内容指纹相同则跳过；否则插入到最前面并只保留最近 30 个。
 * 返回最新的快照列表（按时间倒序）。
 */
export async function pushSnapshot(
  fileId: string,
  input: { savedAt: number; name: string; signature: string; doc: any },
): Promise<SnapshotMeta[]> {
  let arr: DocSnapshot[] = [];
  try {
    const raw = await get<DocSnapshot[]>(keyOf(fileId), store);
    if (Array.isArray(raw)) {
      arr = raw;
    }
  } catch {
    arr = [];
  }
  if (arr.length && arr[0]?.signature === input.signature) {
    return arr.slice(0, MAX_SNAPSHOTS).map(toMeta);
  }
  let size = 0;
  try {
    size = JSON.stringify(input.doc ?? null).length;
  } catch {
    size = 0;
  }
  const snap: DocSnapshot = {
    id: newSnapId(),
    savedAt: input.savedAt,
    name: input.name,
    size,
    signature: input.signature,
    doc: input.doc,
  };
  const next = [snap, ...arr].slice(0, MAX_SNAPSHOTS);
  try {
    await set(keyOf(fileId), next, store);
  } catch {
    // 存储配额不足等：不影响保存本身
  }
  return next.map(toMeta);
}

export async function clearSnapshots(fileId: string): Promise<void> {
  try {
    await set(keyOf(fileId), [], store);
  } catch {
    // ignore
  }
}
