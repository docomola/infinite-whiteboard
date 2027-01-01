/**
 * 带多地址回退与重试的 HTTPS/HTTP 请求器（零第三方依赖）。
 *
 * 背景：模型服务域名（如 maas-api.antdigital.com）在 DNS 返回多条 A 记录时，
 * 个别节点的 TLS 握手/写入会被立刻重置（ECONNRESET），而其它节点完全正常。
 * Node 原生 fetch（undici）只连解析得到的第一个地址，握手被重置后不会换地址重试，
 * 于是表现为「同一时刻同一 URL 时好时坏」。本模块用 node:https / node:http
 * 逐个尝试解析到的全部地址（保留 SNI 与 Host 校验、记录首选可用 IP、全部失败再重试一轮），
 * 避开异常节点，同时保留原有错误码供上层格式化为中文提示。
 */

import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { randomBytes } from "node:crypto";

const preferredIp = new Map(); // hostname -> 最近一次成功的 IP
const failedUntil = new Map(); // ip -> 失败冷却截止时间戳（毫秒）
const FAIL_COOLDOWN_MS = 60_000;
const NETWORK_ERROR_RE = /ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ECONNABORTED|EPIPE|socket hang up|fetch failed/i;

function escapeQuoted(s) {
  return String(s).replace(/"/g, '\\"').replace(/\r?\n/g, " ");
}

function hasHeader(headers, name) {
  const lower = name.toLowerCase();
  return Object.keys(headers || {}).some((k) => k.toLowerCase() === lower);
}

async function serializeBody(body, headers) {
  if (body == null) {
    return { buffer: null, headers };
  }
  if (typeof body === "string") {
    return { buffer: Buffer.from(body, "utf-8"), headers };
  }
  if (Buffer.isBuffer(body)) {
    return { buffer: body, headers };
  }
  if (body instanceof Uint8Array) {
    return { buffer: Buffer.from(body), headers };
  }
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const boundary = `----wbai${randomBytes(12).toString("hex")}`;
    const parts = [];
    for (const [name, value] of body.entries()) {
      const isBlob = value && typeof value === "object" && typeof value.arrayBuffer === "function";
      let head = `Content-Disposition: form-data; name="${escapeQuoted(name)}"`;
      if (isBlob) {
        const filename = value.name || "file";
        head += `; filename="${escapeQuoted(filename)}"`;
        const type = value.type || "application/octet-stream";
        parts.push(Buffer.from(`--${boundary}\r\n${head}\r\nContent-Type: ${type}\r\n\r\n`, "utf-8"));
        parts.push(Buffer.from(await value.arrayBuffer()));
        parts.push(Buffer.from("\r\n", "utf-8"));
      } else {
        parts.push(Buffer.from(`--${boundary}\r\n${head}\r\n\r\n${String(value)}\r\n`, "utf-8"));
      }
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`, "utf-8"));
    const outHeaders = { ...headers };
    if (!hasHeader(outHeaders, "content-type")) {
      outHeaders["Content-Type"] = `multipart/form-data; boundary=${boundary}`;
    }
    return { buffer: Buffer.concat(parts), headers: outHeaders };
  }
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    const outHeaders = { ...headers };
    if (!hasHeader(outHeaders, "content-type")) {
      outHeaders["Content-Type"] = "application/x-www-form-urlencoded;charset=UTF-8";
    }
    return { buffer: Buffer.from(body.toString(), "utf-8"), headers: outHeaders };
  }
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    return { buffer: Buffer.from(await body.arrayBuffer()), headers };
  }
  return { buffer: Buffer.from(String(body), "utf-8"), headers };
}

async function resolveAddresses(hostname) {
  if (net.isIP(hostname)) {
    return [hostname];
  }
  const list = await dns.promises.lookup(hostname, { all: true });
  const unique = [];
  for (const item of list) {
    if (item && item.address && !unique.includes(item.address)) {
      unique.push(item.address);
    }
  }
  if (!unique.length) {
    const err = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
    err.code = "ENOTFOUND";
    throw err;
  }
  return unique;
}

function orderCandidates(hostname, addresses) {
  const now = Date.now();
  const preferred = preferredIp.get(hostname);
  const weight = (ip) => {
    if (ip === preferred) return 0;
    const until = failedUntil.get(ip) || 0;
    return until > now ? 2 : 1;
  };
  return [...addresses].sort((a, b) => weight(a) - weight(b));
}

function sendOnce(parsedUrl, addr, { method, headers, bodyBuffer, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const isHttps = parsedUrl.protocol === "https:";
    const mod = isHttps ? https : http;
    const hostname = parsedUrl.hostname.replace(/^\[|\]$/g, "");
    const port = parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80;
    // 去掉调用方可能传入的 Host（大小写不定），统一由我们设置为原始域名
    const outHeaders = {};
    for (const [k, v] of Object.entries(headers || {})) {
      if (k.toLowerCase() === "host" || k.toLowerCase() === "connection") continue;
      outHeaders[k] = v;
    }
    outHeaders.Host = parsedUrl.host;
    const opts = {
      host: addr,
      port,
      path: `${parsedUrl.pathname || "/"}${parsedUrl.search || ""}`,
      method: method || "GET",
      headers: outHeaders,
      agent: false, // 每次新建连接，避免复用已被对端重置的空闲 socket
    };
    if (isHttps && !net.isIP(hostname)) {
      opts.servername = hostname;
    }
    let settled = false;
    let timer = null;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(arg);
    };
    let req;
    try {
      req = mod.request(opts, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          finish(resolve, {
            status: res.statusCode || 0,
            headers: res.headers || {},
            buffer: Buffer.concat(chunks),
          }),
        );
        res.on("error", (e) => finish(reject, e));
      });
    } catch (e) {
      finish(reject, e);
      return;
    }
    req.on("error", (e) => finish(reject, e));
    timer = setTimeout(() => {
      const e = new Error("请求超时");
      e.name = "AbortError";
      try {
        req.destroy();
      } catch {
        // ignore
      }
      finish(reject, e);
    }, Math.max(1, timeoutMs));
    if (bodyBuffer && bodyBuffer.length) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}

export function isNetworkError(err) {
  if (!err || err.name === "AbortError") return false;
  const raw = `${err.cause?.code || ""} ${err.code || ""} ${err.message || ""}`;
  return NETWORK_ERROR_RE.test(raw);
}

/**
 * 发送一次 HTTP(S) 请求并返回 { status, headers, buffer }。
 * - 自动解析域名全部地址并逐个尝试；成功过的地址记为优先。
 * - 网络类错误会在其它地址及下一轮重试；HTTP 非 2xx 原样返回给调用方处理。
 * - 全部地址失败时抛出最后一次错误（保留 code，供上层拼中文提示）。
 */
export async function requestRaw(url, { method = "GET", headers = {}, body = null, timeoutMs = 120000 } = {}) {
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    const err = new Error(`无效的 URL：${url}`);
    err.code = "ERR_INVALID_URL";
    throw err;
  }
  const { buffer: bodyBuffer, headers: finalHeaders } = await serializeBody(body, headers);
  let addresses;
  try {
    addresses = await resolveAddresses(parsedUrl.hostname.replace(/^\[|\]$/g, ""));
  } catch (e) {
    // 域名解析失败时尽量沿用原错误形态（保留 code=ENOTFOUND 等）
    throw e;
  }
  const deadline = Date.now() + Math.max(1000, timeoutMs);
  const maxRounds = 2;
  let lastErr = null;
  for (let round = 0; round < maxRounds; round++) {
    if (round > 0) {
      const remain = deadline - Date.now();
      if (remain < 600) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const candidates = orderCandidates(parsedUrl.hostname, addresses);
    for (const addr of candidates) {
      const remain = deadline - Date.now();
      if (remain <= 0) break;
      try {
        const res = await sendOnce(parsedUrl, addr, {
          method,
          headers: finalHeaders,
          bodyBuffer,
          timeoutMs: remain,
        });
        preferredIp.set(parsedUrl.hostname, addr);
        failedUntil.delete(addr);
        return res;
      } catch (e) {
        if (e?.name === "AbortError") {
          // 单次尝试用尽剩余时间：不再换地址
          lastErr = e;
          throw e;
        }
        if (!isNetworkError(e)) {
          throw e;
        }
        failedUntil.set(addr, Date.now() + FAIL_COOLDOWN_MS);
        lastErr = e;
      }
    }
  }
  throw lastErr || new Error("请求失败");
}

/** 便捷封装：返回 { status, ok, headers, data, text }，非 JSON 时 data 为 null */
export async function requestJson(url, opts = {}) {
  const res = await requestRaw(url, opts);
  const text = res.buffer.toString("utf-8");
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // 非 JSON 响应（例如网关 HTML 错误页）
  }
  const status = res.status || 0;
  return { status, ok: status >= 200 && status < 300, headers: res.headers, data, text };
}
