/**
 * 服务端生图适配层：OpenAI 兼容 Images API（文生图 / 参考图编辑）、模型列表与能力分类。
 * 零第三方依赖（Node 18+ 原生 fetch / FormData / Blob），由 index.mjs 挂到 /api/ai/v1/images/* 与 /llm/models。
 *
 * 适配约定：
 *  - POST {baseUrl}/images/generations  JSON: { model, prompt, n, size, response_format: "b64_json" }
 *  - POST {baseUrl}/images/edits        multipart/form-data: model / prompt / n / size / image(参考图)…
 *  - 响应同时兼容 { data: [{ b64_json }] } 与 { data: [{ url }] }：url 由服务端下载后统一转成 dataURL 返回，
 *    前端不必直连第三方 CDN（跨域 / 防盗链 / 过期签名都可规避）。
 */

import fs from "node:fs";
import path from "node:path";

import { resolveApiKey } from "./llm-server.mjs";
import { requestJson, requestRaw } from "./net-retry.mjs";

const DEFAULT_IMAGE_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_IMAGE_MODEL = "gpt-image-1";
const MAX_REF_IMAGES = 6;

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function readProviderFile(cloudDir) {
  try {
    const cfgPath = path.join(cloudDir, ".wb-ai-provider.json");
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
      if (cfg && typeof cfg === "object") {
        return cfg;
      }
    }
  } catch {
    // ignore
  }
  return {};
}

/** 文本 / 生图共用的 Base URL 归一化：允许用户直接粘贴 .../chat/completions 或 .../images/generations */
export function normalizeApiBaseUrl(raw) {
  let url = String(raw || "").trim().replace(/\/+$/, "");
  url = url.replace(/\/(chat\/completions|images\/generations|images\/edits|models)$/i, "");
  url = url.replace(/\/+$/, "");
  if (/:(?:11434)$/.test(url) && !/\/v1$/i.test(url)) {
    url = `${url}/v1`;
  }
  return url;
}

export function resolveImageBaseUrl(explicitBaseUrl, cloudDir) {
  const file = readProviderFile(cloudDir);
  const raw =
    String(explicitBaseUrl || "").trim() ||
    (process.env.WB_AI_IMAGE_BASE_URL || "").trim() ||
    (process.env.WB_AI_BASE_URL || "").trim() ||
    (typeof file.imageBaseUrl === "string" ? file.imageBaseUrl.trim() : "") ||
    (typeof file.baseUrl === "string" ? file.baseUrl.trim() : "") ||
    DEFAULT_IMAGE_BASE_URL;
  const normalized = normalizeApiBaseUrl(raw);
  return normalized || DEFAULT_IMAGE_BASE_URL;
}

export function resolveImageApiKey(cloudDir, explicitKey) {
  if (explicitKey && String(explicitKey).trim()) {
    return String(explicitKey).trim();
  }
  if (process.env.WB_AI_IMAGE_API_KEY && process.env.WB_AI_IMAGE_API_KEY.trim()) {
    return process.env.WB_AI_IMAGE_API_KEY.trim();
  }
  return resolveApiKey(cloudDir, "");
}

export function resolveImageModel(explicitModel, cloudDir) {
  const file = readProviderFile(cloudDir);
  const model =
    String(explicitModel || "").trim() ||
    (process.env.WB_AI_IMAGE_MODEL || "").trim() ||
    (typeof file.imageModel === "string" ? file.imageModel.trim() : "") ||
    DEFAULT_IMAGE_MODEL;
  return model;
}

function isLocalEndpoint(url) {
  return /127\.0\.0\.1|localhost|\[::1\]/i.test(String(url || ""));
}

function maskKey(key) {
  const s = String(key || "");
  if (!s) return "";
  if (s.length <= 8) return "****";
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// 图片格式处理
// ---------------------------------------------------------------------------

function detectMimeFromBuffer(buf) {
  if (!buf || buf.length < 4) {
    return "image/png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    return "image/jpeg";
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf.length > 12 && buf.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return "image/gif";
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return "image/bmp";
  }
  return "image/png";
}

function extFromMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  if (m.includes("bmp")) return "bmp";
  return "png";
}

function toBufferFromBase64(b64) {
  const clean = String(b64 || "").replace(/^data:[^;]+;base64,/i, "").trim();
  return Buffer.from(clean, "base64");
}

/** 解析 dataURL → { buffer, mime } */
export function parseDataUrlImage(input) {
  const s = String(input || "").trim();
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(s);
  if (!m) {
    return null;
  }
  const buffer = toBufferFromBase64(m[2]);
  if (!buffer.length) {
    return null;
  }
  return { buffer, mime: m[1].toLowerCase() };
}

async function fetchWithTimeout(url, init, timeoutMs, label = "请求") {
  try {
    const res = await requestJson(url, {
      method: (init && init.method) || "GET",
      headers: (init && init.headers) || {},
      body: init ? init.body : null,
      timeoutMs,
    });
    const data = res.data;
    const text = res.text;
    if (!res.ok) {
      const rawMsg =
        data?.error?.message ||
        data?.message ||
        (typeof data?.error === "string" ? data.error : "") ||
        data?.msg ||
        text.slice(0, 400) ||
        `HTTP ${res.status}`;
      const msg = typeof rawMsg === "string" ? rawMsg : JSON.stringify(rawMsg);
      const err = httpError(res.status, `${label}失败（HTTP ${res.status}）：${msg.slice(0, 500)}`);
      err.upstreamStatus = res.status;
      err.upstreamMessage = msg;
      throw err;
    }
    return data ?? text;
  } catch (err) {
    if (err?.name === "AbortError") {
      throw httpError(504, `${label}超时（${Math.round(timeoutMs / 1000)} 秒未响应）`);
    }
    if (err?.status) {
      throw err;
    }
    const code = err?.cause?.code || err?.code || "";
    const raw = `${code} ${err?.message || String(err)}`;
    if (/ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|socket hang up|fetch failed/i.test(raw)) {
      let host = "";
      try {
        host = new URL(url).host;
      } catch {
        host = String(url || "");
      }
      const reason =
        /ECONNRESET/i.test(raw)
          ? "连接被重置"
          : /ETIMEDOUT|EAI_AGAIN/i.test(raw)
          ? "连接超时"
          : /ENOTFOUND/i.test(raw)
          ? "域名解析失败"
          : /ECONNREFUSED/i.test(raw)
          ? "连接被拒绝"
          : "网络中断";
      throw httpError(502, `${label}失败：无法连接 ${host}（${reason}${code ? ` ${code}` : ""}），请检查本机网络 / 代理设置，或稍后重试`);
    }
    throw httpError(502, `${label}网络错误：${err?.message || String(err)}`);
  }
}

/** 下载远程图片 URL 并转 dataURL（带超时；供 url 型生图响应统一转换） */
async function downloadImageAsDataUrl(url, timeoutMs = 90000) {
  try {
    const res = await requestRaw(url, { method: "GET", timeoutMs });
    if (res.status < 200 || res.status >= 300) {
      throw httpError(502, `下载生成结果图片失败（HTTP ${res.status}）`);
    }
    const buffer = res.buffer;
    const headerMime = String(res.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    const mime = headerMime.startsWith("image/") ? headerMime : detectMimeFromBuffer(buffer);
    return { dataUrl: `data:${mime};base64,${buffer.toString("base64")}`, mime, bytes: buffer.length };
  } catch (err) {
    if (err?.name === "AbortError") {
      throw httpError(504, "下载生成结果图片超时");
    }
    if (err?.status) {
      throw err;
    }
    throw httpError(502, `下载生成结果图片失败：${err?.message || String(err)}`);
  }
}

function sizeStringToDims(size) {
  const m = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(String(size || "").trim());
  if (!m) {
    return null;
  }
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!(w > 0 && h > 0)) {
    return null;
  }
  return { width: w, height: h };
}

/** 把上游返回的 data 数组／对象统一成 [{ dataUrl, mime, bytes, width, height, size, revisedPrompt }] */
async function normalizeImageResponse(payload, timeoutMs) {
  let items = [];
  if (Array.isArray(payload?.data)) {
    items = payload.data;
  } else if (Array.isArray(payload?.images)) {
    items = payload.images;
  } else if (Array.isArray(payload?.output?.results)) {
    items = payload.output.results;
  } else if (payload?.data && typeof payload.data === "object") {
    items = [payload.data];
  }
  const out = [];
  for (const item of items) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const revisedPrompt = item.revised_prompt || item.revisedPrompt || undefined;
    const dims = sizeStringToDims(item.size);
    let dataUrl = "";
    let mime = "";
    let bytes = 0;
    const b64 = item.b64_json || item.b64 || item.base64 || null;
    if (typeof b64 === "string" && b64.trim()) {
      const buffer = toBufferFromBase64(b64);
      if (!buffer.length) continue;
      mime = detectMimeFromBuffer(buffer);
      bytes = buffer.length;
      dataUrl = `data:${mime};base64,${buffer.toString("base64")}`;
    } else if (typeof item.url === "string" && /^https?:\/\//i.test(item.url.trim())) {
      const dl = await downloadImageAsDataUrl(item.url.trim(), Math.min(timeoutMs, 90000));
      dataUrl = dl.dataUrl;
      mime = dl.mime;
      bytes = dl.bytes;
    } else {
      continue;
    }
    out.push({
      dataUrl,
      mime: mime || "image/png",
      bytes,
      width: dims?.width || null,
      height: dims?.height || null,
      size: item.size || (dims ? `${dims.width}x${dims.height}` : null),
      revisedPrompt: typeof revisedPrompt === "string" ? revisedPrompt : undefined,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 上游调用
// ---------------------------------------------------------------------------

async function callGenerations({ baseUrl, apiKey, model, prompt, n, size, timeoutMs, extra }) {
  const url = `${baseUrl}/images/generations`;
  const headers = { "Content-Type": "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const buildBody = (withResponseFormat) => {
    const body = { model, prompt, n };
    if (size) body.size = size;
    if (withResponseFormat) body.response_format = "b64_json";
    if (extra && typeof extra === "object") {
      for (const k of ["quality", "style", "seed", "negative_prompt", "steps", "guidance_scale"]) {
        if (extra[k] !== undefined && extra[k] !== null && extra[k] !== "") {
          body[k] = extra[k];
        }
      }
    }
    return body;
  };
  try {
    return await fetchWithTimeout(
      url,
      { method: "POST", headers, body: JSON.stringify(buildBody(true)) },
      timeoutMs,
      "生图请求",
    );
  } catch (err) {
    const msg = String(err?.upstreamMessage || err?.message || "");
    // 部分模型（如 OpenAI gpt-image-1）不接受 response_format 参数：去掉后重试一次
    if (err?.upstreamStatus === 400 && /response_format|response format/i.test(msg)) {
      return fetchWithTimeout(
        url,
        { method: "POST", headers, body: JSON.stringify(buildBody(false)) },
        timeoutMs,
        "生图请求",
      );
    }
    throw err;
  }
}

async function callEdits({ baseUrl, apiKey, model, prompt, n, size, timeoutMs, referenceImages, maskImage, extra }) {
  const refs = [];
  for (const raw of referenceImages.slice(0, MAX_REF_IMAGES)) {
    const parsed = parseDataUrlImage(raw);
    if (parsed) {
      refs.push(parsed);
      continue;
    }
    if (typeof raw === "string" && /^https?:\/\//i.test(raw.trim())) {
      const dl = await downloadImageAsDataUrl(raw.trim(), Math.min(timeoutMs, 60000));
      const p2 = parseDataUrlImage(dl.dataUrl);
      if (p2) refs.push(p2);
    }
  }
  if (!refs.length) {
    throw httpError(400, "参考图无效：请传入 data:image/...;base64 或 http(s) 图片地址");
  }
  const url = `${baseUrl}/images/edits`;
  const useArrayField = refs.length > 1 && /api\.openai\.com/i.test(baseUrl);
  const makeForm = (withResponseFormat) => {
    const form = new FormData();
    form.append("model", model);
    form.append("prompt", prompt);
    if (n) form.append("n", String(n));
    if (size) form.append("size", size);
    if (withResponseFormat) form.append("response_format", "b64_json");
    refs.forEach((ref, i) => {
      const blob = new Blob([ref.buffer], { type: ref.mime });
      const field = useArrayField ? "image[]" : "image";
      form.append(field, blob, `reference-${i + 1}.${extFromMime(ref.mime)}`);
    });
    if (maskImage) {
      const parsedMask = parseDataUrlImage(maskImage);
      if (parsedMask) {
        form.append("mask", new Blob([parsedMask.buffer], { type: parsedMask.mime }), `mask.${extFromMime(parsedMask.mime)}`);
      }
    }
    if (extra && typeof extra === "object") {
      for (const k of ["quality", "style", "seed"]) {
        if (extra[k] !== undefined && extra[k] !== null && extra[k] !== "") {
          form.append(k, String(extra[k]));
        }
      }
    }
    return form;
  };
  const headers = {};
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  try {
    return await fetchWithTimeout(url, { method: "POST", headers, body: makeForm(true) }, timeoutMs, "参考图生图请求");
  } catch (err) {
    const msg = String(err?.upstreamMessage || err?.message || "");
    if (err?.upstreamStatus === 400 && /response_format|response format/i.test(msg)) {
      return fetchWithTimeout(url, { method: "POST", headers, body: makeForm(false) }, timeoutMs, "参考图生图请求");
    }
    throw err;
  }
}

/**
 * 生图统一入口：
 *  - referenceImages 非空 → /images/edits（图生图 / 参考图编辑）
 *  - 否则 → /images/generations（文生图）
 */
export async function generateImages(opts = {}, cloudDir) {
  const baseUrl = resolveImageBaseUrl(opts.baseUrl, cloudDir);
  const apiKey = resolveImageApiKey(cloudDir, opts.apiKey);
  const model = resolveImageModel(opts.model, cloudDir);
  const prompt = String(opts.prompt ?? "").trim();
  const negativePrompt = String(opts.negativePrompt ?? "").trim();
  if (!prompt) {
    throw httpError(400, "缺少 prompt：请填写画面描述");
  }
  if (!apiKey && !isLocalEndpoint(baseUrl)) {
    throw httpError(
      400,
      "未配置生图 API Key：请打开「设置 → AI 设置…」，在「生图模型」里填写 Key（或勾选复用文本模型配置），或设置环境变量 WB_AI_IMAGE_API_KEY",
    );
  }
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 180000;
  const rawN = Number(opts.n ?? opts.count ?? 1);
  const n = Math.max(1, Math.min(4, Number.isFinite(rawN) ? Math.round(rawN) : 1));
  const size = String(opts.size || "").trim();
  const referenceImages = Array.isArray(opts.referenceImages)
    ? opts.referenceImages.filter((s) => typeof s === "string" && s.trim())
    : [];
  const extra = {};
  if (negativePrompt) extra.negative_prompt = negativePrompt;
  if (opts.quality) extra.quality = opts.quality;
  if (opts.seed !== undefined && opts.seed !== null && opts.seed !== "") extra.seed = opts.seed;

  const startedAt = Date.now();
  const payload = referenceImages.length
    ? await callEdits({
        baseUrl,
        apiKey,
        model,
        prompt,
        n,
        size,
        timeoutMs,
        referenceImages,
        maskImage: typeof opts.maskImage === "string" ? opts.maskImage : "",
        extra,
      })
    : await callGenerations({ baseUrl, apiKey, model, prompt, n, size, timeoutMs, extra });

  const images = await normalizeImageResponse(payload, timeoutMs);
  if (!images.length) {
    throw httpError(502, "生图接口返回成功，但响应里没有图片数据（data[].b64_json / data[].url 均为空）");
  }
  return {
    ok: true,
    model,
    mode: referenceImages.length ? "edit" : "generate",
    baseUrl,
    count: images.length,
    images,
    usage: payload?.usage ?? null,
    created: payload?.created ?? Math.floor(Date.now() / 1000),
    elapsedMs: Date.now() - startedAt,
  };
}

// ---------------------------------------------------------------------------
// 模型列表与能力分类
// ---------------------------------------------------------------------------

/** 按模型 id 猜测能力类别：image / audio / video / embed / text */
export function classifyModelKind(idRaw) {
  const id = String(idRaw || "").toLowerCase();
  if (!id) return "text";
  if (/(^|[-_./])(tts|audio|voice|speech|whisper|asr|realtime|music)([-_./]|$)/.test(id)) return "audio";
  if (/(^|[-_./])(video|sora|kling|hailuo|veo|t2v|i2v|seedance|video-gen)([-_./]|$)/.test(id)) return "video";
  if (/(^|[-_./])(embed|embedding|embeddings|rerank|reranker)([-_./]|$)/.test(id)) return "embed";
  if (
    /(^|[-_./])(image|images|image-gen|img|t2i|i2i|txt2img|flux|sd|sdxl|sd3|dall-?e|dalle|stable-diffusion|seedream|kolors|imagen|cogview|midjourney|wanx|wan2|happywan)([-_./]|$)/.test(
      id,
    ) ||
    /gpt-image|dall-?e|seedream|happywan|image[-_]?(gen|highspeed|turbo|pro)|h3[-_]?image/.test(id)
  ) {
    return "image";
  }
  return "text";
}

export async function listProviderModels(opts = {}, cloudDir) {
  const explicitBase = String(opts.baseUrl || "").trim();
  const rawBase =
    explicitBase ||
    process.env.WB_AI_BASE_URL ||
    readProviderFile(cloudDir).baseUrl ||
    DEFAULT_IMAGE_BASE_URL;
  const baseUrl = normalizeApiBaseUrl(rawBase) || DEFAULT_IMAGE_BASE_URL;
  const apiKey = String(opts.apiKey || "").trim() || resolveApiKey(cloudDir, "");
  if (!apiKey && !isLocalEndpoint(baseUrl)) {
    throw httpError(400, "读取模型列表需要 API Key：请先在设置里填写 Base URL 与 API Key");
  }
  const headers = { Accept: "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 20000;
  let payload;
  try {
    payload = await fetchWithTimeout(`${baseUrl}/models`, { method: "GET", headers }, timeoutMs, "获取模型列表");
  } catch (err) {
    throw httpError(err.status || 502, err.message || "获取模型列表失败");
  }
  const rawList = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : Array.isArray(payload) ? payload : [];
  const models = [];
  const seen = new Set();
  for (const item of rawList) {
    const id = typeof item === "string" ? item : String(item?.id || item?.model || item?.name || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const kind = classifyModelKind(id);
    models.push({
      id,
      displayName: typeof item === "object" && item ? String(item.display_name || item.displayName || item.name || id) : id,
      kind,
      createdAt: typeof item === "object" && item ? item.created_at || item.created || null : null,
      maxTokens: typeof item === "object" && item ? item.max_tokens || item.maxTokens || null : null,
      maxInputTokens: typeof item === "object" && item ? item.max_input_tokens || null : null,
    });
  }
  const imageModels = models.filter((m) => m.kind === "image").map((m) => m.id);
  const textModels = models.filter((m) => m.kind === "text").map((m) => m.id);
  return {
    ok: true,
    baseUrl,
    total: models.length,
    models,
    imageModels,
    textModels,
  };
}

export function getServerImageStatus(cloudDir) {
  const key = resolveImageApiKey(cloudDir, "");
  return {
    hasImageKey: !!key,
    keyMask: maskKey(key),
    envImageKeyConfigured: !!(process.env.WB_AI_IMAGE_API_KEY && process.env.WB_AI_IMAGE_API_KEY.trim()),
    envKeyConfigured: !!(process.env.WB_AI_API_KEY && process.env.WB_AI_API_KEY.trim()),
    defaultImageBaseUrl: resolveImageBaseUrl("", cloudDir),
    defaultImageModel: resolveImageModel("", cloudDir),
  };
}
