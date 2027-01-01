/**
 * 前端模型配置存取与请求参数组装。
 * API Key 安全规则：
 *  - 默认只保存在内存（刷新页面后清除），或写入服务端环境变量 WB_AI_API_KEY；
 *  - 仅当用户勾选「保存在本机浏览器」时才写 localStorage；
 *  - 绝不写入白板文档 / 心跳上报，只在需要调用模型时传给桥接代理 /llm/chat 或 /generate。
 */

export interface AiModelConfig {
  preset: string;
  provider: "openai" | "anthropic" | "gemini" | "cli";
  baseUrl: string;
  model: string;
  apiKey: string;
  rememberKey: boolean;
  cliTool?: "claude" | "codex" | "gemini" | "ollama";
  timeoutMs?: number;
}

export interface ModelPresetItem {
  key: string;
  label: string;
  group: "api" | "cli";
  provider: AiModelConfig["provider"];
  baseUrl: string;
  model: string;
  cliTool?: AiModelConfig["cliTool"];
  needsKey: boolean;
  hint?: string;
}

export const MODEL_PRESETS: ModelPresetItem[] = [
  {
    key: "antdigital",
    label: "蚂蚁数科 MaaS（AntDigital）",
    group: "api",
    provider: "openai",
    baseUrl: "https://maas-api.antdigital.com/v1",
    model: "deepseek-v4.1-flash-1214",
    needsKey: true,
    hint: "同一套 Base URL 与 Key 同时支持文本模型（deepseek-v4.1-flash-1214 / qwen4-max / minimax-m4 / kimi-k3.1-pro 等）与生图模型（minimax-h3-image-highspeed / minimax-h3-image）；可点「刷新模型列表」一键拉取并选择",
  },
  {
    key: "deepseek",
    label: "DeepSeek（深度求索）",
    group: "api",
    provider: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    needsKey: true,
  },
  {
    key: "qwen",
    label: "通义千问（阿里云百炼）",
    group: "api",
    provider: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    needsKey: true,
  },
  {
    key: "kimi",
    label: "Kimi（Moonshot）",
    group: "api",
    provider: "openai",
    baseUrl: "https://api.moonshot.cn/v1",
    model: "moonshot-v1-8k",
    needsKey: true,
  },
  {
    key: "glm",
    label: "智谱 GLM",
    group: "api",
    provider: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash",
    needsKey: true,
  },
  {
    key: "openai",
    label: "OpenAI",
    group: "api",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    needsKey: true,
  },
  {
    key: "ollama-api",
    label: "本地 Ollama（HTTP 接口）",
    group: "api",
    provider: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:7b",
    needsKey: false,
    hint: "无需 API Key，需本地已运行 ollama serve 并拉取对应模型",
  },
  {
    key: "anthropic",
    label: "Anthropic Claude（API）",
    group: "api",
    provider: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-20250514",
    needsKey: true,
  },
  {
    key: "gemini",
    label: "Google Gemini（API）",
    group: "api",
    provider: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
    needsKey: true,
  },
  {
    key: "custom",
    label: "自定义 OpenAI 兼容接口",
    group: "api",
    provider: "openai",
    baseUrl: "",
    model: "",
    needsKey: false,
    hint: "填写到 /v1 的 Base URL；本地中转或公司网关都可用",
  },
  {
    key: "cli-claude",
    label: "本机 Claude Code CLI（免 API Key）",
    group: "cli",
    provider: "cli",
    baseUrl: "",
    model: "",
    cliTool: "claude",
    needsKey: false,
    hint: "调用本机已安装的 claude 命令（走订阅额度），通过本地桥接服务执行",
  },
  {
    key: "cli-codex",
    label: "本机 Codex CLI（免 API Key）",
    group: "cli",
    provider: "cli",
    baseUrl: "",
    model: "",
    cliTool: "codex",
    needsKey: false,
    hint: "调用本机已安装的 codex 命令",
  },
  {
    key: "cli-gemini",
    label: "本机 Gemini CLI（免 API Key）",
    group: "cli",
    provider: "cli",
    baseUrl: "",
    model: "",
    cliTool: "gemini",
    needsKey: false,
    hint: "调用本机已安装的 gemini 命令",
  },
  {
    key: "cli-ollama",
    label: "本机 Ollama CLI（离线模型）",
    group: "cli",
    provider: "cli",
    baseUrl: "",
    model: "llama3.2",
    cliTool: "ollama",
    needsKey: false,
    hint: "执行 ollama run <模型>，完全离线运行",
  },
];

const CONFIG_KEY = "infinite-whiteboard:ai-config";
const KEY_STORAGE = "infinite-whiteboard:ai-key";
/** 仅本次会话保存的 API Key（不落地磁盘） */
let sessionApiKey = "";

// ---------------------------------------------------------------------------
// 生图模型配置（AI 画板 / 参考图编辑；与文本模型共用同一设置弹窗）
// ---------------------------------------------------------------------------

export interface AiImageConfig {
  /** 生图模型 id，例如 minimax-h3-image-highspeed / gpt-image-1 */
  model: string;
  /** 独立生图 Base URL（仅 useTextConfig=false 时生效） */
  baseUrl: string;
  /** 独立生图 API Key（仅 useTextConfig=false 时生效） */
  apiKey: string;
  rememberKey: boolean;
  /** 复用上方文本模型的 Base URL 与 API Key（默认开启） */
  useTextConfig: boolean;
  timeoutMs?: number;
}

export interface ImageModelPreset {
  key: string;
  label: string;
  model: string;
  hint?: string;
}

export const IMAGE_MODEL_PRESETS: ImageModelPreset[] = [
  {
    key: "minimax-fast",
    label: "MiniMax H3 Image 极速（推荐）",
    model: "minimax-h3-image-highspeed",
    hint: "约 5–10 秒出图，支持文生图与参考图编辑（蚂蚁数科 MaaS）",
  },
  {
    key: "minimax-hq",
    label: "MiniMax H3 Image 高质量",
    model: "minimax-h3-image",
    hint: "画质更好、耗时略长，同样支持参考图编辑（蚂蚁数科 MaaS）",
  },
  { key: "gpt-image-1", label: "OpenAI gpt-image-1", model: "gpt-image-1" },
  { key: "dall-e-3", label: "OpenAI DALL·E 3", model: "dall-e-3" },
  { key: "custom", label: "自定义生图模型", model: "", hint: "填写你的 OpenAI 兼容 Images API 模型名称" },
];

export interface ImageSizePreset {
  value: string;
  label: string;
  hint: string;
}

export const IMAGE_SIZE_PRESETS: ImageSizePreset[] = [
  { value: "1024x1024", label: "1:1 方图", hint: "1024×1024" },
  { value: "768x1024", label: "3:4 竖图", hint: "768×1024" },
  { value: "1024x768", label: "4:3 横图", hint: "1024×768" },
  { value: "768x1344", label: "9:16 长竖图", hint: "768×1344" },
  { value: "1280x720", label: "16:9 宽屏", hint: "1280×720" },
];

const IMAGE_CONFIG_KEY = "infinite-whiteboard:ai-image-config";
const IMAGE_KEY_STORAGE = "infinite-whiteboard:ai-image-key";
/** 生图 Key 的会话内存副本（不落地磁盘） */
let sessionImageKey = "";

export function createDefaultImageConfig(): AiImageConfig {
  return {
    model: "minimax-h3-image-highspeed",
    baseUrl: "",
    apiKey: "",
    rememberKey: false,
    useTextConfig: true,
    timeoutMs: 180000,
  };
}

export function loadAiImageConfig(): AiImageConfig {
  const def = createDefaultImageConfig();
  try {
    const raw = localStorage.getItem(IMAGE_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        Object.assign(def, parsed);
      }
    }
  } catch {
    // ignore
  }
  try {
    const saved = localStorage.getItem(IMAGE_KEY_STORAGE);
    if (saved && !sessionImageKey) {
      sessionImageKey = saved;
      def.rememberKey = true;
    }
  } catch {
    // ignore
  }
  if (!def.apiKey && sessionImageKey) {
    def.apiKey = sessionImageKey;
  }
  return def;
}

export function saveAiImageConfig(cfg: AiImageConfig): AiImageConfig {
  sessionImageKey = cfg.apiKey || "";
  const toStore = {
    model: cfg.model,
    baseUrl: cfg.baseUrl,
    rememberKey: cfg.rememberKey,
    useTextConfig: cfg.useTextConfig,
    timeoutMs: cfg.timeoutMs,
  };
  try {
    localStorage.setItem(IMAGE_CONFIG_KEY, JSON.stringify(toStore));
    if (cfg.rememberKey && sessionImageKey) {
      localStorage.setItem(IMAGE_KEY_STORAGE, sessionImageKey);
    } else {
      localStorage.removeItem(IMAGE_KEY_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent("wb:ai-config-changed"));
  return { ...cfg, apiKey: sessionImageKey };
}

export function applyImagePresetToConfig(key: string, prev: AiImageConfig): AiImageConfig {
  const p = IMAGE_MODEL_PRESETS.find((item) => item.key === key) || IMAGE_MODEL_PRESETS[0];
  return {
    ...prev,
    model: p.key === "custom" ? (IMAGE_MODEL_PRESETS.some((x) => x.model === prev.model) ? "" : prev.model) : p.model,
  };
}

/** 当前生效的生图请求配置：复用文本配置时取文本模型的 baseUrl / apiKey */
export function getImageRequestConfig(override?: Partial<AiImageConfig>) {
  const img = { ...loadAiImageConfig(), ...(override || {}) };
  const text = loadAiModelConfig();
  const useText = img.useTextConfig !== false;
  return {
    baseUrl: useText ? text.baseUrl : img.baseUrl,
    apiKey: useText ? text.apiKey : img.apiKey,
    model: img.model,
    timeoutMs: img.timeoutMs || 180000,
  };
}

export function getPublicImageDefaults() {
  const img = loadAiImageConfig();
  return { model: img.model };
}

const BRIDGE_UNREACHABLE_MSG = "无法连接本地 AI 桥接服务，请确认本地预览 / 服务端仍在运行后重试";

/** 浏览器对网络层失败（连接被拒 / 预览服务已退出）只会抛出 TypeError: Failed to fetch，这里转成可读提示 */
async function bridgeFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new Error(BRIDGE_UNREACHABLE_MSG);
  }
}

/** 拉取服务商可用模型列表（经本地桥接转发，自动按 id 区分生图 / 文本） */
export async function fetchProviderModels(opts: { baseUrl: string; apiKey: string }): Promise<{
  ok: boolean;
  baseUrl?: string;
  total: number;
  imageModels: string[];
  textModels: string[];
  models: { id: string; displayName: string; kind: string }[];
}> {
  const res = await bridgeFetch("/api/ai/v1/llm/models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseUrl: opts.baseUrl, apiKey: opts.apiKey, timeoutMs: 20000 }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

/** 测试生图（真实调用一次 Images API，返回耗时与预览图） */
export async function testImageConnection(
  cfg: { baseUrl: string; apiKey: string; model: string },
  prompt = "一只坐在窗台上的橘猫，温暖水彩风格",
): Promise<{ ok: boolean; message: string; dataUrl?: string; elapsedMs?: number }> {
  const res = await bridgeFetch("/api/ai/v1/images/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      prompt,
      n: 1,
      size: "1024x1024",
      timeoutMs: 120000,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  const first = data?.images?.[0];
  if (!first?.dataUrl) {
    throw new Error("接口未返回图片数据");
  }
  return {
    ok: true,
    message: `出图成功：${data.model || cfg.model} · ${Math.round((data.elapsedMs || 0) / 100) / 10}s · ${first.bytes ? Math.round(first.bytes / 1024) + " KB" : ""}`,
    dataUrl: first.dataUrl,
    elapsedMs: data.elapsedMs,
  };
}

export function createDefaultConfig(): AiModelConfig {
  const p = MODEL_PRESETS[0];
  return {
    preset: p.key,
    provider: p.provider,
    baseUrl: p.baseUrl,
    model: p.model,
    apiKey: "",
    rememberKey: false,
    cliTool: p.cliTool,
    timeoutMs: 180000,
  };
}

export function loadAiModelConfig(): AiModelConfig {
  const def = createDefaultConfig();
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        Object.assign(def, parsed);
      }
    }
  } catch {
    // ignore
  }
  // Key：优先会话内存，其次本机持久化（用户显式勾选过才存在）
  try {
    const saved = localStorage.getItem(KEY_STORAGE);
    if (saved) {
      sessionApiKey = saved;
      def.rememberKey = true;
    }
  } catch {
    // ignore
  }
  def.apiKey = sessionApiKey;
  return def;
}

export function saveAiModelConfig(cfg: AiModelConfig): AiModelConfig {
  sessionApiKey = cfg.apiKey || "";
  const toStore = {
    preset: cfg.preset,
    provider: cfg.provider,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    rememberKey: cfg.rememberKey,
    cliTool: cfg.cliTool,
    timeoutMs: cfg.timeoutMs,
  };
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(toStore));
    if (cfg.rememberKey && sessionApiKey) {
      localStorage.setItem(KEY_STORAGE, sessionApiKey);
    } else {
      localStorage.removeItem(KEY_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent("wb:ai-config-changed"));
  return { ...cfg, apiKey: sessionApiKey };
}

export function applyPresetToConfig(key: string, prev: AiModelConfig): AiModelConfig {
  const p = MODEL_PRESETS.find((item) => item.key === key) || MODEL_PRESETS[0];
  return {
    ...prev,
    preset: p.key,
    provider: p.provider,
    baseUrl: p.baseUrl,
    model: p.model,
    cliTool: p.cliTool,
  };
}

/** 组装发送给服务端代理的 llm 配置（含 Key） */
export function getLlmRequestConfig(override?: Partial<AiModelConfig>) {
  const cfg = loadAiModelConfig();
  const merged = { ...cfg, ...(override || {}) };
  const apiKey = override?.apiKey !== undefined ? override.apiKey : sessionApiKey || cfg.apiKey;
  return {
    provider: merged.provider,
    preset: merged.preset,
    baseUrl: merged.baseUrl,
    model: merged.model,
    apiKey,
    cliTool: merged.cliTool,
    timeoutMs: merged.timeoutMs || 180000,
  };
}

/** 组装非敏感的模型默认配置，供心跳上报给桥接服务作为默认模型参数 */
export function getPublicLlmDefaults() {
  const cfg = loadAiModelConfig();
  return {
    provider: cfg.provider,
    preset: cfg.preset,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    cliTool: cfg.cliTool,
  };
}

export async function testLlmConnection(cfg: AiModelConfig): Promise<{ ok: boolean; message: string }> {
  const res = await bridgeFetch("/api/ai/v1/llm/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: cfg.provider,
      preset: cfg.preset,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      apiKey: cfg.apiKey,
      cliTool: cfg.cliTool,
      messages: [{ role: "user", content: "请只回复两个字：正常" }],
      maxTokens: 32,
      timeoutMs: 60000,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return { ok: true, message: String(data?.text || "已连通").slice(0, 80) };
}
