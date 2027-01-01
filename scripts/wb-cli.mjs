#!/usr/bin/env node
/**
 * 无限白板命令行工具（wb CLI）—— 零第三方依赖，Node 18+ 直接运行。
 *
 * 既可由人直接在终端调用，也可供其他 AI 软件（Claude Code / Codex / Dify / 脚本）通过
 * 子进程调用生成白板图形、思维脑图与 Markdown 笔记。支持 --json 输出机器可读结果。
 */

import fs from "node:fs";
import path from "node:path";

import { resolveBridgeConnection } from "./ai-bridge/connection.mjs";
import { extractMermaid } from "./ai-bridge/transforms.mjs";

const HELP = `
无限白板 AI 命令行工具 (wb CLI)
=====================================

用法：node scripts/wb-cli.mjs <子命令> [参数] [通用选项]

子命令：
  doctor                                  检查桥接服务、连接客户端与本机 AI CLI 安装情况
  tools                                   列出所有可用工具（含 JSON Schema 见 --json）
  call <工具名> [--args '<json>' | --file a.json]  调用任意工具（万能入口）
  pages [--create "页面名"]               列出所有页面，或新建页面
  switch --page <id或页面名>              切换当前活跃页面
  canvas [--page id] [--full]             读取画布图形概要
  draw --prompt "描述" [选项]             用 AI 自然语言生成图形（或 --elements '<骨架JSON>'）
      --channel auto|mermaid|skeleton|illustration  生成通道（默认 auto；线稿插画用 illustration）
      --mode append|replace|newPage       追加（默认）/ 替换当前页 / 新建页面
      --new-page "页面名"                 新建页面并命名（等价 --mode newPage --page-name ...）
  mermaid (--file f.mmd | --stdin | --code "...") [--new-page "名"]
                                          直接把 Mermaid 代码转为白板图形（不经过模型，零模型费）
  mindmap (--file f.md | --stdin | --outline "...") [选项]
      也可改用 --prompt "主题" 让模型生成大纲
      --structure mindmap|logic|org       脑图结构（默认 mindmap）
      --merge                            合并到已有脑图而不是覆盖
  note [--title "标题"] [--folder "分组"] [--emoji "📝"] (--file f.md | --stdin | --prompt "...")
      --update                           改写当前打开的笔记（默认新建笔记）
      --action create|rewrite|polish|summarize|expand|todo
  export [--out board.png] [--page id] [--max-width 1600]
                                          导出当前画布为 PNG（需浏览器页面在线）
  help                                    显示本帮助

模型覆盖参数（可选，用于 draw / mindmap / note 自然语言生成）：
  --provider openai|anthropic|gemini|cli   模型协议类型
  --base-url <url>                        接口地址（如 https://api.deepseek.com/v1）
  --model <model>                         模型名
  --api-key <key>                         本次调用的 Key（也可用服务端环境变量 WB_AI_API_KEY）

通用选项：
  --url <地址>      桥接服务地址（默认自动探测 127.0.0.1 的 4174/3001/4180 等端口）
  --token <令牌>    Bearer Token（默认自动读取桥接令牌文件）
  --json            输出纯 JSON（供其他 AI 程序解析 stdout）
  --timeout <秒>    请求超时秒数（默认 180）
  --client <id>     多标签页场景下指定目标浏览器客户端 clientId（默认自动选择聚焦/活跃客户端）

管道联动示例（让本机其他 AI 软件生成内容直接落进白板）：
  claude -p "写一段电商下单流程的 mermaid 代码，只输出代码" | node scripts/wb-cli.mjs mermaid --stdin
  codex exec --skip-git-repo-check "生成一份产品规划 Markdown 大纲，只要大纲" | node scripts/wb-cli.mjs mindmap --stdin

退出码：0 成功；1 参数或执行失败；2 连接失败或鉴权失败。
`;

function parseArgv(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq > 0) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(tok);
    }
  }
  return { flags, positional };
}

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on("data", (c) => chunks.push(c));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    process.stdin.on("error", reject);
    if (process.stdin.isTTY) {
      // 交互终端无管道时不等待
      resolve("");
    }
  });
}

async function loadTextInput(flags, field = "code") {
  if (typeof flags[field] === "string") {
    return flags[field];
  }
  if (typeof flags.file === "string") {
    return fs.readFileSync(path.resolve(flags.file), "utf-8");
  }
  if (flags.stdin || (!flags.prompt && !flags.elements)) {
    return readStdin();
  }
  return "";
}

function buildLlmOverride(flags) {
  const hasAny = flags.provider || flags["base-url"] || flags.model || flags["api-key"];
  if (!hasAny) {
    return undefined;
  }
  return {
    ...(flags.provider ? { provider: flags.provider } : {}),
    ...(flags["base-url"] ? { baseUrl: flags["base-url"] } : {}),
    ...(flags.model ? { model: flags.model } : {}),
    ...(flags["api-key"] ? { apiKey: flags["api-key"] } : {}),
  };
}

function buildPageTarget(flags) {
  const out = {};
  if (flags.page) out.pageId = flags.page;
  if (flags.mode) out.mode = flags.mode;
  if (flags.client) out.clientId = String(flags.client);
  if (flags["new-page"]) {
    out.mode = out.mode || "newPage";
    out.pageName = typeof flags["new-page"] === "string" && flags["new-page"].trim() ? flags["new-page"].trim() : flags["page-name"] || undefined;
  }
  if (flags["page-name"]) out.pageName = flags["page-name"];
  if (flags.replace) out.mode = "replace";
  return out;
}

async function main() {
  const { flags, positional } = parseArgv(process.argv.slice(2));
  const cmd = positional[0] || (flags.help || flags.h ? "help" : "");

  if (!cmd || cmd === "help" || cmd === "--help") {
    process.stdout.write(HELP);
    return;
  }

  const timeoutMs = flags.timeout ? Number(flags.timeout) * 1000 : 180000;
  const jsonMode = !!flags.json;

  let conn;
  try {
    conn = await resolveBridgeConnection({ url: flags.url, token: flags.token });
  } catch (err) {
    if (jsonMode) {
      process.stdout.write(JSON.stringify({ ok: false, error: err.message }) + "\n");
    } else {
      process.stderr.write(`连接失败：${err.message}\n`);
    }
    process.exitCode = 2;
    return;
  }

  const request = async (apiPath, { method = "GET", body } = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${conn.url}${apiPath}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(conn.token ? { Authorization: `Bearer ${conn.token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = { error: text.slice(0, 500) };
      }
      if (!res.ok) {
        const err = new Error(data?.error || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  };

  const callTool = (tool, args = {}) =>
    request(`/api/ai/v1/tools/${encodeURIComponent(tool)}`, { method: "POST", body: args });

  const output = (data, humanText) => {
    if (jsonMode) {
      process.stdout.write(JSON.stringify(data) + "\n");
    } else if (humanText !== undefined) {
      process.stdout.write((typeof humanText === "string" ? humanText : JSON.stringify(data, null, 2)) + "\n");
    } else {
      process.stdout.write(JSON.stringify(data, null, 2) + "\n");
    }
  };

  try {
    switch (cmd) {
      case "doctor": {
        const cliDetect = await request("/api/ai/v1/cli/detect").catch(() => ({}));
        const pages = await callTool("wb_list_pages", {}).catch((e) => ({ error: e.message }));
        const report = {
          ok: true,
          bridgeUrl: conn.url,
          tokenAutoLoaded: !!conn.token,
          onlineClients: conn.health?.clients ?? 0,
          connectedClients: conn.health?.connectedClients ?? 0,
          cloudDir: conn.health?.cloudDir,
          document: pages,
          localAiClis: cliDetect,
          mcp: { stdio: conn.health?.mcpStdioPath, http: `${conn.url}/api/ai/mcp` },
          openapi: `${conn.url}/api/ai/v1/openapi.json`,
        };
        output(
          report,
          [
            `✓ 桥接服务：${conn.url}（已自动读取令牌：${conn.token ? "是" : "否"}）`,
            `  实时画布客户端：${report.onlineClients} 个（SSE 已连接 ${report.connectedClients} 个）`,
            `  云端目录：${report.cloudDir}`,
            `  当前文档：${pages.name || "未知"}（${pages.pageCount ?? "?"} 页）`,
            `  MCP stdio：${report.mcp.stdio}`,
            `  MCP HTTP：${report.mcp.http}`,
            `  OpenAPI：${report.openapi}`,
            `  本机 AI CLI：${Object.entries(cliDetect).map(([k, v]) => `${k}=${v?.installed ? "✓已安装" : "未检测到"}`).join("  ")}`,
          ].join("\n"),
        );
        break;
      }

      case "tools": {
        const data = await request("/api/ai/v1/tools");
        output(
          data,
          (data.tools || []).map((t) => `${t.name.padEnd(20)} ${t.description.slice(0, 56)}`).join("\n"),
        );
        break;
      }

      case "call": {
        const tool = positional[1] || flags.tool;
        if (!tool) {
          throw new Error("用法：wb call <工具名> [--args '<json>' | --file args.json]");
        }
        let args = {};
        if (flags.args) {
          args = JSON.parse(flags.args);
        } else         if (flags.file) {
          args = JSON.parse(fs.readFileSync(path.resolve(flags.file), "utf-8"));
        }
        // 附加 --key value 参数也合并进去（--args 优先；kebab-case 自动转 camelCase，"true"/"false" 转布尔值）
        const skipKeys = new Set(["args", "file", "url", "token", "json", "timeout", "client"]);
        for (const [k, v] of Object.entries(flags)) {
          if (skipKeys.has(k)) continue;
          const camelKey = k === "page" ? "pageId" : k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          const convVal = v === "true" ? true : v === "false" ? false : v;
          if (!(camelKey in args)) {
            args[camelKey] = convVal;
          }
        }
        if (flags.client) {
          args.clientId = String(flags.client);
        }
        const res = await callTool(tool, args);
        output(res);
        break;
      }

      case "pages": {
        if (flags.create) {
          const res = await callTool("wb_create_page", { name: String(flags.create) });
          output(res, `已创建页面：${res.name || flags.create}（pageId=${res.pageId}）`);
          break;
        }
        const res = await callTool("wb_list_pages", {
          ...(flags.client ? { clientId: String(flags.client) } : {}),
        });
        const lines = (res.pages || []).map(
          (p) => `${p.isActive ? "●" : "○"} [${p.index}] ${p.name}  (id=${p.id}, 图形 ${p.elements}${p.hasMindmap ? ", 有脑图" : ""}${p.hasNotebook ? ", 有笔记" : ""})`,
        );
        output(res, `${res.name}（当前模式：${res.mode || "-"}，共 ${res.pageCount} 页）\n${lines.join("\n")}`);
        break;
      }

      case "switch":
      case "switch-page": {
        const target = flags.page || positional[1];
        if (!target) throw new Error("请指定 --page <pageId 或页面名称>");
        const list = await callTool("wb_list_pages", {});
        const found = (list.pages || []).find((p) => p.id === target);
        const res = await callTool("wb_switch_page", found ? { pageId: found.id } : { pageName: String(target) });
        output(res, `已切换到页面：${found?.name || target}`);
        break;
      }

      case "canvas": {
        const res = await callTool("wb_get_canvas", {
          ...(flags.page ? { pageId: flags.page } : {}),
          ...(flags.client ? { clientId: String(flags.client) } : {}),
          detail: flags.full ? "full" : "summary",
        });
        output(res);
        break;
      }

      case "draw": {
        const target = buildPageTarget(flags);
        const llm = buildLlmOverride(flags);
        if (flags.elements) {
          const elements = typeof flags.elements === "string" ? JSON.parse(flags.elements) : flags.elements;
          const res = await callTool("wb_draw_shapes", { elements, ...target });
          output(res, `已插入图形：新增 ${res.added ?? res.totalElements ?? ""} 个元素（pageId=${res.pageId}）`);
          break;
        }
        if (!flags.prompt) {
          throw new Error('请提供 --prompt "图形描述" 或 --elements \'<骨架JSON数组>\'');
        }
        const res = await request("/api/ai/v1/generate", {
          method: "POST",
          body: {
            kind: "shapes",
            prompt: String(flags.prompt),
            channel: flags.channel || "auto",
            apply: flags["dry-run"] ? false : true,
            ...target,
            ...(flags["bg-color"] ? { backgroundColor: flags["bg-color"] } : {}),
            ...(llm ? { llm } : {}),
          },
        });
        output(
          res,
          flags["dry-run"]
            ? `已生成预览（未写入）：${res.summary || ""}，共 ${res.count} 个元素`
            : `已生成图形：${res.summary || ""}（${res.sourceType === "mermaid" ? "Mermaid" : "骨架"} 通道，${res.count} 个元素，已写入 pageId=${res.applied?.pageId || ""}）`,
        );
        break;
      }

      case "mermaid": {
        const raw = await loadTextInput(flags, "code");
        const code = extractMermaid(raw);
        if (!code.trim()) {
          throw new Error("Mermaid 代码为空（请用 --file / --stdin / --code 提供）");
        }
        const res = await callTool("wb_insert_mermaid", { code, ...buildPageTarget(flags) });
        output(res, `已插入 Mermaid 图形（新增 ${res.added ?? ""} 个元素，pageId=${res.pageId}）`);
        break;
      }

      case "mindmap": {
        const target = buildPageTarget(flags);
        // 脑图 mode 只区分 current / new
        const mmMode = flags["new-page"] || target.mode === "newPage" || target.mode === "new" ? "new" : "current";
        const pageName = target.pageName || (typeof flags["new-page"] === "string" ? flags["new-page"] : undefined);
        const structure = flags.structure || "mindmap";
        const llm = buildLlmOverride(flags);
        if (flags.prompt && !flags.outline && !flags.file && !flags.stdin) {
          const res = await request("/api/ai/v1/generate", {
            method: "POST",
            body: { kind: "mindmap", prompt: String(flags.prompt), structure, merge: !!flags.merge, mode: mmMode, pageName, apply: !flags["dry-run"], ...(flags.client ? { clientId: String(flags.client) } : {}), ...(llm ? { llm } : {}) },
          });
          output(res, `已生成思维脑图（${res.structure}）：${JSON.stringify(res.applied || res)}`);
          break;
        }
        const outline = await loadTextInput(flags, "outline");
        if (!outline.trim()) {
          throw new Error("请提供 --outline / --file / --stdin 大纲，或 --prompt 主题让 AI 生成");
        }
        const res = await callTool("wb_set_mindmap", {
          outline,
          structure,
          merge: !!flags.merge,
          mode: mmMode,
          ...(pageName ? { pageName } : {}),
          ...(flags.page ? { pageId: flags.page } : {}),
          ...(flags.client ? { clientId: String(flags.client) } : {}),
        });
        output(res, `已写入思维脑图：${res.nodeCount} 个节点（结构 ${res.structure}，pageId=${res.pageId}）`);
        break;
      }

      case "note": {
        const action = flags.action || (flags.update ? "rewrite" : flags["note-id"] ? "rewrite" : "create");
        const llm = buildLlmOverride(flags);
        const meta = {
          ...(flags.title ? { title: flags.title } : {}),
          ...(flags.folder ? { folderTitle: flags.folder } : {}),
          ...(flags.emoji ? { emoji: flags.emoji } : {}),
          ...(flags["note-id"] ? { noteId: flags["note-id"] } : {}),
          ...(flags.page ? { pageId: flags.page } : {}),
          ...(flags.client ? { clientId: String(flags.client) } : {}),
          action,
        };
        if (flags.prompt && !flags.file && !flags.stdin) {
          const res = await request("/api/ai/v1/generate", {
            method: "POST",
            body: { kind: "note", prompt: String(flags.prompt), ...meta, apply: !flags["dry-run"], ...(llm ? { llm } : {}) },
          });
          output(res, `已生成笔记：「${res.title || flags.title || ""}」（${JSON.stringify(res.applied || res)}）`);
          break;
        }
        const markdown = await loadTextInput(flags, "markdown");
        if (!markdown.trim()) {
          throw new Error("请提供 --file / --stdin Markdown 正文，或 --prompt 写作要求");
        }
        const res = await callTool("wb_write_note", { markdown, ...meta });
        output(res, `已${res.action === "updated" ? "更新" : "新建"}笔记「${res.title}」（noteId=${res.noteId}）`);
        break;
      }

      case "export": {
        const res = await callTool("wb_export_view", {
          ...(flags.page ? { pageId: flags.page } : {}),
          ...(flags["max-width"] ? { maxWidth: Number(flags["max-width"]) } : {}),
          ...(flags.client ? { clientId: String(flags.client) } : {}),
        });
        const outPath = path.resolve(String(flags.out || `wb-export-${Date.now()}.png`));
        const buf = Buffer.from(res.pngBase64 || "", "base64");
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, buf);
        output({ ok: true, file: outPath, bytes: buf.length, mimeType: "image/png" }, `已导出 PNG：${outPath}（${buf.length} 字节）`);
        break;
      }

      default:
        process.stderr.write(`未知子命令：${cmd}\n运行 node scripts/wb-cli.mjs help 查看帮助。\n`);
        process.exitCode = 1;
        return;
    }
  } catch (err) {
    const msg = err?.message || String(err);
    if (jsonMode) {
      process.stdout.write(JSON.stringify({ ok: false, error: msg }) + "\n");
    } else {
      process.stderr.write(`执行失败：${msg}\n`);
    }
    const isConnOrAuthError =
      err?.status === 401 ||
      err?.status === 403 ||
      err?.name === "AbortError" ||
      err?.code === "ECONNREFUSED" ||
      err?.cause?.code === "ECONNREFUSED" ||
      err?.code === "ENOTFOUND" ||
      err?.cause?.code === "ENOTFOUND" ||
      err?.code === "ETIMEDOUT" ||
      err?.cause?.code === "ETIMEDOUT" ||
      /fetch failed|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT/i.test(msg);
    process.exitCode = isConnOrAuthError ? 2 : 1;
  }
}

main();
