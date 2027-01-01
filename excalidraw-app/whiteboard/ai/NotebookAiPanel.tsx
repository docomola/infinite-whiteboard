/**
 * 无限白板：笔记本 AI 写作面板（文生笔记 / 续写 / 润色 / 扩写 / 总结 / 大纲 / 待办 / 翻译）。
 *
 * 作为笔记页右侧的并排侧栏渲染（不遮挡正文）；调用桥接层 /api/ai/v1/llm/chat，
 * 支持把结果「存入新笔记 / 追加到文末 / 插入到光标处 / 替换选中」。
 */

import { useEffect, useMemo, useRef, useState } from "react";

import { chatCanvasAssistant } from "../ai-canvas-client";
import { getLlmRequestConfig } from "./llmClient";
import { openAiModal } from "./aiUiStore";
import {
  NOTEBOOK_AI_TASKS,
  buildNotebookAiMessages,
  buildTranslateRetryMessages,
  cleanAiMarkdown,
  getNotebookAiTask,
  looksUntranslated,
  resolveNotebookAiMaterial,
} from "../notebook-ai";

import type { NotebookAiTaskId } from "../notebook-ai";

export interface NotebookAiContext {
  title: string;
  markdown: string;
  selection: string;
  hasSelection: boolean;
  view: "edit" | "preview";
}

export type NotebookAiApplyAction = "new-note" | "append" | "insert" | "replace";

export interface NotebookAiApplyResult {
  ok: boolean;
  message: string;
}

interface Props {
  getContext: () => NotebookAiContext;
  onApply: (
    text: string,
    action: NotebookAiApplyAction,
  ) => NotebookAiApplyResult;
  onClose: () => void;
  /** 递增时聚焦输入框（命令面板 / 菜单打开时使用） */
  focusToken?: number;
}

const TASK_KEY = "infinite-whiteboard:notebook-ai-task";

const loadTask = (): NotebookAiTaskId => {
  try {
    const raw = localStorage.getItem(TASK_KEY);
    if (raw && NOTEBOOK_AI_TASKS.some((t) => t.id === raw)) {
      return raw as NotebookAiTaskId;
    }
  } catch {
    // ignore
  }
  return "write";
};

const NotebookAiPanel = ({
  getContext,
  onApply,
  onClose,
  focusToken,
}: Props) => {
  const [tab, setTab] = useState<NotebookAiTaskId>(loadTask);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [scope, setScope] = useState<"auto" | "selection" | "note">("auto");
  const [result, setResult] = useState<string>("");
  const [resultElapsed, setResultElapsed] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ctxInfo, setCtxInfo] = useState<NotebookAiContext>({
    title: "",
    markdown: "",
    selection: "",
    hasSelection: false,
    view: "edit",
  });
  const [model, setModel] = useState(() => getLlmRequestConfig().model);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const reqIdRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  const task = getNotebookAiTask(tab);
  const instruction = drafts[tab] || "";
  const getContextRef = useRef(getContext);
  getContextRef.current = getContext;

  // 切换任务时刷新当前笔记 / 选区信息（避免依赖 getContext 造成重复渲染）
  useEffect(() => {
    setCtxInfo(getContextRef.current());
  }, [tab]);

  // 聚焦输入框（由命令面板 / 菜单触发）
  useEffect(() => {
    if (focusToken) {
      const el = inputRef.current;
      if (el) {
        el.focus();
      }
    }
  }, [focusToken]);

  // 模型名变化
  useEffect(() => {
    const onCfg = () => setModel(getLlmRequestConfig().model);
    window.addEventListener("wb:ai-config-changed", onCfg);
    return () => window.removeEventListener("wb:ai-config-changed", onCfg);
  }, []);

  // 生成计时
  useEffect(() => {
    if (!loading) {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    setElapsed(0);
    const start = Date.now();
    timerRef.current = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 250);
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [loading]);

  useEffect(() => {
    return () => {
      reqIdRef.current++;
    };
  }, []);

  const setInstruction = (value: string) => {
    setDrafts((prev) => ({ ...prev, [tab]: value }));
  };

  const switchTask = (id: NotebookAiTaskId) => {
    if (id === tab) {
      return;
    }
    reqIdRef.current++;
    setLoading(false);
    setTab(id);
    setResult("");
    setResultElapsed(null);
    setError(null);
    setNotice(null);
    setScope("auto");
    try {
      localStorage.setItem(TASK_KEY, id);
    } catch {
      // ignore
    }
  };

  const materialPreview = useMemo(() => {
    const hasSel = ctxInfo.hasSelection && ctxInfo.selection.trim().length > 0;
    const note = ctxInfo.markdown.trim();
    const effectiveScope =
      scope === "selection" && hasSel
        ? "selection"
        : scope === "note" && note
        ? "note"
        : undefined;
    return resolveNotebookAiMaterial({
      task: tab,
      instruction,
      title: ctxInfo.title,
      markdown: ctxInfo.markdown,
      selection: ctxInfo.selection,
      scope: effectiveScope,
    });
  }, [ctxInfo, instruction, scope, tab]);

  const run = async () => {
    const ctx = getContextRef.current();
    setCtxInfo(ctx);
    const text = instruction.trim();
    if (task.id === "custom" && !text) {
      setError("请先输入你的问题或要求");
      inputRef.current?.focus();
      return;
    }
    if (task.id === "write" && !text) {
      setError("请先输入笔记主题或要求");
      inputRef.current?.focus();
      return;
    }
    if (task.id === "translate" && !text && !ctx.markdown.trim()) {
      setError("当前笔记为空，请先在输入框里填写要翻译的内容或目标语言");
      inputRef.current?.focus();
      return;
    }
    if (
      task.source !== "topic" &&
      !text &&
      !ctx.markdown.trim() &&
      !ctx.selection.trim()
    ) {
      setError("当前笔记为空，请先写一点内容或填写要求");
      inputRef.current?.focus();
      return;
    }
    const hasSel = ctx.selection.trim().length > 0;
    const effectiveScope =
      scope === "selection" && hasSel
        ? "selection"
        : scope === "note" && ctx.markdown.trim()
        ? "note"
        : undefined;
    const messages = buildNotebookAiMessages({
      task: tab,
      instruction: text,
      title: ctx.title,
      markdown: ctx.markdown,
      selection: ctx.selection,
      scope: effectiveScope,
    });
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError(null);
    setNotice(null);
    setResult("");
    setResultElapsed(null);
    const startedAt = Date.now();
    try {
      const callModel = (maxTokens: number) =>
        chatCanvasAssistant(messages, {
          maxTokens,
          temperature: task.temperature,
          timeoutMs: 150000,
        });
      let data: { text: string };
      try {
        data = await callModel(task.maxTokens);
      } catch (firstErr: any) {
        // 模型偶发空回复（如输出被截断 / 推理占满输出预算）：自动重试一次，并适当放宽输出上限
        const firstMsg = String(firstErr?.message || firstErr || "");
        if (!/未返回文本内容|缺少 choices\[0\]\.message\.content/i.test(firstMsg)) {
          throw firstErr;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        if (reqId !== reqIdRef.current) {
          return;
        }
        data = await callModel(Math.min(4000, task.maxTokens + 800));
      }
      if (reqId !== reqIdRef.current) {
        return;
      }
      let rawText = data.text || "";
      // 翻译兜底：模型偶尔会用原文语言改写 / 扩写而不是翻译，检测到疑似未翻译时自动重试一次
      if (task.id === "translate") {
        const translateTarget = text || "英文";
        const translateSource = (ctx.selection.trim() || ctx.markdown || "").trim();
        if (looksUntranslated(rawText, translateTarget, translateSource)) {
          const retry = await chatCanvasAssistant(
            buildTranslateRetryMessages(messages, translateTarget),
            {
              maxTokens: task.maxTokens,
              temperature: 0.2,
              timeoutMs: 150000,
            },
          );
          if (reqId !== reqIdRef.current) {
            return;
          }
          if (
            retry.text &&
            !looksUntranslated(retry.text, translateTarget, translateSource)
          ) {
            rawText = retry.text;
          }
        }
      }
      const cleaned = cleanAiMarkdown(rawText);
      if (!cleaned) {
        setError(
          "模型没有返回正文内容，请换一种说法或稍后重试；如持续为空可在「模型设置」里换一个文本模型。",
        );
      } else {
        setResult(cleaned);
        setResultElapsed(Date.now() - startedAt);
      }
    } catch (err: any) {
      if (reqId !== reqIdRef.current) {
        return;
      }
      const msg = String(err?.message || err || "生成失败");
      setError(
        /key|密钥|401|403|unauthor/i.test(msg)
          ? `${msg}\n提示：请点击「模型设置」检查文本模型的 BaseURL 与 API Key。`
          : msg,
      );
    } finally {
      if (reqId === reqIdRef.current) {
        setLoading(false);
      }
    }
  };

  const cancel = () => {
    reqIdRef.current++;
    setLoading(false);
  };

  const clearResult = () => {
    setResult("");
    setResultElapsed(null);
    setError(null);
    setNotice(null);
  };

  const apply = (action: NotebookAiApplyAction) => {
    if (!result.trim()) {
      return;
    }
    const res = onApply(result, action);
    if (res.ok) {
      setError(null);
      setNotice(res.message);
      setCtxInfo(getContextRef.current());
    } else {
      setNotice(null);
      setError(res.message || "操作失败");
    }
  };

  const copyResult = async () => {
    try {
      await navigator.clipboard.writeText(result);
      setNotice("已复制到剪贴板");
    } catch {
      const ta = inputRef.current;
      if (ta) {
        ta.value = result;
        ta.select();
        document.execCommand("copy");
      }
      setNotice("已复制到剪贴板");
    }
  };

  const canUseSelection = ctxInfo.hasSelection;
  const canUseNote = ctxInfo.markdown.trim().length > 0;

  return (
    <aside
      className="nbai-panel"
      data-testid="nbm-ai-panel"
      data-task={tab}
      data-loading={loading ? "true" : "false"}
      data-has-result={result ? "true" : "false"}
      data-source={materialPreview.source}
      aria-label="AI 写作"
    >
      <div className="nbai-head">
        <div className="nbai-head__title">
          <span className="nbai-logo" aria-hidden="true">
            AI
          </span>
          <span>AI 写作</span>
          <span
            className="nbai-head__model"
            data-testid="nbm-ai-model"
            title={`当前文本模型：${model}`}
          >
            {model}
          </span>
        </div>
        <button
          type="button"
          className="nbai-iconbtn"
          data-testid="nbm-ai-close"
          title="关闭 AI 写作面板"
          aria-label="关闭 AI 写作面板"
          onClick={onClose}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
          </svg>
        </button>
      </div>

      <div className="nbai-tasks" role="tablist" aria-label="AI 写作任务">
        {NOTEBOOK_AI_TASKS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`nbai-task${tab === t.id ? " is-active" : ""}`}
            data-testid={`nbm-ai-task-${t.id}`}
            data-task={t.id}
            title={t.desc}
            onClick={() => switchTask(t.id)}
          >
            <span className="nbai-task__emoji" aria-hidden="true">
              {t.emoji}
            </span>
            {t.label}
          </button>
        ))}
      </div>

      <div className="nbai-body">
        <div className="nbai-desc" data-testid="nbm-ai-desc">
          {task.desc}
        </div>

        <div className="nbai-material" data-testid="nbm-ai-material">
          <span className="nbai-material__label">参考内容</span>
          <span
            className="nbai-material__value"
            data-source={materialPreview.source}
          >
            {materialPreview.label}
          </span>
          {task.source !== "topic" && (canUseSelection || canUseNote) && (
            <span className="nbai-material__chips">
              <button
                type="button"
                className={`nbai-chip${scope === "auto" ? " is-active" : ""}`}
                data-testid="nbm-ai-scope-auto"
                title="自动：有选中内容时用选中内容，否则用整篇笔记"
                onClick={() => setScope("auto")}
              >
                自动
              </button>
              {canUseSelection && (
                <button
                  type="button"
                  className={`nbai-chip${scope === "selection" ? " is-active" : ""}`}
                  data-testid="nbm-ai-scope-selection"
                  title="只处理编辑区里选中的文字"
                  onClick={() => setScope("selection")}
                >
                  选中
                </button>
              )}
              {canUseNote && (
                <button
                  type="button"
                  className={`nbai-chip${scope === "note" ? " is-active" : ""}`}
                  data-testid="nbm-ai-scope-note"
                  title="处理当前笔记全文"
                  onClick={() => setScope("note")}
                >
                  全文
                </button>
              )}
            </span>
          )}
        </div>

        <textarea
          ref={inputRef}
          className="nbai-input"
          data-testid="nbm-ai-input"
          value={instruction}
          placeholder={task.placeholder}
          spellCheck={false}
          rows={3}
          onChange={(e) => {
            setInstruction(e.target.value);
            if (error) {
              setError(null);
            }
          }}
          onFocus={() => setCtxInfo(getContextRef.current())}
          onKeyDown={(e) => {
            e.stopPropagation();
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              if (!loading) {
                void run();
              }
            }
          }}
        />

        <div className="nbai-runrow">
          <button
            type="button"
            className="nbai-btn nbai-btn--primary"
            data-testid="nbm-ai-run"
            disabled={loading}
            onClick={() => void run()}
          >
            {loading
              ? "生成中…"
              : result
              ? "重新生成"
              : `开始${task.label}`}
          </button>
          {loading && (
            <button
              type="button"
              className="nbai-btn"
              data-testid="nbm-ai-cancel"
              onClick={cancel}
            >
              取消
            </button>
          )}
          {result && !loading && (
            <button
              type="button"
              className="nbai-btn"
              data-testid="nbm-ai-clear"
              onClick={clearResult}
            >
              清空
            </button>
          )}
          <button
            type="button"
            className="nbai-link"
            data-testid="nbm-ai-settings"
            title="打开 AI 模型与 API 设置（文本模型 / 生图模型 / API Key）"
            onClick={() => openAiModal("settings")}
          >
            模型设置
          </button>
        </div>

        {loading && (
          <div className="nbai-status nbai-status--loading" data-testid="nbm-ai-loading">
            <span className="nbai-spinner" aria-hidden="true" />
            正在用 {model} 生成… 已用时 {elapsed}s
          </div>
        )}

        {error && (
          <div className="nbai-error" data-testid="nbm-ai-error" role="alert">
            {error}
          </div>
        )}

        {notice && (
          <div className="nbai-notice" data-testid="nbm-ai-notice" role="status">
            {notice}
          </div>
        )}

        {result && !loading && (
          <div className="nbai-result" data-testid="nbm-ai-result">
            <div className="nbai-result__head">
              <span className="nbai-result__title">生成结果</span>
              <span className="nbai-result__meta" data-testid="nbm-ai-result-meta">
                {result.length} 字
                {resultElapsed !== null
                  ? ` · ${(resultElapsed / 1000).toFixed(1)}s`
                  : ""}
              </span>
            </div>
            <textarea
              className="nbai-result__text"
              data-testid="nbm-ai-result-text"
              readOnly
              spellCheck={false}
              value={result}
              onFocus={(e) => e.currentTarget.select()}
            />
            <div className="nbai-actions">
              <button
                type="button"
                className="nbai-btn nbai-btn--primary"
                data-testid="nbm-ai-new-note"
                title="把结果保存为一篇新笔记（首个 # 标题会作为笔记标题）"
                onClick={() => apply("new-note")}
              >
                存入新笔记
              </button>
              <button
                type="button"
                className="nbai-btn"
                data-testid="nbm-ai-append"
                title="追加到当前笔记末尾"
                disabled={!canUseNote}
                onClick={() => apply("append")}
              >
                追加到文末
              </button>
              <button
                type="button"
                className="nbai-btn"
                data-testid="nbm-ai-insert"
                title="插入到编辑区光标位置（预览视图下会插入到文末）"
                disabled={!canUseNote}
                onClick={() => apply("insert")}
              >
                插入到光标处
              </button>
              <button
                type="button"
                className="nbai-btn"
                data-testid="nbm-ai-replace"
                title="用结果替换编辑区里选中的文字"
                disabled={!canUseSelection}
                onClick={() => apply("replace")}
              >
                替换选中
              </button>
              <button
                type="button"
                className="nbai-btn"
                data-testid="nbm-ai-copy"
                onClick={() => void copyResult()}
              >
                复制
              </button>
            </div>
          </div>
        )}

        {!result && !loading && !error && (
          <div className="nbai-hint" data-testid="nbm-ai-hint">
            <div className="nbai-hint__title">可以这样用</div>
            <ul>
              <li>「文生笔记」：输入主题，让 AI 写一篇完整笔记，再点「存入新笔记」。</li>
              <li>「润色 / 扩写 / 翻译」：在编辑区选中文字，点「开始」即可只处理选中部分。</li>
              <li>生成结果支持追加到文末、插入光标处或替换选中内容。</li>
            </ul>
          </div>
        )}
      </div>
    </aside>
  );
};

export default NotebookAiPanel;
