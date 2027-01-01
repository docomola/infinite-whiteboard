import React, { useEffect, useMemo, useState } from "react";

import * as WB from "../store";
import { getNativeMenus } from "../native";
import * as Focus from "../focus";
import { adaptElementsForBackground, countMindMapNodes, outlineToMindMapData } from "../../../scripts/ai-bridge/transforms.mjs";

import {
  IMAGE_SIZE_PRESETS,
  MODEL_PRESETS,
  getLlmRequestConfig,
  loadAiImageConfig,
  loadAiModelConfig,
} from "./llmClient";
import { getAiClientId } from "./bridgeClient";
import { getEffectiveCanvasBackgroundForPage } from "./tools";
import { closeAiPanel, openAiModal } from "./aiUiStore";

interface HistoryItem {
  id: string;
  role: "user" | "assistant" | "error";
  text: string;
  time: string;
  undoable?: boolean;
}

/** 面板目标随当前工作模式自动适配（不合并、不提供页签切换） */
type TargetKind = "shapes" | "mindmap" | "note" | "image";

const TARGET_BY_MODE: Record<string, TargetKind> = {
  whiteboard: "shapes",
  mindmap: "mindmap",
  notebook: "note",
  "ai-canvas": "image",
};

const TARGET_META: Record<
  TargetKind,
  {
    label: string;
    promptLabel: string;
    placeholder: string;
    autoApplyLabel: string;
  }
> = {
  shapes: {
    label: "白板图形",
    promptLabel: "描述你想生成的白板图形",
    placeholder: "例如：画一台台式电脑的线稿，包含显示器、主机箱、键盘和鼠标；或：画一个用户登录流程图……",
    autoApplyLabel: "跳过预览，生成后直接应用到画布",
  },
  mindmap: {
    label: "思维脑图",
    promptLabel: "描述脑图主题或大纲",
    placeholder: "例如：帮我梳理一份 AI 白板功能的发布计划……",
    autoApplyLabel: "跳过预览，生成后直接写入脑图",
  },
  note: {
    label: "笔记",
    promptLabel: "描述你想生成的笔记",
    placeholder: "例如：写一篇周会纪要，包含项目进度与下周待办……",
    autoApplyLabel: "跳过预览，生成后直接写入笔记",
  },
  image: {
    label: "AI 画板生图",
    promptLabel: "描述画面内容",
    placeholder: "例如：一只坐在窗台上的橘猫，温暖水彩风格……",
    autoApplyLabel: "",
  },
};

const STRUCTURE_LABEL: Record<string, string> = {
  mindmap: "思维导图",
  logic: "逻辑图",
  org: "组织图",
};

function MiniPreview({ elements, backgroundColor }: { elements: any[]; backgroundColor?: string }) {
  const bg = backgroundColor || "#ffffff";
  const list = adaptElementsForBackground((elements || []).filter((e) => e && !e.isDeleted), bg);
  if (!list.length) {
    return <div className="wb-ai-mini-empty">无可预览图形</div>;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of list) {
    const pts = Array.isArray(el.points) ? el.points : null;
    if (pts) {
      for (const p of pts) {
        minX = Math.min(minX, el.x + p[0]);
        minY = Math.min(minY, el.y + p[1]);
        maxX = Math.max(maxX, el.x + p[0]);
        maxY = Math.max(maxY, el.y + p[1]);
      }
    } else {
      minX = Math.min(minX, el.x);
      minY = Math.min(minY, el.y);
      maxX = Math.max(maxX, el.x + (el.width || 0));
      maxY = Math.max(maxY, el.y + (el.height || 0));
    }
  }
  const pad = 24;
  const w = Math.max(40, maxX - minX + pad * 2);
  const h = Math.max(40, maxY - minY + pad * 2);
  const unit = Math.max(w, h) / 280;

  return (
    <svg
      className="wb-ai-mini-svg"
      viewBox={`${minX - pad} ${minY - pad} ${w} ${h}`}
      style={{ maxHeight: 220, background: bg, borderRadius: 8 }}
      data-testid="wb-ai-preview-svg"
    >
      {list.map((el, i) => {
        const stroke = el.strokeColor || "#1e1e1e";
        const fill = el.backgroundColor && el.backgroundColor !== "transparent" ? el.backgroundColor : "none";
        const sw = Math.max(1.5, unit * 1.5);
        if (el.type === "rectangle") {
          return (
            <rect
              key={el.id || i}
              x={el.x}
              y={el.y}
              width={el.width}
              height={el.height}
              rx={unit * 6}
              fill={fill}
              stroke={stroke}
              strokeWidth={sw}
            />
          );
        }
        if (el.type === "ellipse") {
          return (
            <ellipse
              key={el.id || i}
              cx={el.x + el.width / 2}
              cy={el.y + el.height / 2}
              rx={el.width / 2}
              ry={el.height / 2}
              fill={fill}
              stroke={stroke}
              strokeWidth={sw}
            />
          );
        }
        if (el.type === "diamond") {
          const cx = el.x + el.width / 2;
          const cy = el.y + el.height / 2;
          return (
            <polygon
              key={el.id || i}
              points={`${cx},${el.y} ${el.x + el.width},${cy} ${cx},${el.y + el.height} ${el.x},${cy}`}
              fill={fill}
              stroke={stroke}
              strokeWidth={sw}
            />
          );
        }
        if (el.type === "text") {
          const fs = el.fontSize || 20;
          const txt = String(el.text || "").split("\n")[0].slice(0, 24);
          if (el.containerId) {
            return (
              <text
                key={el.id || i}
                x={el.x + el.width / 2}
                y={el.y + el.height / 2}
                fontSize={fs}
                fill={stroke}
                textAnchor="middle"
                dominantBaseline="central"
              >
                {txt}
              </text>
            );
          }
          return (
            <text key={el.id || i} x={el.x} y={el.y + fs} fontSize={fs} fill={stroke}>
              {txt}
            </text>
          );
        }
        if (el.type === "arrow" || el.type === "line") {
          const pts = (el.points || [[0, 0], [el.width || 0, el.height || 0]]) as number[][];
          const coords = pts.map((p) => `${el.x + p[0]},${el.y + p[1]}`).join(" ");
          const last = pts[pts.length - 1] || [0, 0];
          const prev = pts[pts.length - 2] || [0, 0];
          const lx = el.x + last[0];
          const ly = el.y + last[1];
          const ang = Math.atan2(ly - (el.y + prev[1]), lx - (el.x + prev[0]));
          const ahLen = unit * 14;
          const ahWing = unit * 9;
          const p1x = lx - ahLen * Math.cos(ang) + ahWing * Math.sin(ang);
          const p1y = ly - ahLen * Math.sin(ang) - ahWing * Math.cos(ang);
          const p2x = lx - ahLen * Math.cos(ang) - ahWing * Math.sin(ang);
          const p2y = ly - ahLen * Math.sin(ang) + ahWing * Math.cos(ang);
          return (
            <g key={el.id || i}>
              <polyline
                points={coords}
                fill="none"
                stroke={stroke}
                strokeWidth={sw}
                strokeLinejoin="round"
                strokeDasharray={el.strokeStyle === "dashed" ? `${unit * 6} ${unit * 4}` : undefined}
              />
              {el.type === "arrow" && el.endArrowhead !== null && pts.length >= 2 && (
                <polygon points={`${lx},${ly} ${p1x},${p1y} ${p2x},${p2y}`} fill={stroke} />
              )}
            </g>
          );
        }
        return null;
      })}
    </svg>
  );
}

function extractCurrentNoteMarkdown(st: any): { markdown: string; noteId: string | null } {
  const page = st.doc.pages.find((p: any) => p.id === st.doc.activePageId) || st.doc.pages[0];
  const nb = page?.notebook;
  if (!nb || !Array.isArray(nb.notes) || !nb.notes.length) {
    return { markdown: "", noteId: null };
  }
  const active = nb.notes.find((n: any) => n.id === nb.activeNoteId) || nb.notes[0];
  return { markdown: active?.markdown || "", noteId: active?.id || null };
}

export const AiAssistantPanel: React.FC = () => {
  const st = WB.useWhiteboard();
  const target: TargetKind = TARGET_BY_MODE[st.mode] || "shapes";
  const meta = TARGET_META[target];

  const [channel, setChannel] = useState<"auto" | "mermaid" | "skeleton" | "illustration">("auto");
  const [placeMode, setPlaceMode] = useState<"append" | "replace">("append");
  const [structure, setStructure] = useState<"mindmap" | "logic" | "org">("mindmap");
  const [mmMerge, setMmMerge] = useState(false);
  const [noteAction, setNoteAction] = useState("create");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteFolder, setNoteFolder] = useState("");
  const [noteEmoji, setNoteEmoji] = useState("");
  const [imageSize, setImageSize] = useState("1024x1024");

  const [prompt, setPrompt] = useState("");
  const [autoApply, setAutoApply] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needSettings, setNeedSettings] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [cfgTick, setCfgTick] = useState(0);

  useEffect(() => {
    const onCfg = () => setCfgTick((n) => n + 1);
    window.addEventListener("wb:ai-config-changed", onCfg);
    return () => window.removeEventListener("wb:ai-config-changed", onCfg);
  }, []);

  useEffect(() => {
    const onPromptFill = (ev: Event) => {
      const detail = (ev as CustomEvent).detail;
      if (detail?.prompt) {
        setPrompt(detail.prompt);
      }
    };
    window.addEventListener("wb:ai-fill-prompt", onPromptFill);
    return () => window.removeEventListener("wb:ai-fill-prompt", onPromptFill);
  }, []);

  const modelSummary = useMemo(() => {
    void cfgTick;
    if (target === "image") {
      const img = loadAiImageConfig();
      return `生图模型 · ${img.model || "未填模型"}`;
    }
    const cfg = loadAiModelConfig();
    const preset = MODEL_PRESETS.find((p) => p.key === cfg.preset);
    if (cfg.provider === "cli") {
      return preset ? preset.label : `本机 CLI · ${cfg.cliTool}`;
    }
    return `${preset?.label.split("（")[0] || cfg.provider} · ${cfg.model || "未填模型"}`;
  }, [cfgTick, target]);

  const pushHistory = (item: Omit<HistoryItem, "id" | "time">) => {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    setHistory((prev) => [{ ...item, id: `${Date.now()}-${Math.random()}`, time }, ...prev].slice(0, 15));
  };

  // 切换模式（面板目标变化）时清理旧预览，避免把白板图形预览误应用到脑图 / 笔记
  useEffect(() => {
    setPreview(null);
    setError("");
    setNeedSettings(false);
  }, [target]);

  const buildRequestPayload = (applyFlag: boolean) => {
    const llm = getLlmRequestConfig();
    const clientId = getAiClientId();
    if (target === "shapes") {
      return {
        kind: channel === "mermaid" ? "mermaid" : "shapes",
        channel,
        prompt,
        apply: applyFlag,
        mode: placeMode,
        clientId,
        pageId: st.doc.activePageId,
        backgroundColor: getEffectiveCanvasBackgroundForPage(st.doc.pages.find((p) => p.id === st.doc.activePageId)),
        llm,
      };
    }
    if (target === "mindmap") {
      return {
        kind: "mindmap",
        prompt,
        structure,
        merge: mmMerge,
        mode: "current",
        clientId,
        pageId: st.doc.activePageId,
        apply: applyFlag,
        llm,
      };
    }
    const cur = extractCurrentNoteMarkdown(WB.getWhiteboardState());
    return {
      kind: "note",
      prompt,
      action: noteAction,
      currentMarkdown: noteAction !== "create" ? cur.markdown : undefined,
      noteId: noteAction !== "create" ? cur.noteId || undefined : undefined,
      title: noteTitle.trim() || undefined,
      folderTitle: noteFolder.trim() || undefined,
      emoji: noteEmoji.trim() || undefined,
      apply: applyFlag,
      clientId,
      pageId: st.doc.activePageId,
      llm,
    };
  };

  const handleImageGenerate = () => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      setError("请先输入画面描述");
      return;
    }
    if (WB.getWhiteboardState().mode !== "ai-canvas") {
      WB.setMode("ai-canvas");
    }
    const size = imageSize;
    window.setTimeout(() => {
      Focus.requestAiCanvasAction("new-node", { prompt: trimmed, size, autoGenerate: true });
    }, 80);
    pushHistory({ role: "user", text: trimmed });
    pushHistory({ role: "assistant", text: `已在 AI 画板新建生图节点并开始生成（${size}）` });
    setPrompt("");
  };

  const handleGenerate = async () => {
    setError("");
    setNeedSettings(false);
    if (target === "image") {
      handleImageGenerate();
      return;
    }
    const trimmed = prompt.trim();
    const allowEmptyPrompt = target === "note" && noteAction !== "create";
    if (!trimmed && !allowEmptyPrompt) {
      setError("请先输入要生成的内容描述");
      return;
    }
    setBusy(true);
    const userLabel =
      trimmed ||
      (target === "note"
        ? `笔记操作：${{ rewrite: "改写当前笔记", polish: "润色当前笔记", summarize: "总结当前笔记", expand: "扩写当前笔记", todo: "整理为待办清单" }[noteAction] || "处理笔记"}`
        : "");
    try {
      let res: Response;
      try {
        res = await fetch("/api/ai/v1/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildRequestPayload(!autoApply ? false : true)),
        });
      } catch {
        throw new Error("无法连接本地 AI 桥接服务，请确认本地预览 / 服务端仍在运行后重试");
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      pushHistory({ role: "user", text: userLabel });
      if (autoApply) {
        setPreview(null);
        const appliedCount = data.applied?.added ?? data.count ?? "";
        const okText =
          data.kind === "shapes"
            ? `已在画布上生成图形（${appliedCount} 个元素，来源：${data.sourceType === "mermaid" ? "Mermaid" : data.sourceType === "illustration" ? "线稿插画" : "骨架"}）`
            : data.kind === "mindmap"
            ? `已生成思维脑图（${STRUCTURE_LABEL[data.structure] || data.structure}）`
            : `已写入笔记「${data.title || ""}」`;
        pushHistory({ role: "assistant", text: okText, undoable: data.kind === "shapes" && target === "shapes" });
      } else {
        setPreview(data);
      }
    } catch (err: any) {
      const msg = err?.message || String(err);
      setError(msg);
      if (/API Key|未授权|401|鉴权/i.test(msg)) {
        setNeedSettings(true);
      }
      pushHistory({ role: "error", text: `生成失败：${msg}` });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyPreview = async () => {
    if (!preview || busy) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      let result: any = null;
      if (preview.kind === "shapes") {
        const apiMod = await import("./tools");
        result = await apiMod.executeBrowserTool("wb_draw_shapes", {
          convertedElements: preview.elements,
          files: preview.files || {},
          mode: placeMode,
          pageId: WB.getWhiteboardState().doc.activePageId,
          backgroundColor: undefined,
        });
        pushHistory({
          role: "assistant",
          text: `已应用「${preview.summary || "图形"}」到当前画布（新增 ${preview.count} 个元素）`,
          undoable: true,
        });
      } else if (preview.kind === "mindmap") {
        const apiMod = await import("./tools");
        result = await apiMod.executeBrowserTool("wb_set_mindmap", {
          outline: preview.outline,
          structure,
          merge: mmMerge,
          mode: "current",
          pageId: WB.getWhiteboardState().doc.activePageId,
        });
        pushHistory({
          role: "assistant",
          text: `已将脑图写入当前文档的脑图视图（${STRUCTURE_LABEL[structure]}，共 ${result?.nodeCount ?? ""} 个节点）`,
        });
      } else {
        const apiMod = await import("./tools");
        const cur = extractCurrentNoteMarkdown(WB.getWhiteboardState());
        result = await apiMod.executeBrowserTool("wb_write_note", {
          markdown: preview.markdown,
          title: preview.title || noteTitle.trim() || undefined,
          folderTitle: preview.folderTitle || noteFolder.trim() || undefined,
          emoji: preview.emoji || noteEmoji.trim() || undefined,
          action: noteAction === "create" ? "create" : "rewrite",
          noteId: noteAction === "create" ? undefined : cur.noteId || undefined,
        });
        pushHistory({
          role: "assistant",
          text: `笔记「${result?.title || preview.title}」已写入笔记本`,
        });
      }
      void result;
      setPreview(null);
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const mmPreviewStats = useMemo(() => {
    if (!preview || preview.kind !== "mindmap") {
      return null;
    }
    try {
      const mm = outlineToMindMapData(preview.outline || "", structure);
      return countMindMapNodes(mm);
    } catch {
      return null;
    }
  }, [preview, structure]);

  const promptLabel =
    target === "note" && noteAction !== "create" ? "补充要求（可直接留空）" : meta.promptLabel;
  const primaryLabel =
    busy ? "生成中…" : target === "image" ? "生成到 AI 画板" : autoApply ? "直接生成并应用" : "生成预览";

  return (
    <aside className="wb-ai-panel" id="wb-ai-panel" data-testid="wb-ai-panel" aria-label={`AI 生成 · ${meta.label}`}>
      <div className="wb-ai-panel__header">
        <div className="wb-ai-panel__title-wrap">
          <span className="wb-ai-panel__badge">AI</span>
          <strong className="wb-ai-panel__title">AI 生成</strong>
          <span className="wb-ai-panel__mode" data-testid="wb-ai-panel-mode" data-mode={target}>
            {meta.label}
          </span>
        </div>
        <div className="wb-ai-panel__header-actions">
          <button
            type="button"
            className="wb-ai-icon-btn"
            title="AI 设置"
            data-testid="wb-ai-open-settings"
            onClick={() => openAiModal("settings")}
          >
            ⚙
          </button>
          <button
            type="button"
            className="wb-ai-icon-btn"
            title="关闭面板"
            data-testid="wb-ai-panel-close"
            onClick={closeAiPanel}
          >
            ×
          </button>
        </div>
      </div>

      <button
        type="button"
        className="wb-ai-model-bar"
        data-testid="wb-ai-model-bar"
        title="点击打开 AI 设置（切换模型 / 配置 API Key）"
        onClick={() => openAiModal("settings")}
      >
        <span className="wb-ai-model-bar__dot" />
        <span className="wb-ai-model-bar__text">{modelSummary}</span>
        <span className="wb-ai-model-bar__more">设置 ›</span>
      </button>

      <div className="wb-ai-panel__body">
        {target === "shapes" && (
          <div className="wb-ai-options" data-testid="wb-ai-options-shapes">
            <label className="wb-ai-field">
              <span className="wb-ai-field__label">绘制通道</span>
              <select
                className="wb-ai-select"
                data-testid="wb-ai-channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as any)}
              >
                <option value="auto">自动选择（流程图→Mermaid；物体线稿→线稿插画；卡片→骨架）</option>
                <option value="mermaid">Mermaid（专业排版流程/时序图）</option>
                <option value="illustration">线稿插画（结构线稿 / 手绘草图，适合画具体物体）</option>
                <option value="skeleton">骨架 JSON（自由卡片/精确布局）</option>
              </select>
            </label>
            <label className="wb-ai-field">
              <span className="wb-ai-field__label">生成位置</span>
              <select
                className="wb-ai-select"
                data-testid="wb-ai-place-mode"
                value={placeMode}
                onChange={(e) => setPlaceMode(e.target.value as any)}
              >
                <option value="append">当前画布空白区追加（不覆盖已有）</option>
                <option value="replace">替换当前画布全部图形</option>
              </select>
            </label>
            {placeMode === "replace" && (
              <div className="wb-ai-warn-hint">提示：替换操作完成后可按 Ctrl+Z 一步撤回。</div>
            )}
          </div>
        )}

        {target === "mindmap" && (
          <div className="wb-ai-options" data-testid="wb-ai-options-mindmap">
            <label className="wb-ai-field">
              <span className="wb-ai-field__label">脑图结构</span>
              <select
                className="wb-ai-select"
                data-testid="wb-ai-structure"
                value={structure}
                onChange={(e) => setStructure(e.target.value as any)}
              >
                <option value="mindmap">思维导图（中心向两侧发散）</option>
                <option value="logic">逻辑图（从左到右展开）</option>
                <option value="org">组织图（自上而下层级）</option>
              </select>
            </label>
            <label className="wb-ai-check">
              <input
                type="checkbox"
                checked={mmMerge}
                data-testid="wb-ai-mm-merge"
                onChange={(e) => setMmMerge(e.target.checked)}
              />
              <span>合并到已有脑图（不勾选则替换脑图视图）</span>
            </label>
          </div>
        )}

        {target === "note" && (
          <div className="wb-ai-options" data-testid="wb-ai-options-note">
            <label className="wb-ai-field">
              <span className="wb-ai-field__label">笔记动作</span>
              <select
                className="wb-ai-select"
                data-testid="wb-ai-note-action"
                value={noteAction}
                onChange={(e) => setNoteAction(e.target.value)}
              >
                <option value="create">新建一篇笔记</option>
                <option value="rewrite">改写当前打开的笔记</option>
                <option value="polish">润色当前笔记</option>
                <option value="summarize">总结当前笔记</option>
                <option value="expand">扩写当前笔记</option>
                <option value="todo">转为待办清单</option>
              </select>
            </label>
            <div className="wb-ai-grid-2">
              <input
                className="wb-ai-input"
                data-testid="wb-ai-note-title"
                value={noteTitle}
                placeholder="标题（留空自动提取）"
                onChange={(e) => setNoteTitle(e.target.value)}
              />
              <input
                className="wb-ai-input"
                data-testid="wb-ai-note-folder"
                value={noteFolder}
                placeholder="分组（如：会议记录）"
                onChange={(e) => setNoteFolder(e.target.value)}
              />
            </div>
          </div>
        )}

        {target === "image" && (
          <div className="wb-ai-options" data-testid="wb-ai-options-image">
            <label className="wb-ai-field">
              <span className="wb-ai-field__label">输出尺寸</span>
              <select
                className="wb-ai-select"
                data-testid="wb-ai-image-size"
                value={imageSize}
                onChange={(e) => setImageSize(e.target.value)}
              >
                {IMAGE_SIZE_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}（{p.hint}）
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <label className="wb-ai-field wb-ai-field--prompt">
          <span className="wb-ai-field__label wb-ai-field__label--row">
            <span>{promptLabel}</span>
            <span className="wb-ai-kbd">Ctrl+Enter</span>
          </span>
          <textarea
            className="wb-ai-textarea"
            data-testid="wb-ai-prompt-input"
            rows={5}
            value={prompt}
            placeholder={
              target === "note" && noteAction !== "create"
                ? "可选：补充改写 / 润色要求（留空则直接按当前笔记内容处理）"
                : meta.placeholder
            }
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void handleGenerate();
              }
            }}
          />
        </label>

        <div className="wb-ai-actions-row">
          <button
            type="button"
            className="wb-ai-btn wb-ai-btn--primary"
            data-testid="wb-ai-generate-btn"
            disabled={busy}
            onClick={() => void handleGenerate()}
          >
            {primaryLabel}
          </button>
          {target === "shapes" && (
            <button
              type="button"
              className="wb-ai-btn wb-ai-btn--ghost"
              data-testid="wb-ai-undo-btn"
              title="撤回上一次画布图形修改（等同 Ctrl+Z）"
              onClick={() => getNativeMenus()?.undo()}
            >
              撤销
            </button>
          )}
          {target === "image" && (
            <button
              type="button"
              className="wb-ai-btn wb-ai-btn--ghost"
              data-testid="wb-ai-prompt-lib-btn"
              title="打开 AI 画板的提示词库"
              onClick={() => {
                closeAiPanel();
                Focus.requestAiCanvasAction("prompt-library");
              }}
            >
              提示词库
            </button>
          )}
          {target === "note" && (
            <button
              type="button"
              className="wb-ai-btn wb-ai-btn--ghost"
              data-testid="wb-ai-open-notebook-ai"
              title="打开笔记右侧的 AI 写作面板（9 种任务：文生笔记 / 大纲 / 续写 / 润色 / 扩写 / 总结 / 待办 / 翻译 / 自由提问）"
              onClick={() => {
                closeAiPanel();
                Focus.requestNotebookAction("ai-open");
              }}
            >
              AI 写作
            </button>
          )}
        </div>

        {target !== "image" && (
          <label className="wb-ai-check wb-ai-auto-check">
            <input
              type="checkbox"
              checked={autoApply}
              data-testid="wb-ai-auto-apply"
              onChange={(e) => setAutoApply(e.target.checked)}
            />
            <span>{meta.autoApplyLabel}</span>
          </label>
        )}

        {error && (
          <div className="wb-ai-error" role="alert" data-testid="wb-ai-error">
            <div className="wb-ai-error__text">{error}</div>
            {needSettings && (
              <button
                type="button"
                className="wb-ai-btn wb-ai-btn--small"
                data-testid="wb-ai-error-settings"
                onClick={() => openAiModal("settings")}
              >
                打开 AI 设置
              </button>
            )}
          </div>
        )}

        {preview && (
          <div className="wb-ai-preview" data-testid="wb-ai-preview">
            <div className="wb-ai-preview__head">
              <strong>
                {preview.kind === "shapes"
                  ? preview.sourceType === "mermaid"
                    ? "Mermaid 图形预览"
                    : preview.sourceType === "illustration"
                    ? "线稿插画预览"
                    : "骨架图形预览"
                  : preview.kind === "mindmap"
                  ? `脑图预览（${STRUCTURE_LABEL[structure]}）`
                  : "笔记预览"}
              </strong>
              <span className="wb-ai-preview__meta">
                {preview.kind === "shapes"
                  ? `${preview.count} 个元素`
                  : preview.kind === "mindmap"
                  ? `${mmPreviewStats ?? "?"} 个节点`
                  : `${preview.chars || 0} 字`}
              </span>
            </div>

            {preview.kind === "shapes" && (
              <>
                <div className="wb-ai-preview__summary">{preview.summary || "AI 生成图形"}</div>
                <MiniPreview
                  elements={preview.elements || []}
                  backgroundColor={getEffectiveCanvasBackgroundForPage(st.doc.pages.find((p) => p.id === st.doc.activePageId))}
                />
                {preview.mermaid && (
                  <details className="wb-ai-details">
                    <summary>Mermaid 源码</summary>
                    <pre className="wb-ai-code">{preview.mermaid}</pre>
                  </details>
                )}
              </>
            )}

            {preview.kind === "mindmap" && (
              <pre className="wb-ai-code wb-ai-code--outline" data-testid="wb-ai-preview-outline">
                {preview.outline}
              </pre>
            )}

            {preview.kind === "note" && (
              <>
                <div className="wb-ai-preview__summary">标题：{preview.title}</div>
                <pre className="wb-ai-code" data-testid="wb-ai-preview-markdown">
                  {preview.markdown}
                </pre>
              </>
            )}

            <div className="wb-ai-preview__actions">
              <button
                type="button"
                className="wb-ai-btn wb-ai-btn--primary"
                data-testid="wb-ai-apply-btn"
                disabled={busy}
                onClick={() => void handleApplyPreview()}
              >
                {busy ? "处理中…" : preview.kind === "shapes" ? "应用到画布" : preview.kind === "mindmap" ? "应用到脑图" : "写入笔记本"}
              </button>
              <button
                type="button"
                className="wb-ai-btn wb-ai-btn--ghost"
                data-testid="wb-ai-retry-btn"
                disabled={busy}
                onClick={() => void handleGenerate()}
              >
                重新生成
              </button>
              <button
                type="button"
                className="wb-ai-btn wb-ai-btn--ghost"
                data-testid="wb-ai-discard-btn"
                onClick={() => setPreview(null)}
              >
                放弃
              </button>
            </div>
          </div>
        )}

        {history.length > 0 && (
          <div className="wb-ai-history" data-testid="wb-ai-history">
            <div className="wb-ai-history__title">最近操作</div>
            {history.map((item) => (
              <div
                key={item.id}
                className={`wb-ai-history__item wb-ai-history__item--${item.role}`}
              >
                <div className="wb-ai-history__meta">
                  <span>{item.role === "user" ? "你" : item.role === "error" ? "出错" : "AI 助手"}</span>
                  <span>{item.time}</span>
                </div>
                <div className="wb-ai-history__text">{item.text}</div>
                {item.undoable && (
                  <button
                    type="button"
                    className="wb-ai-link-btn"
                    onClick={() => getNativeMenus()?.undo()}
                  >
                    点击撤回这次修改
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
