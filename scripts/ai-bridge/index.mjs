/**
 * 无限白板本地 AI 桥接服务核心（纯 Node，零第三方依赖）。
 * 同时挂载到：
 *  1. Vite dev (configureServer) 与 preview (configurePreviewServer) 中间件
 *  2. 独立服务器脚本 scripts/wb-ai-server.mjs（http.createServer）
 *
 * 路由前缀：/api/ai/v1/* 与 MCP 端点 /api/ai/mcp。
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { TOOLS_MANIFEST, getToolMeta } from "./tools-manifest.mjs";
import { assertValidJsonSchema } from "./json-schema.mjs";
import { OfflineDocStore, executeOfflineToolOnDoc, parseRemoteFileName } from "./offline-doc.mjs";
import { chatWithProvider, detectLocalClis, getServerLlmStatus, resolveApiKey } from "./llm-server.mjs";
import { generateImages, getServerImageStatus, listProviderModels } from "./image-server.mjs";
import { createGenerator } from "./generate-server.mjs";
import { buildOpenApiSpec } from "./openapi.mjs";
import { handleMcpBatch } from "./mcp.mjs";
import { extractNoteTitle } from "./transforms.mjs";

const MAX_BODY_BYTES = 50 * 1024 * 1024;

export function createAiBridge(options = {}) {
  const cloudDir = path.resolve(options.cloudDir || process.env.WB_CLOUD_DIR || path.join(process.cwd(), ".wb-cloud"));
  const docsDir = options.docsDir ? path.resolve(options.docsDir) : path.resolve(process.cwd(), "../docs/ai");
  const strictAuth = options.strictAuth === true;
  const startedAt = Date.now();
  const tokenFile = path.join(cloudDir, ".wb-ai-bridge.json");
  const globalPointerFile = path.join(os.tmpdir(), "infinite-whiteboard-bridge.json");
  const offlineStore = new OfflineDocStore(cloudDir);

  fs.mkdirSync(cloudDir, { recursive: true });

  // ---------------- Token 管理 ----------------
  let token = options.token || process.env.WB_AI_TOKEN || "";
  if (!token && fs.existsSync(tokenFile)) {
    try {
      const existing = JSON.parse(fs.readFileSync(tokenFile, "utf-8"));
      if (existing && typeof existing.token === "string" && existing.token.length >= 16) {
        token = existing.token;
      }
    } catch {
      // regenerate below
    }
  }
  if (!token) {
    token = crypto.randomBytes(24).toString("hex");
  }

  let lastWrittenUrl = "";
  let lastPointerWrite = 0;
  function persistTokenFiles(req) {
    const hostHeader = req?.headers?.host || options.publicHost || "127.0.0.1:4174";
    const proto = (req?.headers?.["x-forwarded-proto"] || "http").toString().split(",")[0].trim();
    const url = `${proto}://${hostHeader}`;
    const now = Date.now();
    if (url !== lastWrittenUrl || now - lastPointerWrite > 15000) {
      lastWrittenUrl = url;
      lastPointerWrite = now;
      const payload = { url, token, cloudDir, pid: process.pid, updatedAt: now, version: "1.0.0" };
      try {
        const tmp = `${tokenFile}.tmp-${process.pid}`;
        fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: "utf-8", mode: 0o600 });
        fs.renameSync(tmp, tokenFile);
      } catch {
        // ignore token write failure
      }
      try {
        fs.writeFileSync(globalPointerFile, JSON.stringify(payload, null, 2), { encoding: "utf-8", mode: 0o600 });
      } catch {
        // ignore global pointer failure
      }
    }
  }
  // 启动即写入一次 token 文件，确保 CLI 立即可读
  persistTokenFiles(null);

  // ---------------- SSE 客户端与命令队列 ----------------
  const clients = new Map(); // clientId -> { id, res, lastSeen, focused, lastActiveAt, docId, docName, activePageId, mode, url, connectedAt, llmDefaults, backgroundColor }
  const pending = new Map(); // requestId -> { resolve, reject, timer, clientId, tool }
  const inflight = new Map(); // idemKey -> Promise
  const resultCache = new Map(); // idemKey -> { value, expiresAt }

  function cleanupCaches() {
    const now = Date.now();
    for (const [k, v] of resultCache) {
      if (v.expiresAt <= now) {
        resultCache.delete(k);
      }
    }
    for (const [id, c] of clients) {
      if (now - c.lastSeen > 120000 && !c.connected) {
        clients.delete(id);
      }
    }
  }
  const cacheTimer = setInterval(cleanupCaches, 30000);
  cacheTimer.unref?.();

  function broadcastSseEvent(event, dataObj) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(dataObj)}\n\n`;
    for (const c of clients.values()) {
      if (c.connected && c.res.writable) {
        try {
          c.res.write(payload);
        } catch {
          // ignore write error
        }
      }
    }
  }

  function getOnlineClients() {
    const now = Date.now();
    return [...clients.values()].filter((c) => c.connected || now - c.lastSeen < 45000);
  }

  function getOpenDocIds() {
    const ids = new Set();
    for (const c of getOnlineClients()) {
      if (c.docId) {
        ids.add(c.docId);
      }
    }
    return ids;
  }

  function isLiveSseClient(c) {
    if (!c || !c.connected || !c.res) {
      return false;
    }
    const res = c.res;
    if (res.writableEnded || res.destroyed) {
      return false;
    }
    const sock = res.socket;
    if (sock && (sock.destroyed || sock.writable === false)) {
      return false;
    }
    return true;
  }

  function getConnectedClients() {
    return getOnlineClients().filter(isLiveSseClient);
  }

  function pickTargetClient(preferredClientId) {
    // 只选择 SSE 实时通道当前真正在线的客户端；已断开但仍在 45s 心跳保护期内的客户端
    // 仅用于 getOpenDocIds() 防离线覆盖判断，绝不作为命令执行目标。
    const online = getConnectedClients();
    if (!online.length) {
      return null;
    }
    if (preferredClientId) {
      const found = online.find((c) => c.id === preferredClientId);
      return found || null;
    }
    const now = Date.now();
    return [...online].sort((a, b) => {
      const score = (c) =>
        (c.focused ? 1000 : 0) +
        Math.max(0, 100000 - Math.min(100000, now - (c.lastActiveAt || c.lastSeen)));
      return score(b) - score(a);
    })[0];
  }

  function sendToClient(client, tool, args, timeoutMs = 120000) {
    if (!client || !client.connected || !client.res) {
      throw new Error("目标画布客户端未连接实时通道");
    }
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        const err = new Error(`画布执行命令 ${tool} 超时（${Math.round(timeoutMs / 1000)} 秒未收到浏览器回执）`);
        err.code = "COMMAND_TIMEOUT";
        reject(err);
      }, timeoutMs);
      pending.set(requestId, { resolve, reject, timer, clientId: client.id, tool });
      try {
        client.res.write(`event: command\nid: ${requestId}\ndata: ${JSON.stringify({ requestId, tool, args })}\n\n`);
      } catch (err) {
        clearTimeout(timer);
        pending.delete(requestId);
        reject(err);
      }
    });
  }

  function hasLiveClient() {
    return getConnectedClients().length > 0;
  }

  function getFallbackLlmFromClients() {
    const online = getOnlineClients();
    for (const c of online) {
      if (c.llmDefaults && typeof c.llmDefaults === "object") {
        return c.llmDefaults;
      }
    }
    return null;
  }

  // ---------------- 生成器 ----------------
  const generator = createGenerator({
    // 内部子调用（元素转换 / 状态读取 / 最终写入）不继承外层 requestId，避免重试转换命中缓存；最终写入单独传入 requestId
    invokeTool: (name, args, ctx) => invokeTool(name, args, { ...ctx, internal: true, requestId: undefined }),
    hasLiveClient,
    getFallbackLlm: getFallbackLlmFromClients,
    cloudDir,
  });

  // ---------------- 工具执行核心 ----------------
  async function runLocalOrRemote(toolName, args, ctx) {
    const tool = getToolMeta(toolName);

    // 内部转换工具：只在浏览器里执行
    if (toolName === "__wb_convert") {
      const client = pickTargetClient(args.clientId || ctx.clientId);
      if (!client) {
        throw new Error("没有在线浏览器可执行元素转换");
      }
      return sendToClient(client, "__wb_convert", args, ctx.timeoutMs || 90000);
    }

    if (!tool) {
      // 非内置清单工具：可能是页面通过 WBAI.register 动态注册的自定义工具。
      // 优先下发给在线浏览器客户端执行（浏览器 registry 会按自定义 inputSchema 校验并调用 handler）；
      // 仅在没有任何在线客户端时才报「未知的工具」。
      const customTarget = pickTargetClient(args.clientId || ctx.clientId);
      if (customTarget) {
        const res = await sendToClient(customTarget, toolName, args, ctx.timeoutMs || 120000);
        return { ...(res && typeof res === "object" ? res : { result: res }), live: true };
      }
      const err = new Error(`未知的工具：${toolName}（内置工具可通过 tools/list 查看；自定义工具需在有浏览器页面在线时通过 WBAI.register 注册后调用）`);
      err.statusCode = 404;
      throw err;
    }
    assertValidJsonSchema(tool.inputSchema, args, toolName);

    const mergedLlm = {
      ...(args.llm || {}),
      ...(args.model ? { model: args.model } : {}),
      ...(args.apiKey ? { apiKey: args.apiKey } : {}),
      ...(args.baseUrl ? { baseUrl: args.baseUrl } : {}),
      ...(args.provider ? { provider: args.provider } : {}),
    };

    // ---------- 带 prompt 的高层工具先走模型生成，再落成结构化参数 ----------
    if (toolName === "wb_generate") {
      return generator.generate({
        prompt: args.prompt,
        kind: args.kind || "auto",
        channel: args.channel || "auto",
        structure: args.structure,
        apply: args.apply !== false,
        merge: !!args.merge,
        parentText: args.parentText,
        action: args.action,
        title: args.title,
        folderTitle: args.folderTitle,
        emoji: args.emoji,
        mode: args.mode,
        pageId: args.pageId,
        pageName: args.pageName,
        backgroundColor: args.backgroundColor,
        fileName: args.fileName,
        docName: args.docName,
        clientId: args.clientId || ctx.clientId,
        llm: mergedLlm,
        toolContext: { ...ctx, clientId: args.clientId || ctx.clientId, requestId: args.requestId || ctx.requestId },
      });
    }

    if (toolName === "wb_draw_shapes" && args.prompt && !args.elements && !args.convertedElements) {
      return generator.generate({
        kind: "shapes",
        prompt: args.prompt,
        channel: args.channel || "auto",
        apply: true,
        pageId: args.pageId,
        pageName: args.pageName,
        mode: args.mode,
        backgroundColor: args.backgroundColor,
        fileName: args.fileName,
        docName: args.docName,
        clientId: args.clientId || ctx.clientId,
        llm: mergedLlm,
        toolContext: { ...ctx, clientId: args.clientId || ctx.clientId, requestId: args.requestId || ctx.requestId },
      });
    }

    if (toolName === "wb_insert_mermaid" && !args.code && args.prompt) {
      const preview = await generator.generatePreview({
        kind: "mermaid",
        prompt: args.prompt,
        llm: mergedLlm,
        backgroundColor: args.backgroundColor,
        clientId: args.clientId || ctx.clientId,
        toolContext: { ...ctx, clientId: args.clientId || ctx.clientId },
      });
      return runLocalOrRemote(
        "wb_draw_shapes",
        {
          convertedElements: preview.elements,
          files: preview.files,
          pageId: args.pageId,
          mode: args.mode || "append",
          pageName: args.pageName,
          backgroundColor: args.backgroundColor,
          clientId: args.clientId || ctx.clientId,
          fileName: args.fileName,
          docName: args.docName,
          requestId: args.requestId || ctx.requestId,
        },
        { ...ctx, clientId: args.clientId || ctx.clientId },
      );
    }

    if (toolName === "wb_set_mindmap" && args.prompt && !args.outline && !args.tree) {
      return generator.generate({
        kind: "mindmap",
        prompt: args.prompt,
        structure: args.structure || "mindmap",
        merge: !!args.merge,
        parentText: args.parentText,
        mode: args.mode || "current",
        pageId: args.pageId,
        pageName: args.pageName,
        fileName: args.fileName,
        docName: args.docName,
        clientId: args.clientId || ctx.clientId,
        apply: true,
        llm: mergedLlm,
        toolContext: { ...ctx, clientId: args.clientId || ctx.clientId, requestId: args.requestId || ctx.requestId },
      });
    }

    if (toolName === "wb_write_note" && args.prompt && typeof args.markdown !== "string") {
      const action = args.action || (args.noteId ? "rewrite" : "create");
      let currentMarkdown = "";
      let currentNoteId = args.noteId;
      if (action !== "create") {
        try {
          if (hasLiveClient()) {
            const target = pickTargetClient(args.clientId || ctx.clientId);
            if (target) {
              const r = await sendToClient(target, "__wb_read_note", { pageId: args.pageId, noteId: args.noteId }, 20000);
              currentMarkdown = r?.markdown || "";
              currentNoteId = r?.noteId || currentNoteId;
            }
          } else {
            const target = offlineStore.resolveTarget({ fileName: args.fileName, docName: args.docName, docId: args.docId });
            const p = offlineStore.findPage(target.doc, args);
            const note = (p.notebook?.notes || []).find((n) => n.id === (currentNoteId || p.notebook?.activeNoteId));
            if (note) {
              currentMarkdown = note.markdown;
              currentNoteId = note.id;
            }
          }
        } catch {
          // 读取失败不阻塞生成
        }
      }
      return generator.generate({
        kind: "note",
        prompt: args.prompt,
        action,
        currentMarkdown,
        title: args.title,
        folderTitle: args.folderTitle,
        emoji: args.emoji,
        noteId: currentNoteId,
        apply: true,
        pageId: args.pageId,
        pageName: args.pageName,
        fileName: args.fileName,
        docName: args.docName,
        clientId: args.clientId || ctx.clientId,
        llm: mergedLlm,
        toolContext: { ...ctx, clientId: args.clientId || ctx.clientId, requestId: args.requestId || ctx.requestId },
      });
    }

    // ---------- 确定路由目标（优先精确到打开目标文档的客户端） ----------
    let targetClient = null;
    if (!tool.requiresLive) {
      // 若调用方指定了目标文档（fileName / docName / docId），优先交给已打开该文档的客户端
      if (args.fileName || args.docName || args.docId) {
        try {
          const resolved = offlineStore.resolveTarget({ fileName: args.fileName, docName: args.docName, docId: args.docId });
          if (!resolved.isNew && resolved.doc?.id) {
            const matchClient = getOnlineClients().find((c) => c.docId === resolved.doc.id);
            if (matchClient) {
              targetClient = matchClient;
            }
          }
        } catch {
          // ignore
        }
      }
      if (!targetClient) {
        targetClient = pickTargetClient(args.clientId || ctx.clientId);
      }
    } else {
      targetClient = pickTargetClient(args.clientId || ctx.clientId);
    }

    // ---------- 实时浏览器路径 ----------
    if (targetClient) {
      try {
        const timeoutMs = ctx.timeoutMs || (toolName === "wb_export_view" ? 90000 : 120000);
        const res = await sendToClient(targetClient, toolName, args, timeoutMs);
        return { ...(res && typeof res === "object" ? res : { result: res }), live: true };
      } catch (err) {
        if (tool.requiresLive) {
          throw err;
        }
        // 实时执行报业务错误（如骨架为空）不静默降级到离线，直接抛给调用方修正
        throw err;
      }
    }

    // ---------- 离线文件路径 ----------
    if (tool.requiresLive) {
      const err = new Error(
        `NO_LIVE_CANVAS: 当前没有已连接的白板浏览器页面，无法执行「${tool.title || toolName}」。请先在浏览器打开白板（或等待页面连上桥接服务）后重试。`,
      );
      err.code = "NO_LIVE_CANVAS";
      err.statusCode = 409;
      throw err;
    }

    const target = offlineStore.resolveTarget({
      fileName: args.fileName,
      docName: args.docName,
      docId: args.docId,
    });
    const openIds = getOpenDocIds();
    if (!target.isNew && openIds.has(target.doc.id)) {
      // 极端情况下该文件被浏览器打开但客户端尚未就绪：拒绝离线直写防覆盖
      throw new Error(`文档「${target.doc.name}」正在浏览器中打开，但实时同步尚未就绪，请稍后重试`);
    }
    const out = executeOfflineToolOnDoc(offlineStore, target, toolName, args);
    let saved = target;
    if (out.dirty) {
      saved = offlineStore.saveTarget(target, out.nextDoc);
    }
    return { ...out.result, offline: true, fileName: saved.fileName, docName: out.nextDoc?.name || target.doc?.name };
  }

  async function invokeTool(toolName, rawArgs = {}, ctx = {}) {
    const args = { ...(rawArgs || {}) };
    const reqId = args.requestId || ctx.requestId;
    delete args.requestId;

    const cacheKey = reqId ? `${toolName}:${reqId}` : null;
    if (cacheKey) {
      const cached = resultCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return { ...cached.value, deduplicated: true };
      }
      if (inflight.has(cacheKey)) {
        return inflight.get(cacheKey);
      }
    }

    const promise = runLocalOrRemote(toolName, args, { ...ctx, requestId: reqId });
    if (cacheKey) {
      inflight.set(cacheKey, promise);
    }
    try {
      const result = await promise;
      if (cacheKey) {
        resultCache.set(cacheKey, { value: result, expiresAt: Date.now() + 10 * 60 * 1000 });
      }
      return result;
    } finally {
      if (cacheKey) {
        inflight.delete(cacheKey);
      }
    }
  }

  // ---------------- 鉴权与 HTTP 工具函数 ----------------
  function isSameOriginBrowser(req) {
    const origin = req.headers.origin;
    const fetchSite = req.headers["sec-fetch-site"];
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      return false;
    }
    if (origin) {
      try {
        return new URL(origin).host === req.headers.host;
      } catch {
        return false;
      }
    }
    return fetchSite === "same-origin" || fetchSite === "same-site" || fetchSite === "none";
  }

  function extractBearer(req) {
    const h = req.headers.authorization || "";
    if (/^Bearer\s+/i.test(h)) {
      return h.replace(/^Bearer\s+/i, "").trim();
    }
    const url = new URL(req.url || "/", "http://localhost");
    return url.searchParams.get("token") || "";
  }

  function checkAuth(req) {
    const provided = extractBearer(req);
    const providedBuf = Buffer.from(provided || "", "utf-8");
    const tokenBuf = Buffer.from(token, "utf-8");
    if (provided && providedBuf.length === tokenBuf.length && crypto.timingSafeEqual(providedBuf, tokenBuf)) {
      return true;
    }
    if (!strictAuth && isSameOriginBrowser(req)) {
      return true;
    }
    return false;
  }

  function sendJson(res, status, data, extraHeaders = {}) {
    if (res.writableEnded) {
      return;
    }
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
    res.end(JSON.stringify(data));
  }

  function setCorsHeaders(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version");
  }

  function readJsonBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on("data", (chunk) => {
        total += chunk.length;
        if (total > MAX_BODY_BYTES) {
          reject(Object.assign(new Error("请求体过大"), { statusCode: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        if (!chunks.length) {
          resolve({});
          return;
        }
        const raw = Buffer.concat(chunks).toString("utf-8");
        if (!raw.trim()) {
          resolve({});
          return;
        }
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(Object.assign(new Error("请求体不是合法 JSON"), { statusCode: 400 }));
        }
      });
      req.on("error", (err) => reject(err));
    });
  }

  // ---------------- 路由分发 ----------------
  async function handle(req, res) {
    persistTokenFiles(req);
    const url = new URL(req.url || "/", "http://localhost");
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const method = (req.method || "GET").toUpperCase();

    setCorsHeaders(req, res);
    if (method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return true;
    }

    // ---- 免鉴权健康检查与 OpenAPI 描述文件 ----
    if (pathname === "/api/ai/v1/health" && method === "GET") {
      const online = getOnlineClients();
      sendJson(res, 200, {
        ok: true,
        service: "infinite-whiteboard-ai",
        version: "1.0.0",
        clients: online.length,
        connectedClients: online.filter((c) => c.connected).length,
        cloudDir,
        strictAuth,
        tokenFile,
        scriptsDir: path.resolve(fileURLToPath(new URL("../", import.meta.url))),
        mcpStdioPath: fileURLToPath(new URL("../wb-mcp.mjs", import.meta.url)),
        cliPath: fileURLToPath(new URL("../wb-cli.mjs", import.meta.url)),
        endpoints: {
          openapi: "/api/ai/v1/openapi.json",
          mcpHttp: "/api/ai/mcp",
          rest: "/api/ai/v1",
          docs: "/api/ai/v1/docs",
        },
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      });
      return true;
    }

    if ((pathname === "/api/ai/v1/openapi.json" || pathname === "/api/ai/v1/openapi") && method === "GET") {
      const specVersion = url.searchParams.get("spec") === "3.1" ? "3.1" : "3.0";
      const proto = (req.headers["x-forwarded-proto"] || "http").toString().split(",")[0].trim();
      const origin = `${proto}://${req.headers.host || "127.0.0.1"}`;
      sendJson(res, 200, buildOpenApiSpec({ origin, specVersion }));
      return true;
    }

    // ---- 其余 /api/ai/* 一律鉴权 ----
    if (!checkAuth(req)) {
      sendJson(
        res,
        401,
        { error: "未授权：请携带 Authorization: Bearer <token>（本机令牌保存在 WB_CLOUD_DIR/.wb-ai-bridge.json）" },
        { "WWW-Authenticate": 'Bearer realm="infinite-whiteboard-ai"' },
      );
      return true;
    }

    try {
      // ---- MCP Streamable HTTP ----
      if (pathname === "/api/ai/mcp" || pathname === "/api/ai/v1/mcp") {
        if (method === "POST") {
          const body = await readJsonBody(req);
          const out = await handleMcpBatch(body, {
            callTool: (name, args) => invokeTool(name, args, { timeoutMs: 180000 }),
          });
          if (out === null || (Array.isArray(out) && out.length === 0)) {
            res.statusCode = 202;
            res.end();
            return true;
          }
          sendJson(res, 200, out, { "MCP-Protocol-Version": "2025-06-18" });
          return true;
        }
        if (method === "DELETE") {
          sendJson(res, 200, { ok: true });
          return true;
        }
        res.statusCode = 405;
        res.setHeader("Allow", "POST, DELETE");
        sendJson(res, 405, { error: "Streamable HTTP 无状态模式请使用 POST 发送 JSON-RPC 请求" });
        return true;
      }

      // ---- 浏览器实时桥接通道 ----
      if (pathname === "/api/ai/v1/events" && method === "GET") {
        const clientId = url.searchParams.get("clientId") || crypto.randomUUID();
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();
        res.write(`retry: 3000\n\n`);

        let client = clients.get(clientId);
        if (!client) {
          client = { id: clientId, lastSeen: Date.now(), lastActiveAt: Date.now(), connectedAt: Date.now(), focused: false };
          clients.set(clientId, client);
        }
        // 如果同 clientId 旧连接还开着，关掉旧的（刷新页面场景）
        if (client.res && client.res !== res && !client.res.writableEnded) {
          try {
            client.res.end();
          } catch {
            // ignore
          }
        }
        client.res = res;
        client.connected = true;
        client.lastSeen = Date.now();
        client.url = req.headers.referer || client.url || "";

        res.write(`event: hello\ndata: ${JSON.stringify({ clientId, ok: true, serverTime: Date.now() })}\n\n`);
        const keepAlive = setInterval(() => {
          try {
            const sock = res.socket;
            if (res.writableEnded || res.destroyed || (sock && sock.destroyed)) {
              cleanup();
              return;
            }
            res.write(`: ping ${Date.now()}\n\n`);
          } catch {
            cleanup();
          }
        }, 20000);
        keepAlive.unref?.();

        const cleanup = () => {
          clearInterval(keepAlive);
          if (client.res === res) {
            client.connected = false;
            client.res = null;
          }
        };
        // Node 的 IncomingMessage('close') 在 GET 请求读完时即可能触发或不随断连触发，
        // SSE 长连接断开必须以 res.on('close') 与 socket.destroyed 为准。
        req.on("close", cleanup);
        req.on("aborted", cleanup);
        res.on("close", cleanup);
        res.on("error", cleanup);
        return true;
      }

      if (pathname === "/api/ai/v1/clients/heartbeat" && method === "POST") {
        const body = await readJsonBody(req);
        const clientId = body.clientId;
        if (!clientId) {
          sendJson(res, 400, { error: "缺少 clientId" });
          return true;
        }
        let client = clients.get(clientId);
        if (!client) {
          client = { id: clientId, connected: false, connectedAt: Date.now() };
          clients.set(clientId, client);
        }
        const now = Date.now();
        client.lastSeen = now;
        if (body.docId !== undefined) client.docId = body.docId;
        if (body.docName !== undefined) client.docName = body.docName;
        if (body.activePageId !== undefined) client.activePageId = body.activePageId;
        if (body.mode !== undefined) client.mode = body.mode;
        if (body.focused !== undefined) {
          client.focused = !!body.focused;
          if (body.focused) client.lastActiveAt = now;
        } else {
          client.lastActiveAt = now;
        }
        if (body.llmDefaults && typeof body.llmDefaults === "object") {
          // 仅接受非敏感字段（绝不接收 Key 落服务端）
          const { provider, preset, baseUrl, model, cliTool, channel } = body.llmDefaults;
          client.llmDefaults = { provider, preset, baseUrl, model, cliTool, channel };
        }
        if (body.backgroundColor) client.backgroundColor = body.backgroundColor;
        sendJson(res, 200, { ok: true, serverTime: now, sseConnected: !!client.connected });
        return true;
      }

      if (pathname === "/api/ai/v1/results" && method === "POST") {
        const body = await readJsonBody(req);
        const item = pending.get(body.requestId);
        if (!item) {
          sendJson(res, 200, { ok: false, stale: true });
          return true;
        }
        pending.delete(body.requestId);
        clearTimeout(item.timer);
        if (body.ok) {
          item.resolve(body.result);
        } else {
          const err = new Error(body.error || "画布端执行失败");
          err.code = body.code || "TOOL_EXECUTION_ERROR";
          item.reject(err);
        }
        sendJson(res, 200, { ok: true });
        return true;
      }

      if (pathname === "/api/ai/v1/clients" && method === "GET") {
        sendJson(res, 200, {
          clients: getOnlineClients().map((c) => ({
            id: c.id,
            connected: !!c.connected,
            focused: !!c.focused,
            docId: c.docId ?? null,
            activePageName: c.activePageName,
            backgroundColor: c.backgroundColor,
            llmDefaults: c.llmDefaults || null,
            docName: c.docName,
            activePageId: c.activePageId,
            mode: c.mode,
          })),
        });
        return true;
      }

      // ---- 元数据 / 文档 / 模型 / CLI 状态 ----
      if (pathname === "/api/ai/v1/tools" && method === "GET") {
        sendJson(res, 200, { tools: TOOLS_MANIFEST });
        return true;
      }

      if (pathname === "/api/ai/v1/token" && method === "GET") {
        if (strictAuth && !isSameOriginBrowser(req)) {
          sendJson(res, 403, { error: "严格鉴权模式下请从 token 文件读取" });
          return true;
        }
        sendJson(res, 200, { token, tokenFile });
        return true;
      }

      if (pathname === "/api/ai/v1/cli/detect" && method === "GET") {
        sendJson(res, 200, await detectLocalClis(url.searchParams.get("force") === "1"));
        return true;
      }

      if (pathname === "/api/ai/v1/llm/status" && method === "GET") {
        sendJson(res, 200, getServerLlmStatus(cloudDir));
        return true;
      }

      if (pathname === "/api/ai/v1/llm/chat" && method === "POST") {
        const body = await readJsonBody(req);
        const apiKey = body.apiKey || resolveApiKey(cloudDir, "");
        try {
          const out = await chatWithProvider({ ...body, apiKey });
          sendJson(res, 200, out);
        } catch (err) {
          sendJson(res, err.status || 400, { error: err?.message || String(err) });
        }
        return true;
      }

      // ---- 模型列表（文本 + 生图，按 id 自动分类） ----
      if ((pathname === "/api/ai/v1/llm/models" || pathname === "/api/ai/v1/models") && method === "POST") {
        const body = await readJsonBody(req);
        try {
          sendJson(res, 200, await listProviderModels(body, cloudDir));
        } catch (err) {
          sendJson(res, err.status || 400, { error: err?.message || String(err) });
        }
        return true;
      }

      // ---- 生图（OpenAI 兼容 Images API）：文生图 / 参考图编辑 ----
      if (pathname === "/api/ai/v1/images/status" && method === "GET") {
        sendJson(res, 200, getServerImageStatus(cloudDir));
        return true;
      }
      if (
        (pathname === "/api/ai/v1/images/generate" || pathname === "/api/ai/v1/images/edit") &&
        method === "POST"
      ) {
        const body = await readJsonBody(req);
        try {
          const out = await generateImages(
            {
              ...body,
              ...(pathname.endsWith("/edit") && !Array.isArray(body.referenceImages) && body.image
                ? { referenceImages: Array.isArray(body.image) ? body.image : [body.image] }
                : {}),
              timeoutMs: body.timeoutMs || 180000,
            },
            cloudDir,
          );
          sendJson(res, 200, out);
        } catch (err) {
          sendJson(res, err.status || 400, { error: err?.message || String(err) });
        }
        return true;
      }

      if (pathname === "/api/ai/v1/docs" && method === "GET") {
        const docs = [];
        try {
          for (const f of fs.readdirSync(docsDir).sort()) {
            if (!f.endsWith(".md")) continue;
            const content = fs.readFileSync(path.join(docsDir, f), "utf-8");
            const titleMatch = content.match(/^#\s+(.+)$/m);
            docs.push({ slug: f.replace(/\.md$/, ""), file: f, title: titleMatch ? titleMatch[1] : f, chars: content.length });
          }
        } catch {
          // docs dir missing
        }
        const skills = [];
        const skillsDir = path.resolve(docsDir, "../../skills");
        try {
          for (const d of fs.readdirSync(skillsDir).sort()) {
            const skillFile = path.join(skillsDir, d, "SKILL.md");
            if (fs.existsSync(skillFile) && fs.statSync(skillFile).isFile()) {
              const content = fs.readFileSync(skillFile, "utf-8");
              const descMatch = content.match(/description:\s*(.+)/);
              skills.push({ name: d, dir: path.join(skillsDir, d), description: descMatch ? descMatch[1].trim() : "" });
            }
          }
        } catch {
          // skills dir missing
        }
        sendJson(res, 200, { docsDir, docs, skillsDir, skills });
        return true;
      }

      if (pathname.startsWith("/api/ai/v1/docs/") && method === "GET") {
        const slug = decodeURIComponent(pathname.slice("/api/ai/v1/docs/".length)).replace(/\.md$/, "");
        if (!/^[a-z0-9-]+$/i.test(slug)) {
          sendJson(res, 400, { error: "非法的文档标识" });
          return true;
        }
        const file = path.join(docsDir, `${slug}.md`);
        if (!fs.existsSync(file)) {
          sendJson(res, 404, { error: `文档 ${slug}.md 不存在` });
          return true;
        }
        const content = fs.readFileSync(file, "utf-8");
        sendJson(res, 200, { slug, file: `${slug}.md`, content });
        return true;
      }

      // ---- 自然语言生成流水线 ----
      if (pathname === "/api/ai/v1/generate" && method === "POST") {
        const body = await readJsonBody(req);
        const result = await generator.generate({ ...body, apply: body.apply !== false, toolContext: { timeoutMs: 180000, clientId: body.clientId } });
        sendJson(res, 200, result);
        return true;
      }

      // ---- 通用工具调用 ----
      if (pathname === "/api/ai/v1/invoke" && method === "POST") {
        const body = await readJsonBody(req);
        const toolName = body.tool || body.name;
        const args = body.args || body.arguments || {};
        if (!toolName) {
          sendJson(res, 400, { error: "缺少 tool 字段" });
          return true;
        }
        const result = await invokeTool(toolName, args, { timeoutMs: body.timeoutMs || 180000, clientId: args.clientId });
        sendJson(res, 200, result);
        return true;
      }

      if (pathname.startsWith("/api/ai/v1/tools/")) {
        const toolName = decodeURIComponent(pathname.slice("/api/ai/v1/tools/".length));
        if (toolName === "__wb_convert" || toolName.startsWith("__")) {
          sendJson(res, 403, { error: "内部工具不允许外部直接调用" });
          return true;
        }
        const args = method === "GET" ? queryToArgs(url.searchParams) : await readJsonBody(req);
        const result = await invokeTool(toolName, args, { timeoutMs: 180000, clientId: args.clientId });
        sendJson(res, 200, result);
        return true;
      }

      // ---- 便捷 REST 映射（与 OpenAPI 一致） ----
      if (pathname === "/api/ai/v1/document" && method === "GET") {
        const result = await invokeTool("wb_list_pages", {}, {});
        sendJson(res, 200, result);
        return true;
      }

      for (const tool of TOOLS_MANIFEST) {
        if (!tool.http) {
          continue;
        }
        if (tool.name === "wb_generate") {
          continue; // 已在上方处理支持 apply 参数
        }
        if (`/api/ai/v1${tool.http.path}` === pathname && tool.http.method.toUpperCase() === method) {
          const raw = method === "GET" ? queryToArgs(url.searchParams) : await readJsonBody(req);
          const result = await invokeTool(tool.name, raw, { timeoutMs: 180000, clientId: raw.clientId });
          sendJson(res, 200, result);
          return true;
        }
      }

      sendJson(res, 404, { error: `未找到接口 ${method} ${pathname}` });
      return true;
    } catch (err) {
      const status = err.statusCode || (err.code === "INVALID_ARGUMENTS" ? 400 : 500);
      sendJson(res, status, {
        error: err?.message || String(err),
        ...(err.code ? { code: err.code } : {}),
        ...(Array.isArray(err.details) ? { details: err.details.slice(0, 20) } : {}),
      });
      return true;
    }
  }

  function queryToArgs(sp) {
    const obj = {};
    for (const [k, v] of sp.entries()) {
      if (k === "token") continue;
      if (v === "true") obj[k] = true;
      else if (v === "false") obj[k] = false;
      else if (v !== "" && /^-?\d+(\.\d+)?$/.test(v)) obj[k] = Number(v);
      else if ((v.startsWith("[") && v.endsWith("]")) || (v.startsWith("{") && v.endsWith("}"))) {
        try {
          obj[k] = JSON.parse(v);
        } catch {
          obj[k] = v;
        }
      } else obj[k] = v;
    }
    return obj;
  }

  /** Connect / 原生 http.createServer 通用中间件 */
  function middleware(req, res, next) {
    const pathname = (req.url || "").split("?")[0];
    if (!pathname.startsWith("/api/ai")) {
      if (typeof next === "function") {
        next();
      } else {
        sendJson(res, 404, { error: "Not Found" });
      }
      return;
    }
    handle(req, res).catch((err) => {
      sendJson(res, 500, { error: err?.message || String(err) });
    });
  }

  function getInfo(req) {
    const hostHeader = req?.headers?.host || lastWrittenUrl.replace(/^https?:\/\//, "") || "127.0.0.1:4174";
    const url = hostHeader.startsWith("http") ? hostHeader : `http://${hostHeader}`;
    return { url, token, cloudDir, tokenFile, globalPointerFile, onlineClients: getOnlineClients().length };
  }

  return {
    middleware,
    handle,
    invokeTool,
    getInfo,
    getToken: () => token,
    getTokenFile: () => tokenFile,
    broadcastSseEvent,
    close: () => {
      clearInterval(cacheTimer);
      for (const [, p] of pending) {
        clearTimeout(p.timer);
      }
    },
  };
}

export { parseRemoteFileName, extractNoteTitle };
