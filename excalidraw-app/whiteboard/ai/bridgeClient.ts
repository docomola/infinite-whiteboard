/**
 * 浏览器端桥接客户端与 window.WBAI JS SDK：
 *  - 连接 SSE（/api/ai/v1/events）接收外部 MCP / CLI / HTTP 下发的工具命令
 *  - 串行执行队列 + POST /results 回执，保证多命令不竞态
 *  - 8 秒心跳上报当前文档、活跃页、模式、模型默认参数（不含 API Key）
 *  - 挂载 window.WBAI（含 .v1 版本命名空间）：invoke / tools / register / generate / on / off / context
 */

import { TOOLS_MANIFEST } from "../../../scripts/ai-bridge/tools-manifest.mjs";

import * as WB from "../store";

import { executeAiTool, listAiToolsMeta, normalizeToolName, registerAiTool } from "./registry";
import { getPublicLlmDefaults } from "./llmClient";
import { emitAiEvent, getEffectiveCanvasBackgroundForPage, offAiEvent, onAiEvent } from "./tools";

const CLIENT_ID_KEY = "infinite-whiteboard:ai-client-id";

export function getAiClientId(): string {
  try {
    let id = sessionStorage.getItem(CLIENT_ID_KEY);
    if (!id) {
      id = `cli_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      sessionStorage.setItem(CLIENT_ID_KEY, id);
    }
    return id;
  } catch {
    return `cli_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function buildHeartbeatPayload() {
  const st = WB.getWhiteboardState();
  const active = st.doc.pages.find((p) => p.id === st.doc.activePageId) || st.doc.pages[0];
  return {
    clientId: getAiClientId(),
    docId: st.doc.id,
    docName: st.doc.name,
    activePageId: st.doc.activePageId,
    activePageName: active?.name,
    mode: st.mode,
    focused: typeof document.hasFocus === "function" ? document.hasFocus() : true,
    backgroundColor: getEffectiveCanvasBackgroundForPage(active),
    llmDefaults: getPublicLlmDefaults(),
  };
}

function needsServerGeneration(toolName: string, args: Record<string, any>): boolean {
  if (toolName === "wb_generate") {
    return true;
  }
  if (toolName === "wb_draw_shapes" && args.prompt && !args.elements && !args.convertedElements) {
    return true;
  }
  if (toolName === "wb_insert_mermaid" && args.prompt && !args.code) {
    return true;
  }
  if (toolName === "wb_set_mindmap" && args.prompt && !args.outline && !args.tree) {
    return true;
  }
  if (toolName === "wb_write_note" && args.prompt && typeof args.markdown !== "string") {
    return true;
  }
  return false;
}

async function invokeThroughBridge(toolName: string, args: Record<string, any>): Promise<any> {
  const res = await fetch("/api/ai/v1/invoke", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tool: toolName,
      args: { ...args, clientId: args.clientId || getAiClientId() },
      timeoutMs: 180000,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data && data.ok === false && data.error)) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

export function mountWindowSdk(): void {
  const invoke = async (toolName: string, args?: Record<string, any>) => {
    const normalized = normalizeToolName(toolName);
    const payload = args || {};
    if (needsServerGeneration(normalized, payload)) {
      return invokeThroughBridge(normalized, payload);
    }
    return executeAiTool(normalized, payload);
  };
  const v1 = {
    version: "1.0.0",
    invoke,
    tools: () => listAiToolsMeta(),
    register: (toolDef: any) => registerAiTool(toolDef),
    on: (event: string, cb: (payload: any) => void) => onAiEvent(event, cb),
    off: (event: string, cb: (payload: any) => void) => offAiEvent(event, cb),
    context: () => {
      const st = WB.getWhiteboardState();
      return {
        mode: st.mode,
        docId: st.doc.id,
        docName: st.doc.name,
        activePageId: st.doc.activePageId,
        pageCount: st.doc.pages.length,
        clientId: getAiClientId(),
      };
    },
    generate: async (opts: any) => {
      const res = await fetch("/api/ai/v1/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: getAiClientId(), ...(opts || {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      return data;
    },
  };
  (window as any).WBAI = { ...v1, v1: { ...v1 } };
}

declare global {
  interface Window {
    WBAI?: any;
    __WB_AI_BRIDGE_STOP__?: () => void;
  }
}

export function startAiBridgeClient(): () => void {
  // HMR / 重复挂载保护：先停止旧实例避免重复 EventSource
  if (typeof window.__WB_AI_BRIDGE_STOP__ === "function") {
    try {
      window.__WB_AI_BRIDGE_STOP__();
    } catch {
      // ignore
    }
  }
  mountWindowSdk();
  const clientId = getAiClientId();
  let es: EventSource | null = null;
  let stopped = false;
  let queue = Promise.resolve();

  const sendHeartbeat = () => {
    if (stopped) {
      return;
    }
    fetch("/api/ai/v1/clients/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildHeartbeatPayload()),
    }).catch(() => {
      // 桥接未启动时静默失败，下一轮重试
    });
  };

  const handleCommand = (rawData: string) => {
    let parsed: any;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }
    const { requestId, tool, args } = parsed || {};
    if (!requestId || !tool) {
      return;
    }
    // 串行队列：保证多命令按顺序执行，避免切页与写元素竞态
    queue = queue
      .then(async () => {
        let ok = true;
        let result: any = null;
        let error = "";
        try {
          result = await executeAiTool(tool, args || {});
        } catch (err: any) {
          ok = false;
          error = err?.message || String(err);
        }
        try {
          await fetch("/api/ai/v1/results", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              requestId,
              ok,
              result: ok ? result ?? null : undefined,
              error: ok ? undefined : error,
            }),
          });
        } catch (postErr) {
          console.warn("[WBAI] 命令回执发送失败：", postErr);
        }
      })
      .catch(() => {});
  };

  const connect = () => {
    if (stopped) {
      return;
    }
    try {
      es = new EventSource(`/api/ai/v1/events?clientId=${encodeURIComponent(clientId)}`);
      es.addEventListener("hello", () => {
        sendHeartbeat();
      });
      es.addEventListener("command", (ev: MessageEvent) => {
        handleCommand(ev.data);
      });
      es.onerror = () => {
        // EventSource 会自动重连（retry: 3000）
      };
    } catch {
      // ignore
    }
  };

  connect();
  sendHeartbeat();
  const hbTimer = window.setInterval(sendHeartbeat, 8000);

  // 订阅 store 变化，派发 SDK 事件（canvas:changed / page:switched）
  let prevActiveId = WB.getWhiteboardState().doc.activePageId;
  let prevDocKey = `${WB.getWhiteboardState().doc.id || ""}:${WB.getWhiteboardState().doc.name || ""}:${prevActiveId}`;
  let lastFastHbAt = 0;
  let fastHbTimer: number | null = null;
  const scheduleFastHeartbeat = () => {
    const now = Date.now();
    if (now - lastFastHbAt >= 1500) {
      lastFastHbAt = now;
      sendHeartbeat();
    } else if (!fastHbTimer) {
      fastHbTimer = window.setTimeout(() => {
        fastHbTimer = null;
        lastFastHbAt = Date.now();
        sendHeartbeat();
      }, 1500);
    }
  };
  window.addEventListener("wb:ai-config-changed", scheduleFastHeartbeat);

  let prevSignature = "";
  let emitTimer: number | null = null;
  const unsub = WB.subscribeWhiteboard(() => {
    const st = WB.getWhiteboardState();
    if (st.doc.activePageId !== prevActiveId) {
      prevActiveId = st.doc.activePageId;
      emitAiEvent("page:switched", { activePageId: prevActiveId });
    }
    const docKey = `${st.doc.id || ""}:${st.doc.name || ""}:${st.doc.activePageId || ""}`;
    if (docKey !== prevDocKey) {
      prevDocKey = docKey;
      scheduleFastHeartbeat();
    }
    if (emitTimer) {
      window.clearTimeout(emitTimer);
    }
    emitTimer = window.setTimeout(() => {
      const cur = WB.getWhiteboardState();
      const active = cur.doc.pages.find((p) => p.id === cur.doc.activePageId);
      const sig = `${active?.id}:${(active?.elements || []).length}:${(active?.elements || [])
        .slice(-5)
        .map((e: any) => `${e.id}:${e.version}:${e.x}:${e.y}`)
        .join(",")}:${active?.mindmap?.rootId || ""}:${active?.notebook?.activeNoteId || ""}`;
      if (sig !== prevSignature) {
        prevSignature = sig;
        emitAiEvent("canvas:changed", { activePageId: cur.doc.activePageId, pageCount: cur.doc.pages.length });
      }
    }, 400);
  });

  const onFocus = () => sendHeartbeat();
  window.addEventListener("focus", onFocus);

  const stop = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    window.clearInterval(hbTimer);
    if (emitTimer) {
      window.clearTimeout(emitTimer);
    }
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("wb:ai-config-changed", scheduleFastHeartbeat);
    if (fastHbTimer) {
      window.clearTimeout(fastHbTimer);
    }
    unsub();
    if (es) {
      es.close();
      es = null;
    }
  };
  window.__WB_AI_BRIDGE_STOP__ = stop;
  // 把 manifest 计数挂到调试对象上（便于诊断）
  (window as any).__WB_AI_BUILTIN_COUNT__ = TOOLS_MANIFEST.length;
  return stop;
}
