import React, { useEffect, useMemo, useRef, useState } from "react";

import { parseInline, parseMarkdown } from "../notebook";
import * as WB from "../store";

import {
  IMAGE_MODEL_PRESETS,
  MODEL_PRESETS,
  applyImagePresetToConfig,
  applyPresetToConfig,
  fetchProviderModels,
  loadAiImageConfig,
  loadAiModelConfig,
  saveAiImageConfig,
  saveAiModelConfig,
  testImageConnection,
  testLlmConnection,
} from "./llmClient";
import { closeAiModal, useAiUi } from "./aiUiStore";

import type { ListItemNode } from "../notebook";
import type { AiImageConfig, AiModelConfig } from "./llmClient";

// ---------------------------------------------------------------------------
// 通用：AI 设置中心外壳（左侧导航三页：模型与 API / 接入（MCP·CLI）/ 文档与 Skills）
// ---------------------------------------------------------------------------

type AiCenterPage = "models" | "integrations" | "docs";

const CENTER_NAV: { page: AiCenterPage; label: string; desc: string; testid: string }[] = [
  { page: "models", label: "模型与 API", desc: "文本模型 · 生图模型 · 连接测试", testid: "wb-ai-nav-models" },
  { page: "integrations", label: "接入（MCP / CLI）", desc: "MCP 配置 · wb CLI · OpenAPI · 令牌", testid: "wb-ai-nav-integrations" },
  { page: "docs", label: "文档与 Skills", desc: "内置使用文档 · Agent 技能包", testid: "wb-ai-nav-docs" },
];

/** 外壳的 data-testid 随当前页签切换，兼容既有按弹窗区分的定位方式。 */
const CENTER_TESTID: Record<AiCenterPage, string> = {
  models: "wb-ai-settings-dialog",
  integrations: "wb-ai-integrations-dialog",
  docs: "wb-ai-docs-dialog",
};

const AiCenterModal: React.FC<{
  page: AiCenterPage;
  onPage: (p: AiCenterPage) => void;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ page, onPage, onClose, children }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className="wb-modal-backdrop wb-ai-modal-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="wb-modal wb-ai-modal wb-ai-center"
        role="dialog"
        aria-modal="true"
        aria-label="AI 设置"
        data-testid={CENTER_TESTID[page]}
        data-page={page}
      >
        <div className="wb-modal__header">
          <h2 className="wb-modal__title">AI 设置</h2>
          <button
            type="button"
            className="wb-modal__close"
            aria-label="关闭"
            data-testid="wb-ai-modal-close"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="wb-ai-center__body">
          <nav className="wb-ai-center__nav" aria-label="AI 设置分区">
            {CENTER_NAV.map((item) => (
              <button
                key={item.page}
                type="button"
                className={`wb-ai-center__navbtn${page === item.page ? " is-active" : ""}`}
                aria-current={page === item.page ? "page" : undefined}
                data-testid={item.testid}
                onClick={() => onPage(item.page)}
              >
                <span className="wb-ai-center__navtitle">{item.label}</span>
                <span className="wb-ai-center__navdesc">{item.desc}</span>
              </button>
            ))}
          </nav>
          <div className="wb-ai-center__main">{children}</div>
        </div>
      </div>
    </div>
  );
};

/** AI 设置中心：由「设置 → AI 设置…」或各处的设置按钮打开。 */
export const AiSettingsCenter: React.FC = () => {
  const ui = useAiUi();
  const [page, setPage] = useState<AiCenterPage>("models");

  // 打开来源决定初始页签（openAiModal("settings" | "integrations" | "docs")）
  useEffect(() => {
    if (ui.modal === "integrations") {
      setPage("integrations");
    } else if (ui.modal === "docs") {
      setPage("docs");
    } else if (ui.modal === "settings") {
      setPage("models");
    }
  }, [ui.modal]);

  if (!ui.modal) {
    return null;
  }

  return (
    <AiCenterModal page={page} onPage={setPage} onClose={closeAiModal}>
      {page === "models" && <ModelsSettingsPage />}
      {page === "integrations" && <IntegrationsPage />}
      {page === "docs" && <DocsPage initialDocSlug={ui.initialDocSlug} />}
    </AiCenterModal>
  );
};

// ---------------------------------------------------------------------------
// 1. 模型与 API（文本模型 / 可用模型列表 / 生图模型 三张卡片）
// ---------------------------------------------------------------------------

interface ServerStatusInfo {
  hasServerKey: boolean;
  envKeyConfigured?: boolean;
  defaultBaseUrl?: string;
  defaultModel?: string;
  defaultProvider?: string;
  defaultImageBaseUrl?: string;
  defaultImageModel?: string;
  hasImageServerKey?: boolean;
  preset?: string;
}

function matchPresetKeyByBaseUrl(baseUrl: string): string {
  const norm = (s: string) => String(s || "").trim().replace(/\/+$/, "").toLowerCase();
  const target = norm(baseUrl);
  if (!target) {
    return "custom";
  }
  const hit = MODEL_PRESETS.find((p) => p.group === "api" && p.baseUrl && norm(p.baseUrl) === target);
  return hit ? hit.key : "custom";
}

const ModelsSettingsPage: React.FC = () => {
  const [cfg, setCfg] = useState<AiModelConfig>(() => loadAiModelConfig());
  const [imgCfg, setImgCfg] = useState<AiImageConfig>(() => loadAiImageConfig());
  // 打开对话框瞬间的快照：异步拉取服务端默认配置回来后，只填充用户还没改过的字段，避免覆盖用户刚输入的内容
  const initialCfgRef = useRef<AiModelConfig>(cfg);
  const initialImgCfgRef = useRef<AiImageConfig>(imgCfg);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [imgTesting, setImgTesting] = useState(false);
  const [imgTestMsg, setImgTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [imgPreview, setImgPreview] = useState("");
  const [serverStatus, setServerStatus] = useState<ServerStatusInfo>({ hasServerKey: false });
  const [cliStatus, setCliStatus] = useState<Record<string, { installed: boolean }> | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelList, setModelList] = useState<{
    baseUrl: string;
    total: number;
    imageModels: string[];
    textModels: string[];
  } | null>(null);
  const [modelErr, setModelErr] = useState("");

  useEffect(() => {
    let alive = true;
    void Promise.all([
      fetch("/api/ai/v1/llm/status")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch("/api/ai/v1/cli/detect")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([status, cli]) => {
      if (!alive) {
        return;
      }
      if (cli) {
        setCliStatus(cli);
      }
      if (status && typeof status === "object") {
        setServerStatus(status);
        // 本机还没保存过模型配置时，自动套用服务端默认配置（例如部署端已配好蚂蚁数科 MaaS）
        let hasLocalText = false;
        let hasLocalImg = false;
        try {
          hasLocalText = !!localStorage.getItem("infinite-whiteboard:ai-config");
          hasLocalImg = !!localStorage.getItem("infinite-whiteboard:ai-image-config");
        } catch {
          // ignore
        }
        if (!hasLocalText && status.defaultBaseUrl && status.defaultModel) {
          const init = initialCfgRef.current;
          setCfg((prev) => ({
            ...prev,
            preset:
              prev.preset === init.preset ? matchPresetKeyByBaseUrl(status.defaultBaseUrl) : prev.preset,
            provider: prev.provider === init.provider ? "openai" : prev.provider,
            baseUrl: prev.baseUrl === init.baseUrl ? status.defaultBaseUrl : prev.baseUrl,
            model: prev.model === init.model ? status.defaultModel : prev.model,
          }));
        }
        if (!hasLocalImg && status.defaultImageModel) {
          const initImg = initialImgCfgRef.current;
          setImgCfg((prev) => ({
            ...prev,
            model: prev.model === initImg.model ? status.defaultImageModel : prev.model,
            useTextConfig: prev.useTextConfig === initImg.useTextConfig ? true : prev.useTextConfig,
          }));
        }
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const currentPreset = MODEL_PRESETS.find((p) => p.key === cfg.preset) || MODEL_PRESETS.find((p) => p.label === cfg.preset);
  const isCli = cfg.provider === "cli";

  // 生图配置当前生效的 Base URL / Key（勾选「复用文本模型配置」时跟随上方文本模型）
  const effectiveImgBaseUrl = imgCfg.useTextConfig ? cfg.baseUrl : imgCfg.baseUrl;
  const effectiveImgApiKey = imgCfg.useTextConfig ? cfg.apiKey : imgCfg.apiKey;
  const imgPresetKey = IMAGE_MODEL_PRESETS.find((p) => p.model && p.model === imgCfg.model)?.key || "custom";
  const imgPresetHint = IMAGE_MODEL_PRESETS.find((p) => p.key === imgPresetKey)?.hint;
  const serverHasDefaults = !!(
    serverStatus.hasServerKey &&
    (serverStatus.defaultBaseUrl || serverStatus.defaultImageBaseUrl)
  );

  const handlePreset = (key: string) => {
    const next = applyPresetToConfig(key, cfg);
    setCfg(next);
    // 切到蚂蚁数科 MaaS 时，如果当前生图模型还是其它服务商的默认值（或为空），自动换成 MaaS 的极速生图模型
    if (key === "antdigital") {
      setImgCfg((prev) => {
        const isOtherProviderModel = /^(gpt-image|dall-e)/i.test(prev.model || "") || !prev.model;
        return isOtherProviderModel ? { ...prev, model: "minimax-h3-image-highspeed" } : prev;
      });
    }
    setTestMsg(null);
    setModelList(null);
    setModelErr("");
  };

  const applyServerDefaults = () => {
    const base = serverStatus.defaultBaseUrl || serverStatus.defaultImageBaseUrl || "";
    setCfg((prev) => ({
      ...prev,
      preset: matchPresetKeyByBaseUrl(base),
      provider: "openai",
      baseUrl: base,
      model: serverStatus.defaultModel || prev.model,
      apiKey: "",
    }));
    setImgCfg((prev) => ({
      ...prev,
      model: serverStatus.defaultImageModel || prev.model,
      useTextConfig: true,
      baseUrl: "",
      apiKey: "",
    }));
    setTestMsg(null);
    setImgTestMsg(null);
    setImgPreview("");
    setModelList(null);
    setModelErr("");
    WB.showToast("已填入服务端模型配置（Key 留在服务端，无需在页面填写）", "success");
  };

  const handleSave = () => {
    saveAiModelConfig(cfg);
    saveAiImageConfig(imgCfg);
    WB.showToast("AI 模型设置已保存", "success");
    closeAiModal();
  };

  const handleTest = async () => {
    setTesting(true);
    setTestMsg(null);
    try {
      const res = await testLlmConnection(cfg);
      setTestMsg({ ok: true, text: `连接成功，模型回复：「${res.message}」` });
    } catch (err: any) {
      setTestMsg({ ok: false, text: err?.message || String(err) });
    } finally {
      setTesting(false);
    }
  };

  const handleTestImage = async () => {
    setImgTesting(true);
    setImgTestMsg(null);
    setImgPreview("");
    try {
      const res = await testImageConnection({
        baseUrl: effectiveImgBaseUrl,
        apiKey: effectiveImgApiKey,
        model: imgCfg.model.trim(),
      });
      setImgTestMsg({ ok: true, text: res.message });
      if (res.dataUrl) {
        setImgPreview(res.dataUrl);
      }
    } catch (err: any) {
      setImgTestMsg({ ok: false, text: err?.message || String(err) });
    } finally {
      setImgTesting(false);
    }
  };

  const handleFetchModels = async () => {
    setModelsLoading(true);
    setModelErr("");
    setModelList(null);
    try {
      const res = await fetchProviderModels({ baseUrl: cfg.baseUrl, apiKey: cfg.apiKey });
      setModelList({
        baseUrl: res.baseUrl || cfg.baseUrl,
        total: res.total,
        imageModels: res.imageModels || [],
        textModels: res.textModels || [],
      });
      if (res.imageModels?.length && !imgCfg.model.trim()) {
        const prefer = res.imageModels.find((id) => /highspeed/i.test(id)) || res.imageModels[0];
        setImgCfg((prev) => ({ ...prev, model: prefer }));
      }
      WB.showToast(`已获取 ${res.total} 个模型（生图 ${res.imageModels?.length || 0} 个）`, "success");
    } catch (err: any) {
      setModelErr(err?.message || String(err));
    } finally {
      setModelsLoading(false);
    }
  };

  const handleImagePreset = (key: string) => {
    setImgCfg((prev) => applyImagePresetToConfig(key, prev));
    setImgTestMsg(null);
    setImgPreview("");
  };

  return (
    <div className="wb-ai-page wb-ai-page--models" data-testid="wb-ai-settings-page">
      <div className="wb-ai-page__scroll">
        <div className="wb-ai-dlg-desc">
          文本与生图共用同一套 OpenAI 兼容接口配置：文本模型用于「AI 生成」（白板图形 / 思维脑图 / 笔记）与笔记 AI 写作，
          生图模型用于「AI 画板」文生图与参考图编辑。请求默认经本地桥接服务转发，避免浏览器跨域拦截并保护 Key。
        </div>

        {serverHasDefaults && (
          <div className="wb-ai-server-box" data-testid="wb-ai-server-box">
            <div className="wb-ai-server-box__main">
              <div className="wb-ai-server-box__title">服务端已配置模型凭据</div>
              <div className="wb-ai-server-box__desc">
                {serverStatus.defaultBaseUrl && (
                  <>
                    Base URL：<code>{serverStatus.defaultBaseUrl}</code>
                  </>
                )}
                {serverStatus.defaultModel && (
                  <>
                    {" · "}文本模型：<code>{serverStatus.defaultModel}</code>
                  </>
                )}
                {serverStatus.defaultImageModel && (
                  <>
                    {" · "}生图模型：<code>{serverStatus.defaultImageModel}</code>
                  </>
                )}
                <br />
                Key 只保存在服务端，此处可留空；也可一键填入服务端默认配置。
              </div>
            </div>
            <button
              type="button"
              className="wb-btn wb-btn--small"
              data-testid="wb-ai-use-server"
              onClick={applyServerDefaults}
            >
              使用服务端配置
            </button>
          </div>
        )}

        {/* ---------------- 卡片一：文本模型 ---------------- */}
        <section className="wb-ai-card" data-testid="wb-ai-text-section">
          <div className="wb-ai-card__head">
            <div className="wb-ai-card__title">文本模型</div>
            <div className="wb-ai-card__sub">用于 AI 生成（白板图形 / 思维脑图 / 笔记）与笔记 AI 写作</div>
          </div>

          <label className="wb-field">
            <span className="wb-field__label">模型服务商 / 接入方式</span>
            <select
              className="wb-input"
              data-testid="wb-ai-preset"
              value={currentPreset ? currentPreset.key : cfg.preset}
              onChange={(e) => handlePreset(e.target.value)}
            >
              <optgroup label="模型 API（OpenAI 兼容 / Anthropic / Gemini）">
                {MODEL_PRESETS.filter((p) => p.group === "api").map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="本机 AI 软件 CLI（免 API Key）">
                {MODEL_PRESETS.filter((p) => p.group === "cli").map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>

          {currentPreset?.hint && <div className="wb-ai-dlg-hint">{currentPreset.hint}</div>}

          {isCli ? (
            <div className="wb-ai-cli-box" data-testid="wb-ai-cli-status">
              <div className="wb-ai-cli-box__title">本机 CLI 检测（PATH 环境变量）</div>
              <div className="wb-ai-cli-grid">
                {["claude", "codex", "gemini", "ollama"].map((name) => {
                  const st = cliStatus?.[name];
                  return (
                    <div key={name} className="wb-ai-cli-item">
                      <span className={`wb-ai-dot ${st?.installed ? "is-ok" : "is-muted"}`} />
                      <code>{name}</code>
                      <span className="wb-ai-muted">{st ? (st.installed ? "已安装" : "未检测到") : "检测中…"}</span>
                    </div>
                  );
                })}
              </div>
              <label className="wb-field">
                <span className="wb-field__label">模型名称（可选，留空使用 CLI 默认模型）</span>
                <input
                  className="wb-input"
                  data-testid="wb-ai-model"
                  value={cfg.model}
                  placeholder={cfg.cliTool === "ollama" ? "如 llama3.2 / qwen2.5" : "默认"}
                  onChange={(e) => setCfg({ ...cfg, model: e.target.value })}
                />
              </label>
              <div className="wb-ai-dlg-hint">
                提示：本机 CLI 由本地桥接服务通过子进程调用（超时 180 秒），需要启动 dev/preview 服务或 wb-ai-server.mjs 才能使用。生图请使用 API 模型（下方「生图模型」单独填写 Base URL 与 Key）。
              </div>
            </div>
          ) : (
            <>
              <div className="wb-ai-grid-2">
                <label className="wb-field">
                  <span className="wb-field__label">Base URL（OpenAI 兼容填到 /v1）</span>
                  <input
                    className="wb-input"
                    data-testid="wb-ai-baseurl"
                    value={cfg.baseUrl}
                    spellCheck={false}
                    placeholder="https://maas-api.antdigital.com/v1"
                    onChange={(e) => setCfg({ ...cfg, baseUrl: e.target.value })}
                  />
                </label>
                <label className="wb-field">
                  <span className="wb-field__label">文本模型名称（Model）</span>
                  <input
                    className="wb-input"
                    data-testid="wb-ai-model"
                    value={cfg.model}
                    spellCheck={false}
                    placeholder="如 deepseek-v4.1-flash-1214 / deepseek-chat / qwen-plus"
                    onChange={(e) => setCfg({ ...cfg, model: e.target.value })}
                  />
                </label>
              </div>
              <label className="wb-field">
                <span className="wb-field__label">API Key（文本与生图共用）</span>
                <input
                  type="password"
                  className="wb-input"
                  data-testid="wb-ai-apikey"
                  value={cfg.apiKey}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={
                    serverStatus.hasServerKey
                      ? "服务端已配置 Key（此处留空将自动使用）"
                      : currentPreset?.needsKey
                      ? "输入 API Key（sk-...）"
                      : "本地接口通常无需 Key（可留空）"
                  }
                  onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })}
                />
              </label>
              <label className="wb-ai-remember-row">
                <input
                  type="checkbox"
                  data-testid="wb-ai-remember-key"
                  checked={cfg.rememberKey}
                  onChange={(e) => setCfg({ ...cfg, rememberKey: e.target.checked })}
                />
                <span>保存在本机浏览器（不勾选则仅在本次页面会话内存中保留 Key，更安全）</span>
              </label>
              {serverStatus.hasServerKey && (
                <div className="wb-ai-dlg-hint">✓ 服务端已检测到环境变量/配置文件中的 API Key，可直接留空使用。</div>
              )}
            </>
          )}

          <div className="wb-ai-card__test-row">
            <button
              type="button"
              className="wb-btn"
              data-testid="wb-ai-test-btn"
              disabled={testing}
              onClick={() => void handleTest()}
            >
              {testing ? "测试中…" : "测试文本连接"}
            </button>
            <span className="wb-ai-muted">发送一条最短对话，验证 Base URL / Key / 模型是否可用</span>
          </div>
          {testMsg && (
            <div
              className={`wb-ai-test-result ${testMsg.ok ? "is-ok" : "is-error"}`}
              data-testid="wb-ai-test-result"
              role="status"
            >
              {testMsg.ok ? "✓ " : "✕ "}
              {testMsg.text}
            </div>
          )}
        </section>

        {/* ---------------- 卡片二：可用模型列表（从 /models 拉取） ---------------- */}
        <section className="wb-ai-card" data-testid="wb-ai-model-list-card">
          <div className="wb-ai-card__head wb-ai-card__head--row">
            <div>
              <div className="wb-ai-card__title">可用模型列表</div>
              <div className="wb-ai-card__sub">
                从 /models 接口读取可用模型，自动识别生图 / 文本模型，点击即可选用
              </div>
            </div>
            <button
              type="button"
              className="wb-btn wb-btn--small"
              data-testid="wb-ai-fetch-models"
              disabled={modelsLoading || isCli}
              onClick={() => void handleFetchModels()}
            >
              {modelsLoading ? "拉取中…" : "刷新模型列表"}
            </button>
          </div>
          {modelErr && (
            <div className="wb-ai-test-result is-error" data-testid="wb-ai-models-error" role="status">
              ✕ {modelErr}
            </div>
          )}
          {modelList ? (
            <div className="wb-ai-model-picker" data-testid="wb-ai-model-picker">
              <div className="wb-ai-model-picker__group">
                <div className="wb-ai-model-picker__title">
                  生图模型 · {modelList.imageModels.length} 个（点击设为生图模型）
                </div>
                <div className="wb-ai-model-picker__chips">
                  {modelList.imageModels.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`wb-ai-chip${imgCfg.model === id ? " is-active" : ""}`}
                      data-testid="wb-ai-pick-image-model"
                      data-model={id}
                      onClick={() => {
                        setImgCfg((prev) => ({ ...prev, model: id }));
                        setImgTestMsg(null);
                        setImgPreview("");
                      }}
                    >
                      {id}
                    </button>
                  ))}
                  {!modelList.imageModels.length && <span className="wb-ai-muted">未识别到生图模型，可在下方手动填写</span>}
                </div>
              </div>
              <div className="wb-ai-model-picker__group">
                <div className="wb-ai-model-picker__title">
                  文本模型 · {modelList.textModels.length} 个（点击设为文本模型）
                </div>
                <div className="wb-ai-model-picker__chips">
                  {modelList.textModels.slice(0, 24).map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`wb-ai-chip${cfg.model === id ? " is-active" : ""}`}
                      data-testid="wb-ai-pick-text-model"
                      data-model={id}
                      onClick={() => {
                        setCfg((prev) => ({ ...prev, model: id, preset: matchPresetKeyByBaseUrl(prev.baseUrl) }));
                        setTestMsg(null);
                      }}
                    >
                      {id}
                    </button>
                  ))}
                  {!modelList.textModels.length && <span className="wb-ai-muted">未识别到文本模型</span>}
                </div>
              </div>
            </div>
          ) : (
            !modelErr && (
              <div className="wb-ai-dlg-hint">
                点击右上角「刷新模型列表」后，可在此一键选择文本模型与生图模型。
              </div>
            )
          )}
        </section>

        {/* ---------------- 卡片三：生图模型（AI 画板） ---------------- */}
        <section className="wb-ai-card" data-testid="wb-ai-image-section">
          <div className="wb-ai-card__head">
            <div className="wb-ai-card__title">生图模型</div>
            <div className="wb-ai-card__sub">用于「AI 画板」文生图 / 参考图编辑</div>
          </div>
          <div className="wb-ai-grid-2">
            <label className="wb-field">
              <span className="wb-field__label">生图模型预设</span>
              <select
                className="wb-input"
                data-testid="wb-ai-image-preset"
                value={imgPresetKey}
                onChange={(e) => handleImagePreset(e.target.value)}
              >
                {IMAGE_MODEL_PRESETS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                    {p.model ? `（${p.model}）` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="wb-field">
              <span className="wb-field__label">生图模型名称（Model）</span>
              <input
                className="wb-input"
                data-testid="wb-ai-image-model"
                value={imgCfg.model}
                spellCheck={false}
                placeholder="如 minimax-h3-image-highspeed / gpt-image-1"
                onChange={(e) => {
                  setImgCfg((prev) => ({ ...prev, model: e.target.value }));
                  setImgTestMsg(null);
                  setImgPreview("");
                }}
              />
            </label>
          </div>
          {imgPresetHint && <div className="wb-ai-dlg-hint">{imgPresetHint}</div>}
          <label className="wb-ai-remember-row">
            <input
              type="checkbox"
              data-testid="wb-ai-image-use-text"
              checked={imgCfg.useTextConfig}
              onChange={(e) => {
                setImgCfg((prev) => ({ ...prev, useTextConfig: e.target.checked }));
                setImgTestMsg(null);
                setImgPreview("");
              }}
            />
            <span>复用上方文本模型的 Base URL 与 API Key（关闭后可单独填写生图渠道）</span>
          </label>
          {!imgCfg.useTextConfig && (
            <>
              <label className="wb-field">
                <span className="wb-field__label">生图 Base URL（OpenAI 兼容 Images API，填到 /v1）</span>
                <input
                  className="wb-input"
                  data-testid="wb-ai-image-baseurl"
                  value={imgCfg.baseUrl}
                  spellCheck={false}
                  placeholder="https://maas-api.antdigital.com/v1"
                  onChange={(e) => setImgCfg((prev) => ({ ...prev, baseUrl: e.target.value }))}
                />
              </label>
              <label className="wb-field">
                <span className="wb-field__label">生图 API Key</span>
                <input
                  type="password"
                  className="wb-input"
                  data-testid="wb-ai-image-apikey"
                  value={imgCfg.apiKey}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={serverStatus.hasImageServerKey ? "留空将使用服务端已配置的 Key" : "输入生图渠道的 API Key（sk-...）"}
                  onChange={(e) => setImgCfg((prev) => ({ ...prev, apiKey: e.target.value }))}
                />
              </label>
              <label className="wb-ai-remember-row">
                <input
                  type="checkbox"
                  data-testid="wb-ai-image-remember"
                  checked={imgCfg.rememberKey}
                  onChange={(e) => setImgCfg((prev) => ({ ...prev, rememberKey: e.target.checked }))}
                />
                <span>将生图 API Key 保存在本机浏览器（不勾选则仅本次会话有效）</span>
              </label>
            </>
          )}
          <div className="wb-ai-dlg-hint" data-testid="wb-ai-image-effective">
            当前生效：{effectiveImgBaseUrl || "（Base URL 为空，将使用服务端默认）"}
            {" · "}
            模型 {imgCfg.model.trim() || "（未填写）"}
            {imgCfg.useTextConfig && isCli
              ? " · 文本模型为 CLI 没有 Base URL，请取消勾选「复用」并单独填写生图 Base URL 与 Key"
              : ""}
          </div>
          <div className="wb-ai-image-test-row">
            <button
              type="button"
              className="wb-btn"
              data-testid="wb-ai-image-test-btn"
              disabled={imgTesting || !imgCfg.model.trim()}
              onClick={() => void handleTestImage()}
            >
              {imgTesting ? "出图中…（约 5–15 秒）" : "测试出图"}
            </button>
            <span className="wb-ai-muted">真实调用一次生图接口，验证 Base URL / Key / 模型是否可用</span>
          </div>
          {imgTestMsg && (
            <div
              className={`wb-ai-test-result ${imgTestMsg.ok ? "is-ok" : "is-error"}`}
              data-testid="wb-ai-image-test-result"
              role="status"
            >
              {imgTestMsg.ok ? "✓ " : "✕ "}
              {imgTestMsg.text}
            </div>
          )}
          {imgPreview && (
            <div className="wb-ai-image-test-preview" data-testid="wb-ai-image-test-preview">
              <img src={imgPreview} alt="生图测试结果" />
            </div>
          )}
        </section>
      </div>

      <div className="wb-ai-page__footer">
        <span className="wb-ai-page__footer-hint">配置保存在本机浏览器；API Key 仅在勾选「记住」时写入 localStorage</span>
        <div className="wb-ai-actions-spacer" />
        <button type="button" className="wb-btn" onClick={closeAiModal}>
          取消
        </button>
        <button
          type="button"
          className="wb-btn wb-btn--primary"
          data-testid="wb-ai-settings-save"
          onClick={handleSave}
        >
          保存设置
        </button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. 接入（MCP / CLI）
// ---------------------------------------------------------------------------

const IntegrationsPage: React.FC = () => {
  const [health, setHealth] = useState<any>(null);
  const [healthError, setHealthError] = useState("");
  const [tokenInfo, setTokenInfo] = useState<{ token: string; tokenFile: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState("");
  const [showToken, setShowToken] = useState(false);

  useEffect(() => {
    const load = () => {
      fetch("/api/ai/v1/health")
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok || !d.ok) {
            throw new Error("桥接未响应");
          }
          setHealth(d);
          setHealthError("");
        })
        .catch((e) => setHealthError(e?.message || String(e)));
    };
    load();
    fetch("/api/ai/v1/token")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setTokenInfo(d))
      .catch(() => {});
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const origin = window.location.origin;
  const mcpPath = health?.mcpStdioPath || "E:/工程/无限白板项目/excalidraw/scripts/wb-mcp.mjs";
  const cliPath = health?.cliPath || "E:/工程/无限白板项目/excalidraw/scripts/wb-cli.mjs";

  const stdioConfig = JSON.stringify(
    {
      mcpServers: {
        "infinite-whiteboard": {
          command: "node",
          args: [mcpPath],
          env: { WB_BRIDGE_URL: origin },
        },
      },
    },
    null,
    2,
  );

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(""), 1800);
  };

  return (
    <div className="wb-ai-page wb-ai-page--integrations" data-testid="wb-ai-integrations-page">
      <div className="wb-ai-page__scroll">
        <div className="wb-ai-int-status" data-testid="wb-ai-bridge-status">
          <span className={`wb-ai-dot ${health ? "is-ok" : "is-err"}`} />
          {health ? (
            <span>
              本地桥接服务在线 · 当前已连接 <strong>{health.clients}</strong> 个画布客户端
              {health.clients === 0 ? "（外部指令将写入离线云端文件，或打开页面实时绘制）" : "（外部指令将实时画到画布上）"}
            </span>
          ) : (
            <span>桥接服务未连接：{healthError || "请确认通过 dev(3001) / preview(4174) 或 wb-ai-server 打开"}</span>
          )}
        </div>

        <section className="wb-ai-int-section">
          <div className="wb-ai-int-title">
            <strong>方式一：MCP（stdio，推荐本地 Agent 使用）</strong>
            <button type="button" className="wb-btn wb-btn--small" onClick={() => copy("stdio", stdioConfig)}>
              {copiedKey === "stdio" ? "已复制" : "一键复制 JSON"}
            </button>
          </div>
          <p className="wb-ai-dlg-hint">
            将下面配置合并到 Claude Desktop、Cursor 或 WorkBuddy 的 MCP 配置（mcpServers）中，重启客户端即可出现 19 个白板工具：
          </p>
          <pre className="wb-ai-code" data-testid="wb-ai-mcp-stdio-json">{stdioConfig}</pre>
        </section>

        <section className="wb-ai-int-section">
          <div className="wb-ai-int-title">
            <strong>方式二：MCP（Streamable HTTP，远程/多客户端）</strong>
            <button type="button" className="wb-btn wb-btn--small" onClick={() => copy("mcp-http", `${origin}/api/ai/mcp`)}>
              {copiedKey === "mcp-http" ? "已复制" : "复制 URL"}
            </button>
          </div>
          <pre className="wb-ai-code">{`${origin}/api/ai/mcp`}</pre>
        </section>

        <section className="wb-ai-int-section">
          <div className="wb-ai-int-title">
            <strong>方式三：wb CLI 与远程 HTTP API / OpenAPI</strong>
            <button
              type="button"
              className="wb-btn wb-btn--small"
              onClick={() => copy("openapi", `${origin}/api/ai/v1/openapi.json`)}
            >
              {copiedKey === "openapi" ? "已复制" : "复制 OpenAPI 地址"}
            </button>
          </div>
          <pre className="wb-ai-code">{`node "${cliPath}" doctor
node "${cliPath}" draw --prompt "画一个用户登录流程图"
node "${cliPath}" mindmap --stdin --structure logic
node "${cliPath}" note --title "会议纪要" --file minutes.md`}</pre>
          <p className="wb-ai-dlg-hint">
            OpenAPI 地址：{origin}/api/ai/v1/openapi.json（可直接导入 Dify / Coze 扣子 / 自定义 GPTs，鉴权选 Bearer Token）
          </p>
        </section>

        <section className="wb-ai-int-section">
          <div className="wb-ai-int-title">
            <strong>访问令牌（Bearer Token）</strong>
            {tokenInfo?.token && (
              <div className="wb-ai-inline-btns">
                <button type="button" className="wb-btn wb-btn--small" onClick={() => setShowToken(!showToken)}>
                  {showToken ? "隐藏" : "显示"}
                </button>
                <button
                  type="button"
                  className="wb-btn wb-btn--small"
                  onClick={() => copy("token", tokenInfo.token)}
                  data-testid="wb-ai-copy-token"
                >
                  {copiedKey === "token" ? "已复制" : "复制 Token"}
                </button>
              </div>
            )}
          </div>
          <p className="wb-ai-dlg-hint">
            {showToken && tokenInfo ? tokenInfo.token : `令牌文件保存在：${tokenInfo?.tokenFile || health?.tokenFile || "WB_CLOUD_DIR/.wb-ai-bridge.json"}（本机 CLI 与 MCP 会自动读取，无需手填）`}
          </p>
        </section>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. 文档与 Skills（复用笔记本 Markdown 解析器，纯 React 渲染无 XSS）
// ---------------------------------------------------------------------------

function renderInlineNodes(text: string, keyPrefix: string): React.ReactNode[] {
  const tokens = parseInline(text || "");
  return tokens.map((t: any, i: number) => {
    const k = `${keyPrefix}-${i}`;
    switch (t.type) {
      case "strong":
        return <strong key={k}>{t.text}</strong>;
      case "em":
        return <em key={k}>{t.text}</em>;
      case "del":
        return <del key={k}>{t.text}</del>;
      case "code":
        return (
          <code key={k} className="wb-ai-md-code">
            {t.text}
          </code>
        );
      case "link": {
        const safe = /^(https?:\/\/|#|\/|\.\/)/i.test(t.href || "") ? t.href : "#";
        return (
          <a key={k} href={safe} target={safe.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
            {t.text}
          </a>
        );
      }
      default:
        return <React.Fragment key={k}>{t.text}</React.Fragment>;
    }
  });
}

function renderListItems(items: ListItemNode[], keyPrefix: string): React.ReactNode {
  if (!items?.length) return null;
  const firstOrdered = items[0]?.ordered;
  const Tag = firstOrdered ? "ol" : "ul";
  return (
    <Tag key={keyPrefix} className="wb-ai-md-list">
      {items.map((it, idx) => (
        <li key={`${keyPrefix}-${idx}`}>
          {it.checked !== null && <input type="checkbox" checked={it.checked} readOnly />}
          {renderInlineNodes(it.text, `${keyPrefix}-${idx}`)}
          {it.children?.length ? renderListItems(it.children, `${keyPrefix}-${idx}c`) : null}
        </li>
      ))}
    </Tag>
  );
}

const MarkdownView: React.FC<{ markdown: string }> = ({ markdown }) => {
  const blocks = useMemo(() => parseMarkdown(markdown || ""), [markdown]);
  return (
    <div className="wb-ai-md">
      {blocks.map((b: any, i: number) => {
        switch (b.type) {
          case "heading": {
            const Tag = `h${Math.min(4, Math.max(1, b.level))}` as "h1" | "h2" | "h3" | "h4";
            return <Tag key={i}>{renderInlineNodes(b.text, `h${i}`)}</Tag>;
          }
          case "paragraph":
            return <p key={i}>{renderInlineNodes(b.text, `p${i}`)}</p>;
          case "list":
            return <React.Fragment key={i}>{renderListItems(b.items, `l${i}`)}</React.Fragment>;
          case "quote":
            return (
              <blockquote key={i}>
                {(b.lines || []).map((l: string, idx: number) => (
                  <p key={idx}>{renderInlineNodes(l, `q${i}-${idx}`)}</p>
                ))}
              </blockquote>
            );
          case "code":
            return (
              <pre key={i} className="wb-ai-code">
                <code>{b.code}</code>
              </pre>
            );
          case "hr":
            return <hr key={i} />;
          default:
            return null;
        }
      })}
    </div>
  );
};

const DocsPage: React.FC<{ initialDocSlug?: string }> = ({ initialDocSlug }) => {
  const [list, setList] = useState<{ slug: string; title: string }[]>([]);
  const [skills, setSkills] = useState<{ name: string; dir: string; description: string }[]>([]);
  const [skillsDir, setSkillsDir] = useState("");
  const [activeSlug, setActiveSlug] = useState<string>(initialDocSlug || "README");
  const [content, setContent] = useState("加载中…");
  const [skillsView, setSkillsView] = useState(false);

  useEffect(() => {
    fetch("/api/ai/v1/docs")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.docs)) {
          setList(d.docs.map((x: any) => ({ slug: x.slug, title: x.title })));
          const preferred = initialDocSlug && d.docs.some((x: any) => x.slug === initialDocSlug)
            ? initialDocSlug
            : d.docs[0]?.slug || "README";
          // 只在目标文档变化时才切换（触发下方 effect 重新拉取正文）；不能无条件清空 content，
          // 否则正文请求先返回时会被这里清掉且 activeSlug 未变化、不会再拉取，导致正文空白。
          setActiveSlug(preferred);
        }
        if (Array.isArray(d.skills)) setSkills(d.skills);
        if (d.skillsDir) setSkillsDir(d.skillsDir);
      })
      .catch(() => setContent("读取文档列表失败：请确认通过本地服务（3001/4174/独立服务）访问。"));
  }, [initialDocSlug]);

  useEffect(() => {
    if (!activeSlug || skillsView) return;
    setContent("加载中…");
    fetch(`/api/ai/v1/docs/${encodeURIComponent(activeSlug)}`)
      .then((r) => r.json())
      .then((d) => setContent(d.content || d.error || ""))
      .catch(() => setContent("文档加载失败"));
  }, [activeSlug, skillsView]);

  return (
    <div className="wb-ai-page wb-ai-page--docs" data-testid="wb-ai-docs-page">
      <div className="wb-ai-docs-layout">
        <div className="wb-ai-docs-nav">
          <button
            type="button"
            className={`wb-ai-docs-nav__item${skillsView ? " is-active" : ""}`}
            data-testid="wb-ai-docs-skills-tab"
            onClick={() => setSkillsView(true)}
          >
            ✦ Skills 技能包
          </button>
          <div className="wb-ai-docs-nav__sep">使用文档</div>
          {list.map((d) => (
            <button
              key={d.slug}
              type="button"
              className={`wb-ai-docs-nav__item${!skillsView && activeSlug === d.slug ? " is-active" : ""}`}
              data-testid={`wb-ai-doc-${d.slug}`}
              onClick={() => {
                setSkillsView(false);
                setActiveSlug(d.slug);
              }}
            >
              {d.title.replace(/^.*?·\s*/, "")}
            </button>
          ))}
        </div>
        <div className="wb-ai-docs-body" data-testid="wb-ai-docs-content">
          {skillsView ? (
            <div>
              <h2>Agent Skills 技能包（共 {skills.length} 套）</h2>
              <p>遵循标准 SKILL.md 规范，可直接复制到 WorkBuddy（~/.workbuddy/skills/）或 Claude Code（.claude/skills/）目录使用。</p>
              <div className="wb-ai-code">技能包目录：{skillsDir || "excalidraw/skills/"}</div>
              {skills.map((s) => (
                <div key={s.name} className="wb-ai-skill-card">
                  <strong>{s.name}</strong>
                  <p>{s.description}</p>
                  <code>{s.dir}</code>
                </div>
              ))}
              <h3>内置接口速览</h3>
              <ul>
                <li>JS SDK：页面控制台直接调用 <code>window.WBAI.tools()</code> 或 <code>WBAI.invoke(&quot;wb_draw_shapes&quot;, ...)</code></li>
                <li>MCP：支持 stdio（scripts/wb-mcp.mjs）与 Streamable HTTP（/api/ai/mcp）</li>
                <li>HTTP / CLI：REST <code>/api/ai/v1/*</code>、OpenAPI <code>/api/ai/v1/openapi.json</code>、<code>scripts/wb-cli.mjs</code></li>
              </ul>
            </div>
          ) : (
            <MarkdownView markdown={content} />
          )}
        </div>
      </div>
    </div>
  );
};
