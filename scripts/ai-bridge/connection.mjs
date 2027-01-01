/**
 * 桥接服务连接自动发现（CLI / MCP stdio 共用）：
 *  - 优先显式传入的 url / token 或环境变量 WB_BRIDGE_URL / WB_AI_TOKEN
 *  - 自动探测本机常见端口（4174 preview / 3001 dev / 4180 独立服务）
 *  - 从目标服务 /api/ai/v1/health 返回的 tokenFile 自动读取对应令牌（本机零配置）
 *  - 兜底读取 os.tmpdir()/infinite-whiteboard-bridge.json 指针文件
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_PORTS = [4174, 3001, 4180, 4173, 5173];

function normalizeUrl(u) {
  return String(u || "").trim().replace(/\/+$/, "");
}

async function fetchJsonQuick(url, opts = {}, timeoutMs = 1800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // ignore
    }
    return { ok: res.ok, status: res.status, data, text };
  } finally {
    clearTimeout(timer);
  }
}

export function readTokenFromFile(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return "";
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    return typeof parsed?.token === "string" ? parsed.token : "";
  } catch {
    return "";
  }
}

export async function resolveBridgeConnection(options = {}) {
  const explicitToken = options.token || process.env.WB_AI_TOKEN || "";
  const explicitUrl = normalizeUrl(options.url || process.env.WB_BRIDGE_URL || "");

  const candidates = [];
  if (explicitUrl) {
    candidates.push(explicitUrl);
  } else {
    for (const p of DEFAULT_PORTS) {
      candidates.push(`http://127.0.0.1:${p}`);
    }
  }

  // 先读取全局指针文件，把最近活跃的桥接地址排到最前
  const globalPointer = path.join(os.tmpdir(), "infinite-whiteboard-bridge.json");
  let pointerInfo = null;
  if (fs.existsSync(globalPointer)) {
    try {
      pointerInfo = JSON.parse(fs.readFileSync(globalPointer, "utf-8"));
      if (!explicitUrl && pointerInfo?.url) {
        const pUrl = normalizeUrl(pointerInfo.url);
        if (!candidates.includes(pUrl)) {
          candidates.unshift(pUrl);
        }
      }
    } catch {
      // ignore
    }
  }

  const errors = [];
  for (const base of candidates) {
    try {
      const r = await fetchJsonQuick(`${base}/api/ai/v1/health`, { method: "GET" }, 1800);
      if (r.ok && r.data?.ok && r.data.service === "infinite-whiteboard-ai") {
        let token = explicitToken;
        if (!token) {
          token = readTokenFromFile(r.data.tokenFile);
        }
        if (!token && pointerInfo?.url && normalizeUrl(pointerInfo.url) === base) {
          token = pointerInfo.token || "";
        }
        if (!token) {
          token =
            readTokenFromFile(path.join(process.env.WB_CLOUD_DIR || "", ".wb-ai-bridge.json")) || "";
        }
        return { url: base, token, health: r.data, tokenSource: explicitToken ? "explicit" : r.data.tokenFile || "pointer" };
      }
      errors.push(`${base}: HTTP ${r.status}`);
    } catch (err) {
      errors.push(`${base}: ${err?.name === "AbortError" ? "连接超时" : err?.message || "不可达"}`);
    }
  }

  const err = new Error(
    `未找到正在运行的无限白板 AI 桥接服务。请先启动白板服务（vite dev / vite preview 或 scripts/wb-ai-server.mjs），或用 --url 指定地址。\n探测详情：${errors.join("；")}`,
  );
  err.code = "BRIDGE_UNREACHABLE";
  throw err;
}
