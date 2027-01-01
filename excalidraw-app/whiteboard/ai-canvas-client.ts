/**
 * AI 画板前端请求与图片工具：
 *  - requestAiImages：经本地桥接调用生图 / 参考图编辑（Key 只在设置里配置，由桥接转发）
 *  - chatCanvasAssistant：画布助手对话（支持 function calling 创建生图节点）
 *  - probeImageDims / compressDataUrlForNote / fileToDataUrl / downloadDataUrl 等图片工具
 */

import { getImageRequestConfig, getLlmRequestConfig } from "./ai/llmClient";

export interface GeneratedImageRaw {
  dataUrl: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  size?: string | null;
  revisedPrompt?: string;
}

export interface RequestAiImagesParams {
  prompt: string;
  model?: string;
  size?: string;
  n?: number;
  /** 参考图 dataURL 列表；非空时走 /images/edit（图生图） */
  referenceImages?: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface RequestAiImagesResult {
  images: GeneratedImageRaw[];
  model: string;
  mode: "generate" | "edit";
  elapsedMs: number;
}

async function fetchJson(url: string, body: unknown, timeoutMs: number, externalSignal?: AbortSignal): Promise<any> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      ctrl.abort();
    } else {
      externalSignal.addEventListener("abort", onAbort, { once: true });
    }
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `请求失败（HTTP ${res.status}）`);
    }
    return data;
  } catch (err: any) {
    if (timedOut) {
      throw new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒未响应）`);
    }
    if (err?.name === "AbortError" || externalSignal?.aborted) {
      const abortErr = new Error("已取消");
      abortErr.name = "AbortError";
      throw abortErr;
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onAbort);
    }
  }
}

/** 调用生图 / 参考图编辑（经本地桥接 /api/ai/v1/images/*，失败抛出可读中文错误） */
export async function requestAiImages(params: RequestAiImagesParams): Promise<RequestAiImagesResult> {
  const cfg = getImageRequestConfig();
  const refs = (params.referenceImages || []).filter((s) => typeof s === "string" && s.startsWith("data:image/"));
  const model = (params.model || cfg.model || "").trim();
  const body = {
    baseUrl: cfg.baseUrl,
    apiKey: cfg.apiKey,
    model,
    prompt: params.prompt,
    n: Math.max(1, Math.min(4, Math.round(params.n || 1))),
    size: params.size || "1024x1024",
    referenceImages: refs,
    timeoutMs: params.timeoutMs || cfg.timeoutMs || 180000,
  };
  const endpoint = refs.length ? "/api/ai/v1/images/edit" : "/api/ai/v1/images/generate";
  const data = await fetchJson(endpoint, body, (params.timeoutMs || cfg.timeoutMs || 180000) + 15000, params.signal);
  const images: GeneratedImageRaw[] = Array.isArray(data?.images) ? data.images : [];
  if (!images.length) {
    throw new Error("生图接口没有返回图片数据");
  }
  return {
    images,
    model: String(data?.model || model),
    mode: data?.mode === "edit" ? "edit" : "generate",
    elapsedMs: Number(data?.elapsedMs) || 0,
  };
}

export interface AssistantToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

/** 画布助手对话：走当前文本模型配置，可携带 tools（OpenAI 兼容 function calling） */
export async function chatCanvasAssistant(
  messages: { role: string; content: string }[],
  opts?: { tools?: any[]; toolChoice?: string; maxTokens?: number; temperature?: number; timeoutMs?: number },
): Promise<{ text: string; toolCalls?: AssistantToolCall[]; model?: string }> {
  const cfg = getLlmRequestConfig();
  const timeoutMs = opts?.timeoutMs || 120000;
  const body: Record<string, any> = {
    ...cfg,
    messages,
    maxTokens: opts?.maxTokens || 1200,
    temperature: typeof opts?.temperature === "number" ? opts.temperature : 0.5,
    timeoutMs,
  };
  if (opts?.tools && opts.tools.length) {
    body.tools = opts.tools;
    body.toolChoice = opts.toolChoice || "auto";
  }
  const data = await fetchJson("/api/ai/v1/llm/chat", body, timeoutMs + 15000);
  return {
    text: String(data?.text || ""),
    toolCalls: Array.isArray(data?.toolCalls) && data.toolCalls.length ? data.toolCalls : undefined,
    model: data?.model,
  };
}

/** 读取图片真实像素尺寸（用于卡片按真实比例展示） */
export function probeImageDims(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 1024, height: img.naturalHeight || 1024 });
    img.onerror = () => reject(new Error("图片解码失败"));
    img.src = dataUrl;
  });
}

/** 把 dataURL 转 Blob（用于下载 / 复制） */
export function dataUrlToBlob(dataUrl: string): Blob {
  const m = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(dataUrl);
  if (!m) {
    return new Blob([dataUrl], { type: "text/plain" });
  }
  const mime = m[1] || "application/octet-stream";
  if (m[2]) {
    const bin = atob(m[3]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(m[3])], { type: mime });
}

/** 下载 dataURL 为文件 */
export function downloadDataUrl(dataUrl: string | undefined, filename: string): boolean {
  if (!dataUrl) {
    return false;
  }
  try {
    const url = URL.createObjectURL(dataUrlToBlob(dataUrl));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch {
    return false;
  }
}

/** 用 canvas 把大图缩到指定最大边并重新编码（控制体积） */
export async function resizeImageDataUrl(
  dataUrl: string,
  maxDim: number,
  mime = "image/jpeg",
  quality = 0.82,
): Promise<{ dataUrl: string; width: number; height: number; bytes: number }> {
  const dims = await probeImageDims(dataUrl);
  const scale = Math.min(1, maxDim / Math.max(dims.width, dims.height));
  if (scale >= 1 && dataUrl.length < 260_000) {
    return { dataUrl, width: dims.width, height: dims.height, bytes: Math.round((dataUrl.length * 3) / 4) };
  }
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("图片解码失败"));
    el.src = dataUrl;
  });
  const w = Math.max(1, Math.round(dims.width * scale));
  const h = Math.max(1, Math.round(dims.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return { dataUrl, width: dims.width, height: dims.height, bytes: Math.round((dataUrl.length * 3) / 4) };
  }
  // 透明 PNG 转 JPEG 时铺白底，避免透明区域变黑
  if (mime === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(img, 0, 0, w, h);
  const out = canvas.toDataURL(mime, quality);
  return { dataUrl: out, width: w, height: h, bytes: Math.round((out.length * 3) / 4) };
}

/**
 * 生成适合插入笔记的图片 dataURL：笔记正文有 200k 字符上限，这里压到 720 边长 JPEG（约 60–120 KB），
 * 保证整张 dataURL 远小于上限、不会把笔记正文截断。
 */
export async function compressDataUrlForNote(dataUrl: string): Promise<{ dataUrl: string; width: number; height: number; bytes: number }> {
  try {
    let out = await resizeImageDataUrl(dataUrl, 720, "image/jpeg", 0.78);
    if (out.dataUrl.length > 150_000) {
      out = await resizeImageDataUrl(dataUrl, 560, "image/jpeg", 0.72);
    }
    if (out.dataUrl.length > 180_000) {
      out = await resizeImageDataUrl(dataUrl, 420, "image/jpeg", 0.68);
    }
    return out;
  } catch {
    return { dataUrl, width: 1024, height: 1024, bytes: Math.round((dataUrl.length * 3) / 4) };
  }
}

/** 读取本地图片文件为 dataURL（参考图上传用；超过 1600 边长会等比缩小） */
export async function fileToDataUrl(file: File): Promise<{ dataUrl: string; width: number; height: number; mime: string; bytes: number }> {
  if (!file.type || !file.type.startsWith("image/")) {
    throw new Error("只支持图片文件（PNG / JPEG / WebP / GIF）");
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error("图片过大（超过 12MB），请压缩后再试");
  }
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
  const dims = await probeImageDims(raw);
  if (Math.max(dims.width, dims.height) > 1600) {
    const resized = await resizeImageDataUrl(raw, 1600, "image/jpeg", 0.9);
    return { ...resized, mime: "image/jpeg" };
  }
  return {
    dataUrl: raw,
    width: dims.width,
    height: dims.height,
    mime: file.type || "image/png",
    bytes: file.size,
  };
}

/** 文件名安全化 */
export function safeFileName(raw: string, fallback = "AI画板"): string {
  const s = String(raw || "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return s || fallback;
}

/** 下载任意文本 / Blob */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
