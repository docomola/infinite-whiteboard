/**
 * 服务端 LLM 适配层：OpenAI 兼容 / Anthropic Messages / Google Gemini / 本机 AI CLI。
 * 全部走服务端发起，API Key 只保存在服务端环境变量或内存/本机配置，避免浏览器 CORS 与泄露。
 * 零第三方依赖（Node 18+ 原生 fetch 与 child_process）。
 */

import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { requestJson } from "./net-retry.mjs";

const execFileAsync = promisify(execFile);

const DEFAULT_BASE_URLS = {
  openai: "https://api.openai.com/v1",
  deepseek: "https://api.deepseek.com/v1",
  qwen: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  kimi: "https://api.moonshot.cn/v1",
  glm: "https://open.bigmodel.cn/api/paas/v4",
  ollama: "http://127.0.0.1:11434/v1",
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
};

export function resolveBaseUrl(provider, baseUrl, preset) {
  let url = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!url) {
    if (provider === "anthropic") {
      return DEFAULT_BASE_URLS.anthropic;
    }
    if (provider === "gemini") {
      return DEFAULT_BASE_URLS.gemini;
    }
    url = DEFAULT_BASE_URLS[preset] || DEFAULT_BASE_URLS.openai;
  }
  if (provider === "openai") {
    if (/\/chat\/completions$/i.test(url)) {
      return url;
    }
    // Ollama 裸地址 http://127.0.0.1:11434 自动补 /v1
    if (/:(?:11434)$/.test(url) && !/\/v1$/i.test(url)) {
      url = `${url}/v1`;
    }
    return `${url}/chat/completions`;
  }
  if (provider === "anthropic") {
    if (/\/messages$/i.test(url)) {
      return url;
    }
    return `${url}/messages`;
  }
  return url; // gemini 单独拼接
}

/** 读取 API Key：显式传入 > 环境变量 WB_AI_API_KEY > 本地服务端配置文件 */
export function resolveApiKey(cloudDir, explicitKey) {
  if (explicitKey && String(explicitKey).trim()) {
    return String(explicitKey).trim();
  }
  if (process.env.WB_AI_API_KEY && process.env.WB_AI_API_KEY.trim()) {
    return process.env.WB_AI_API_KEY.trim();
  }
  try {
    const cfgPath = path.join(cloudDir, ".wb-ai-provider.json");
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
      if (cfg && typeof cfg.apiKey === "string" && cfg.apiKey.trim()) {
        return cfg.apiKey.trim();
      }
    }
  } catch {
    // ignore
  }
  return "";
}

async function fetchWithTimeout(url, init, timeoutMs = 120000) {
  try {
    const res = await requestJson(url, {
      method: (init && init.method) || "GET",
      headers: (init && init.headers) || {},
      body: init ? init.body : null,
      timeoutMs,
    });
    if (!res.ok) {
      const data = res.data;
      const text = res.text;
      const msg =
        data?.error?.message ||
        data?.message ||
        data?.error ||
        text.slice(0, 400) ||
        `HTTP ${res.status}`;
      const err = new Error(`模型服务返回错误（HTTP ${res.status}）：${typeof msg === "string" ? msg : JSON.stringify(msg)}`);
      err.status = res.status;
      throw err;
    }
    return res.data ?? res.text;
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`模型请求超时（${Math.round(timeoutMs / 1000)} 秒未响应）`);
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
      throw new Error(`无法连接模型服务 ${host}（${reason}${code ? ` ${code}` : ""}）：请检查本机网络 / 代理设置，或稍后重试`);
    }
    throw err;
  }
}

function splitSystemMessages(messages) {
  const system = (messages || [])
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const rest = (messages || [])
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content ?? "") }));
  return { system, rest };
}

// ---------------------------------------------------------------------------
// 本机 AI CLI 后端
// ---------------------------------------------------------------------------

let cliDetectCache = { at: 0, value: null };
const CLI_TOOLS = ["claude", "codex", "gemini", "ollama"];

export async function detectLocalClis(force = false) {
  if (!force && cliDetectCache.value && Date.now() - cliDetectCache.at < 30000) {
    return cliDetectCache.value;
  }
  const result = {};
  await Promise.all(
    CLI_TOOLS.map(async (tool) => {
      try {
        const cmd = process.platform === "win32" ? "where" : "which";
        const { stdout } = await execFileAsync(cmd, [tool], { timeout: 6000, windowsHide: true });
        const first = String(stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] || "";
        const lines = String(stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const preferred =
          process.platform === "win32"
            ? lines.find((l) => /\.exe$/i.test(l)) || lines.find((l) => /\.(cmd|bat)$/i.test(l)) || lines[0] || ""
            : lines[0] || "";
        result[tool] = { installed: !!preferred, path: preferred };
      } catch {
        result[tool] = { installed: false, path: "" };
      }
    }),
  );
  cliDetectCache = { at: Date.now(), value: result };
  return result;
}

function resolveCliInvocation(cliTool, model, customCommand) {
  if (Array.isArray(customCommand) && customCommand.length) {
    const args = customCommand.slice(1).map(String);
    return { command: String(customCommand[0]), args, useStdin: true };
  }
  if (typeof customCommand === "string" && customCommand.trim()) {
    // 支持简单引号拆分，{prompt} 支持数组与字符串两种写法统一替换
    const tokens = customCommand.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
    const args = tokens.map((t) => t.replace(/^["']|["']$/g, ""));
    return { command: args[0], args: args.slice(1), useStdin: true };
  }

  const m = model && String(model).trim() && String(model).trim() !== "default" ? String(model).trim() : "";
  switch (cliTool) {
    case "claude":
      return {
        command: "claude",
        args: ["-p", "--output-format", "text", ...(m ? ["--model", m] : [])],
        useStdin: true,
      };
    case "codex":
      return {
        command: "codex",
        args: ["exec", "--skip-git-repo-check", ...(m ? ["--model", m] : []), "-"],
        useStdin: true,
      };
    case "gemini":
      return { command: "gemini", args: m ? ["-m", m] : [], useStdin: true };
    case "ollama":
      return { command: "ollama", args: ["run", m || "llama3.2"], useStdin: true };
    default:
      throw new Error(`未知的本机 CLI 工具：${cliTool}（支持 claude / codex / gemini / ollama）`);
  }
}

// 并发队列限制（最多 2 个本机 CLI 子进程同时运行）
let activeCliCount = 0;
const cliQueue = [];
async function acquireCliSlot() {
  if (activeCliCount < 2) {
    activeCliCount++;
    return;
  }
  await new Promise((resolve) => cliQueue.push(resolve));
  activeCliCount++;
}
function releaseCliSlot() {
  activeCliCount--;
  const next = cliQueue.shift();
  if (next) {
    next();
  }
}

async function runCliCompletion(opts) {
  const { cliTool = "claude", model = "", prompt, timeoutMs = 180000, cliCommand } = opts;
  const invocation = resolveCliInvocation(cliTool, model, cliCommand);
  await acquireCliSlot();
  try {
    const realArgs = invocation.args.map((a) => (a.includes("{prompt}") ? a.replace(/\{prompt\}/g, prompt) : a));
    // 始终同时把提示词写入 stdin（无论是否使用 {prompt} 占位符），并关闭 stdin 使子进程能读到 EOF
    const text = await spawnWithInput(invocation.command, realArgs, prompt, timeoutMs);
    if (!text.text.trim()) {
      throw new Error(`本机 AI CLI（${cliTool}）没有返回文本内容${text.stderr ? `：${text.stderr.slice(0, 300)}` : ""}`);
    }
    return { text: text.text, provider: "cli", model: model || cliTool };
  } finally {
    releaseCliSlot();
  }
}

const exeResolveCache = new Map();
function resolveWindowsCommand(command) {
  if (process.platform !== "win32") {
    return command;
  }
  if (/\.exe$/i.test(command)) {
    return command;
  }
  if (/\.(cmd|bat)$/i.test(command)) {
    return command;
  }
  if (command.includes("/") || command.includes("\\")) {
    try {
      if (fs.existsSync(command) && /\.exe$/i.test(command)) {
        return command;
      }
    } catch {
      // ignore
    }
  }
  const cached = exeResolveCache.get(command);
  if (cached && Date.now() - cached.at < 30000) {
    return cached.value;
  }
  let resolved = command;
  try {
    const stdout = execFileSync("where", [command], {
      encoding: "utf-8",
      timeout: 3000,
      windowsHide: true,
    });
    const lines = String(stdout)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const exeLine = lines.find((l) => /\.exe$/i.test(l));
    const cmdLine = lines.find((l) => /\.(cmd|bat)$/i.test(l));
    // Windows npm 全局 CLI 通常第一行是无扩展名的 POSIX shell 脚本，cmd.exe 无法直接执行；
    // 必须优先选 .exe，其次 .cmd/.bat，最后才回退首行。
    resolved = exeLine || cmdLine || lines[0] || command;
  } catch {
    // ignore: fallback to ComSpec wrapper below
  }
  exeResolveCache.set(command, { at: Date.now(), value: resolved });
  return resolved;
}

function spawnWithInput(command, args, inputText, timeoutMs) {
  return new Promise((resolve, reject) => {
    let cmd = command;
    let finalArgs = args;
    let verbatim = false;
    if (process.platform === "win32") {
      const resolved = resolveWindowsCommand(command);
      if (/\.exe$/i.test(resolved)) {
        // 真正的 .exe（如 node.exe / python.exe）：直接 CreateProcess，libuv 负责 argv 转义，
        // 不经 cmd.exe，{prompt} 占位符中的引号/换行/&/%PATH% 等字符均按原样传递且无注入风险。
        cmd = resolved;
        finalArgs = args;
      } else {
        // .cmd / .bat 包装脚本：经 ComSpec 执行。
        // 使用 /d /s /c 且最外层再包一对引号 + windowsVerbatimArguments: true，避免 cmd.exe 剥掉首参引号；
        // 内部参数去除双引号并包裹在引号内，确保特殊字符（& | > < 等）永远留在引号内不会被当作命令执行。
        const comspec = process.env.ComSpec || "cmd.exe";
        const safeTokens = [resolved, ...args].map((a) => `"${String(a).replace(/"/g, "")}"`);
        const inner = safeTokens.join(" ");
        cmd = comspec;
        finalArgs = ["/d", "/s", "/c", `"${inner}"`];
        verbatim = true;
      }
    }

    let child;
    try {
      child = spawn(cmd, finalArgs, {
        shell: false,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        ...(verbatim ? { windowsVerbatimArguments: true } : {}),
      });
    } catch (err) {
      reject(new Error(`无法启动本机 AI CLI「${command}」：${err.message}`));
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      try {
        if (process.platform === "win32") {
          spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        // ignore
      }
      reject(new Error(`本机 AI CLI 执行超时（${Math.round(timeoutMs / 1000)} 秒）`));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf-8");
      if (stdout.length > 16 * 1024 * 1024) {
        stdout = stdout.slice(-8 * 1024 * 1024);
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf-8");
      if (stderr.length > 1024 * 1024) {
        stderr = stderr.slice(-512 * 1024);
      }
    });
    child.on("error", (err) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      reject(new Error(`无法启动本机 AI CLI「${command}」：${err.message}（请确认已安装并加入 PATH）`));
    });
    child.on("close", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(`本机 AI CLI 退出码 ${code}：${stderr.trim().slice(0, 600) || "无输出"}`));
      } else {
        resolve({ text: stdout.trim(), stderr: stderr.trim(), code });
      }
    });
    child.stdin.on("error", () => {});
    if (inputText) {
      child.stdin.write(inputText);
    }
    child.stdin.end();
  });
}

export async function chatWithProvider(opts) {
  const provider = opts.provider || "openai";
  if (provider === "cli") {
    const { system, rest } = splitSystemMessages(opts.messages);
    const transcript = rest.map((m) => `${m.role === "assistant" ? "助手" : "用户"}：${m.content}`).join("\n\n");
    const fullPrompt = `${system ? `${system}\n\n` : ""}${transcript}\n\n请直接给出最终结果，不要解释过程。`;
    return runCliCompletion({
      cliTool: opts.cliTool || "claude",
      model: opts.model || "",
      prompt: fullPrompt,
      timeoutMs: opts.timeoutMs || 180000,
      cliCommand: opts.cliCommand,
    });
  }

  const apiKey = opts.apiKey || "";
  const model = opts.model || (provider === "anthropic" ? "claude-sonnet-4-20250514" : provider === "gemini" ? "gemini-2.5-flash" : "gpt-4o-mini");
  const temperature = typeof opts.temperature === "number" ? opts.temperature : 0.4;
  const maxTokens = typeof opts.maxTokens === "number" ? opts.maxTokens : 8192;
  const timeoutMs = opts.timeoutMs || 180000;

  if (provider === "anthropic") {
    if (!apiKey) {
      throw new Error("未配置 Anthropic API Key（请在 AI 设置中填写，或设置环境变量 WB_AI_API_KEY）");
    }
    const url = resolveBaseUrl("anthropic", opts.baseUrl);
    const { system, rest } = splitSystemMessages(opts.messages);
    const data = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          temperature,
          ...(system ? { system } : {}),
          messages: rest,
        }),
      },
      timeoutMs,
    );
    const text = Array.isArray(data?.content)
      ? data.content.filter((b) => b?.type === "text").map((b) => b.text || "").join("")
      : "";
    if (!text) {
      throw new Error("Anthropic 返回了空内容");
    }
    return { text, usage: data.usage, provider, model: data.model || model };
  }

  if (provider === "gemini") {
    if (!apiKey) {
      throw new Error("未配置 Gemini API Key（请在 AI 设置中填写，或设置环境变量 WB_AI_API_KEY）");
    }
    const base = resolveBaseUrl("gemini", opts.baseUrl);
    const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const { system, rest } = splitSystemMessages(opts.messages);
    const body = {
      contents: rest.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      generationConfig: { temperature, maxOutputTokens: maxTokens },
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    };
    if (opts.responseFormat === "json_object") {
      body.generationConfig.responseMimeType = "application/json";
    }
    const data = await fetchWithTimeout(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, timeoutMs);
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p?.text || "").join("");
    if (!text) {
      throw new Error("Gemini 返回了空内容（可能被安全策略拦截）");
    }
    return { text, usage: data.usageMetadata, provider, model };
  }

  // OpenAI 兼容（openai / deepseek / qwen / kimi / glm / ollama / custom）
  const isLocalOllama = /127\.0\.0\.1:11434|localhost:11434/.test(opts.baseUrl || "") || opts.preset === "ollama";
  if (!apiKey && !isLocalOllama) {
    throw new Error("未配置 API Key（请在「设置 → AI 设置…」中填写，或设置环境变量 WB_AI_API_KEY）");
  }
  const url = resolveBaseUrl("openai", opts.baseUrl, opts.preset);
  const headers = { "Content-Type": "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const body = {
    model,
    messages: (opts.messages || []).map((m) => {
      const msg = { role: m.role, content: m.content ?? "" };
      if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
        msg.tool_calls = m.tool_calls;
      }
      if (m.tool_call_id) {
        msg.tool_call_id = m.tool_call_id;
      }
      if (m.name) {
        msg.name = m.name;
      }
      return msg;
    }),
    temperature,
    max_tokens: maxTokens,
  };
  if (opts.responseFormat === "json_object") {
    body.response_format = { type: "json_object" };
  }
  // 重复惩罚（部分场景如线稿插画长 JSON 输出需要抑制模型陷入重复循环）
  if (typeof opts.frequencyPenalty === "number") {
    body.frequency_penalty = opts.frequencyPenalty;
  }
  if (typeof opts.presencePenalty === "number") {
    body.presence_penalty = opts.presencePenalty;
  }
  // 函数调用（画布助手等场景）：透传 tools / tool_choice，返回 toolCalls
  if (Array.isArray(opts.tools) && opts.tools.length) {
    body.tools = opts.tools;
    body.tool_choice = opts.toolChoice || "auto";
  }
  const data = await fetchWithTimeout(url, { method: "POST", headers, body: JSON.stringify(body) }, timeoutMs);
  const message = data?.choices?.[0]?.message || {};
  const text = typeof message.content === "string" ? message.content : "";
  const toolCalls =
    Array.isArray(message.tool_calls) && message.tool_calls.length ? message.tool_calls : undefined;
  if (!text.trim() && !toolCalls) {
    throw new Error("模型接口未返回文本内容（响应中缺少 choices[0].message.content）");
  }
  return {
    text,
    ...(toolCalls ? { toolCalls } : {}),
    finishReason: data?.choices?.[0]?.finish_reason,
    usage: data.usage,
    provider,
    model: data.model || model,
  };
}

export function getServerLlmStatus(cloudDir) {
  let hasFileKey = false;
  let fileCfg = {};
  try {
    const cfgPath = path.join(cloudDir, ".wb-ai-provider.json");
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
      if (parsed && typeof parsed === "object") {
        fileCfg = parsed;
      }
    }
  } catch {
    fileCfg = {};
  }
  try {
    hasFileKey = !!resolveApiKey(cloudDir, "");
  } catch {
    hasFileKey = false;
  }
  return {
    hasServerKey: hasFileKey || !!process.env.WB_AI_API_KEY,
    envKeyConfigured: !!process.env.WB_AI_API_KEY,
    defaultBaseUrl: process.env.WB_AI_BASE_URL || fileCfg.baseUrl || "",
    defaultModel: process.env.WB_AI_MODEL || fileCfg.model || "",
    defaultProvider: process.env.WB_AI_PROVIDER || fileCfg.provider || "openai",
    defaultImageBaseUrl:
      process.env.WB_AI_IMAGE_BASE_URL || fileCfg.imageBaseUrl || fileCfg.baseUrl || process.env.WB_AI_BASE_URL || "",
    defaultImageModel: process.env.WB_AI_IMAGE_MODEL || fileCfg.imageModel || "",
    envImageKeyConfigured: !!process.env.WB_AI_IMAGE_API_KEY,
    hasImageServerKey: !!(process.env.WB_AI_IMAGE_API_KEY || hasFileKey || process.env.WB_AI_API_KEY),
    preset: fileCfg.preset || "",
  };
}
