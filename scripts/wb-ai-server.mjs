#!/usr/bin/env node
/**
 * 万象工坊独立远程 / 局域网服务（零第三方依赖，原生 node:http 实现）。
 *
 * 单进程同时提供：
 *  1. 生产构建静态页面托管（SPA fallback）
 *  2. /api/files/ 云端文件读写（存于 WB_CLOUD_DIR，格式与 nginx autoindex 对齐）
 *  3. /api/ai/v1/* AI 桥接接口（REST + SSE + OpenAPI + 模型代理）
 *  4. /api/ai/mcp Streamable HTTP MCP 服务
 *
 * 启动示例：
 *   node scripts/wb-ai-server.mjs --port 4180 --host 0.0.0.0 --cloud-dir /data/wb
 * 安全说明：绑定非回环地址（0.0.0.0 / 局域网 IP）时强制开启全接口 Bearer Token 鉴权。
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createAiBridge } from "./ai-bridge/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
function flag(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1] !== undefined && !args[idx + 1].startsWith("--")) {
    return args[idx + 1];
  }
  const eqArg = args.find((a) => a.startsWith(`--${name}=`));
  if (eqArg) {
    return eqArg.split("=").slice(1).join("=");
  }
  return fallback;
}

const port = Number(flag("port", process.env.WB_PORT || 4180));
const host = String(flag("host", process.env.WB_HOST || "127.0.0.1"));
const cloudDir = path.resolve(flag("cloud-dir", process.env.WB_CLOUD_DIR || path.resolve(__dirname, "../excalidraw-app/.wb-cloud")));
const tokenArg = flag("token", process.env.WB_AI_TOKEN || "");
const docsDir = path.resolve(flag("docs-dir", path.resolve(__dirname, "../docs/ai")));

const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
if (!isLoopback && args.includes("--token") && !tokenArg) {
  process.stderr.write("错误：绑定非回环地址时 --token 不能为空（可使用 WB_AI_TOKEN 环境变量，或不传 --token 让服务自动生成强随机令牌）。\n");
  process.exit(1);
}

// 自动定位生产构建目录
function findStaticDir() {
  const explicit = flag("static", process.env.WB_STATIC_DIR || "");
  if (explicit) {
    return path.resolve(explicit);
  }
  const candidates = [
    path.resolve(__dirname, "../excalidraw-app/dist"),
    path.resolve(__dirname, "../dist"),
  ];
  const buildsRoot = path.resolve(__dirname, "../../_excalidraw_builds");
  try {
    const dirs = fs
      .readdirSync(buildsRoot)
      .filter((d) => /^build\d+$/.test(d))
      .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
      .reverse();
    for (const d of dirs) {
      candidates.push(path.join(buildsRoot, d));
    }
  } catch {
    // ignore
  }
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "index.html"))) {
      return c;
    }
  }
  return candidates[0];
}
const staticDir = findStaticDir();

const bridge = createAiBridge({
  cloudDir,
  docsDir,
  strictAuth: !isLoopback, // 非本机回环监听强制全接口鉴权
  token: tokenArg || undefined,
});

fs.mkdirSync(cloudDir, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body === undefined ? "" : JSON.stringify(body));
}

function readRawBody(req, maxBytes = 100 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error("PAYLOAD_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function handleFilesApi(req, res, url) {
  const method = (req.method || "GET").toUpperCase();
  const relEncoded = url.pathname.replace(/^\/api\/files\/?/, "");
  let rel = "";
  try {
    rel = relEncoded ? decodeURIComponent(relEncoded) : "";
  } catch {
    sendJson(res, 400, { error: "bad filename" });
    return;
  }
  const valid =
    !rel ||
    (!rel.includes("/") && !rel.includes("\\") && !rel.startsWith(".") && !rel.includes(".."));
  if (!valid) {
    sendJson(res, 400, { error: "bad filename" });
    return;
  }
  const filePath = rel ? path.join(cloudDir, rel) : "";

  (async () => {
    if (!rel) {
      const entries = fs
        .readdirSync(cloudDir)
        .filter((name) => name.endsWith(".json") && !name.startsWith("."))
        .map((name) => {
          try {
            const st = fs.statSync(path.join(cloudDir, name));
            return st.isFile() ? { name, type: "file", mtime: st.mtime.toUTCString(), size: st.size } : null;
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      sendJson(res, 200, entries);
      return;
    }
    if (method === "GET" || method === "HEAD") {
      try {
        const data = fs.readFileSync(filePath);
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(method === "HEAD" ? undefined : data);
      } catch {
        sendJson(res, 404, { error: "not found" });
      }
      return;
    }
    if (method === "PUT") {
      const buf = await readRawBody(req);
      const tmp = `${filePath}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, filePath);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (method === "DELETE") {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // ignore
      }
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 405, { error: "method not allowed" });
  })().catch((err) => {
    sendJson(res, err?.message === "PAYLOAD_TOO_LARGE" ? 413 : 500, { error: err?.message || "io error" });
  });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  if (!rel) {
    rel = "index.html";
  }
  let full = path.resolve(staticDir, rel);
  if (!full.startsWith(staticDir)) {
    res.statusCode = 403;
    res.end("Forbidden");
    return;
  }
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    // SPA fallback
    full = path.join(staticDir, "index.html");
  }
  if (!fs.existsSync(full)) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end(
      `未找到静态构建文件：${staticDir}\n请先用 vite build 构建前端，并通过 --static <构建目录> 或 WB_STATIC_DIR 指定。\n（AI 接口 /api/ai/v1 与离线文件读写仍可直接使用）`,
    );
    return;
  }
  const ext = path.extname(full).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
  if (ext === ".html") {
    res.setHeader("Cache-Control", "no-cache");
  }
  fs.createReadStream(full).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (url.pathname.startsWith("/api/ai")) {
    bridge.middleware(req, res);
    return;
  }
  if (url.pathname.startsWith("/api/files")) {
    handleFilesApi(req, res, url);
    return;
  }
  serveStatic(req, res, url);
});

server.listen(port, host, () => {
  const displayHost = isLoopback ? "127.0.0.1" : host === "0.0.0.0" ? "<本机局域网IP>" : host;
  const base = `http://${displayHost}:${port}`;
  const lines = [
    "",
    "========================================",
    "  万象工坊 · 独立 AI 远程服务已启动",
    "========================================",
    `  白板访问地址：  http://${isLoopback ? "127.0.0.1" : "0.0.0.0"}:${port}`,
    `  静态构建目录：  ${staticDir}`,
    `  云端文件目录：  ${cloudDir}`,
    `  全接口强鉴权：  ${!isLoopback ? "已开启（非回环地址强制 Bearer Token）" : "本机回环模式（外部调用仍需 Token）"}`,
    `  MCP (HTTP)：    ${base}/api/ai/mcp`,
    `  OpenAPI 规范：  ${base}/api/ai/v1/openapi.json`,
    `  访问令牌文件：  ${bridge.getTokenFile()}`,
    "========================================",
    "",
  ];
  process.stdout.write(lines.join("\n"));
});
