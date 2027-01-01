#!/usr/bin/env node
/**
 * 万象工坊 MCP Server —— stdio 传输入口（零第三方依赖，符合 MCP JSON-RPC 2.0 规范）。
 *
 * 供 Claude Desktop / Cursor / WorkBuddy 等客户端配置为本地 MCP 子进程：
 *   { "command": "node", "args": [".../scripts/wb-mcp.mjs"], "env": { "WB_BRIDGE_URL": "http://127.0.0.1:4174" } }
 *
 * 工作方式：本进程通过 HTTP 把 MCP JSON-RPC 请求转发给正在运行的白板桥接服务（/api/ai/mcp），
 * 从而与浏览器实时画布（SSE）或离线文件共享同一套状态与幂等控制。
 * 若桥接暂时不可达，本地降级处理 initialize / ping / tools/list 保证客户端初始化握手成功，
 * tools/call 返回清晰的 isError 提示引导用户启动白板服务。
 *
 * 重要：stdio 通道严禁向 stdout 打印任何非协议文本（所有日志走 stderr）。
 */

import readline from "node:readline";

import { resolveBridgeConnection } from "./ai-bridge/connection.mjs";
import { handleMcpMessage } from "./ai-bridge/mcp.mjs";

const LOG_PREFIX = "[wb-mcp] ";
const log = (...args) => {
  process.stderr.write(LOG_PREFIX + args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ") + "\n");
};

// 支持环境变量预置（也会按需在连接失败时重新自动探测端口）
let cachedConn = null;
let resolvingPromise = null;

async function getConnection(forceRefresh = false) {
  if (cachedConn && !forceRefresh) {
    return cachedConn;
  }
  if (!resolvingPromise) {
    resolvingPromise = resolveBridgeConnection({
      url: process.env.WB_BRIDGE_URL,
      token: process.env.WB_AI_TOKEN,
    })
      .then((conn) => {
        cachedConn = conn;
        resolvingPromise = null;
        return conn;
      })
      .catch((err) => {
        resolvingPromise = null;
        throw err;
      });
  }
  return resolvingPromise;
}

function send(obj) {
  if (obj === null || obj === undefined) {
    return;
  }
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function forwardToBridge(message) {
  try {
    const conn = await getConnection(false);
    const doPost = async (connInfo) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 180000);
      try {
        const res = await fetch(`${connInfo.url}/api/ai/mcp`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            ...(connInfo.token ? { Authorization: `Bearer ${connInfo.token}` } : {}),
          },
          body: JSON.stringify(message),
          signal: controller.signal,
        });
        const text = await res.text();
        if (res.status === 202 || !text.trim()) {
          return null;
        }
        if (!res.ok) {
          throw new Error(`桥接 HTTP ${res.status}：${text.slice(0, 300)}`);
        }
        return JSON.parse(text);
      } finally {
        clearTimeout(timer);
      }
    };
    try {
      return await doPost(conn);
    } catch (err) {
      // 首次失败时强制刷新端口/token 再试一次（例如 dev 重启后端口变了）
      const fresh = await getConnection(true);
      return await doPost(fresh);
    }
  } catch (err) {
    log("转发失败，启用本地降级处理：", err?.message || String(err));
    return null;
  }
}

async function handleLine(line) {
  const trimmed = line.trim();
  if (!trimmed) {
    return;
  }
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: 非合法 JSON" } });
    return;
  }

  // 先尝试桥接 HTTP（能共享浏览器实时画布与离线文件能力）
  const forwarded = await forwardToBridge(message);
  if (forwarded !== null || message.id === undefined) {
    if (forwarded !== null) {
      send(forwarded);
    }
    return;
  }

  // 桥接离线时的本地降级响应
  const fallback = await handleMcpMessage(message, {
    callTool: async () => {
      throw new Error(
        "未连接到万象工坊本地桥接服务。请先启动白板 dev(3001) / preview(4174) 服务，或运行 node scripts/wb-ai-server.mjs 启动独立服务后重试。",
      );
    },
  });
  send(fallback);
}

// stdio 标准：换行分隔 JSON（newline-delimited JSON）
const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  void handleLine(line);
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

log("stdio MCP 服务已启动，正在探测本机白板桥接连接…");
getConnection(false)
  .then((c) => log(`已连接到白板桥接：${c.url}`))
  .catch(() => log("暂未发现桥接服务，将在收到请求时自动重试连接。"));
