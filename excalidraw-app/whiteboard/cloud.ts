/**
 * 无限白板：云端文件读写（同源 REST，与部署端 nginx WebDAV 配置一致）。
 *
 * 云端把每个白板存成一个 JSON 文件：
 *   <encodeURIComponent(文件名)>.<文件 id>.json
 * 这样文件列表只需要目录索引（autoindex JSON）就能拿到文件名，不需要额外元数据接口。
 */

import { WB_FORMAT } from "./types";

import type { CloudFileEntry } from "./types";

const API_BASE = "/api/files";
const ID_RE = /^[a-z0-9]{6,16}$/i;

export function randomId(length = 8): string {
  let out = "";
  while (out.length < length) {
    out += Math.random().toString(36).slice(2);
  }
  return out.slice(0, length);
}

/** 文件名：去掉路径/控制字符、首尾空白，限长 60 */
export function sanitizeDocName(raw: string): string {
  let name = String(raw ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) {
    name = "未命名白板";
  }
  if (name.length > 60) {
    name = name.slice(0, 60);
  }
  return name;
}

export function buildRemoteFileName(name: string, id: string): string {
  return `${encodeURIComponent(sanitizeDocName(name))}.${id}.json`;
}

export function parseRemoteFileName(
  fileName: string,
): { name: string; id: string } | null {
  if (!fileName || !fileName.toLowerCase().endsWith(".json")) {
    return null;
  }
  const base = fileName.slice(0, -".json".length);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) {
    return null;
  }
  const encodedName = base.slice(0, dot);
  const id = base.slice(dot + 1);
  if (!ID_RE.test(id)) {
    return null;
  }
  let name = encodedName;
  try {
    name = decodeURIComponent(encodedName);
  } catch {
    // keep raw
  }
  return { name, id };
}

interface RawIndexEntry {
  name?: string;
  type?: string;
  size?: number;
  mtime?: string | number;
}

function parseMtime(value: unknown): number | null {
  if (typeof value === "number" && isFinite(value)) {
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === "string" && value) {
    const ms = Date.parse(value);
    return isFinite(ms) ? ms : null;
  }
  return null;
}

/** 列出云端文件（按修改时间倒序） */
export async function fetchCloudList(): Promise<CloudFileEntry[]> {
  const res = await fetch(`${API_BASE}/`, {
    method: "GET",
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`读取云端列表失败（HTTP ${res.status}）`);
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("云端目录没有返回 JSON 列表（请确认服务端已开启 autoindex_format json）");
  }
  const arr: RawIndexEntry[] = Array.isArray(data)
    ? (data as RawIndexEntry[])
    : Array.isArray((data as any)?.entries)
    ? ((data as any).entries as RawIndexEntry[])
    : [];
  const out: CloudFileEntry[] = [];
  const seen = new Set<string>();
  for (const raw of arr) {
    if (!raw || typeof raw.name !== "string") {
      continue;
    }
    if (raw.type && raw.type !== "file") {
      continue;
    }
    const parsed = parseRemoteFileName(raw.name);
    if (!parsed || seen.has(raw.name)) {
      continue;
    }
    seen.add(raw.name);
    out.push({
      id: parsed.id,
      name: parsed.name,
      remoteFileName: raw.name,
      size: typeof raw.size === "number" ? raw.size : 0,
      mtime: parseMtime(raw.mtime),
    });
  }
  out.sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0));
  return out;
}

export async function fetchCloudDoc(remoteFileName: string): Promise<any> {
  const res = await fetch(
    `${API_BASE}/${encodeURIComponent(remoteFileName)}`,
    {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" },
    },
  );
  if (res.status === 404) {
    throw new Error("云端文件不存在（可能已被删除）");
  }
  if (!res.ok) {
    throw new Error(`读取失败（HTTP ${res.status}）`);
  }
  const data = await res.json();
  if (!data || typeof data !== "object") {
    throw new Error("文件内容无法识别");
  }
  return data;
}

export function serializeDoc(doc: any): any {
  return {
    format: WB_FORMAT,
    version: doc.version,
    id: doc.id,
    name: doc.name,
    activePageId: doc.activePageId,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    pages: (doc.pages || []).map((p: any) => ({
      id: p.id,
      name: p.name,
      elements: p.elements || [],
      files: p.files || {},
      appState: {
        viewBackgroundColor: p.appState?.viewBackgroundColor ?? "#ffffff",
      },
      viewport: {
        scrollX: p.viewport?.scrollX ?? 0,
        scrollY: p.viewport?.scrollY ?? 0,
        zoom: { value: p.viewport?.zoom?.value ?? 1 },
      },
      ...(p.mindmap ? { mindmap: p.mindmap } : {}),
      ...(p.notebook ? { notebook: p.notebook } : {}),
      ...(p.aicanvas ? { aicanvas: p.aicanvas } : {}),
    })),
  };
}

export async function putCloudDoc(
  remoteFileName: string,
  payload: unknown,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/${encodeURIComponent(remoteFileName)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    if (res.status === 413) {
      throw new Error("文件太大，服务器拒绝保存（HTTP 413）");
    }
    throw new Error(`保存失败（HTTP ${res.status}）`);
  }
}

export async function deleteCloudDoc(remoteFileName: string): Promise<void> {
  const res = await fetch(
    `${API_BASE}/${encodeURIComponent(remoteFileName)}`,
    { method: "DELETE" },
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`删除失败（HTTP ${res.status}）`);
  }
}
