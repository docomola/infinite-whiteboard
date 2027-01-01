/**
 * 服务端自然语言生成流水线（供 AI 面板预览、REST /generate、MCP prompt 工具、wb CLI 共用）。
 *
 * 流程：拼提示词 → 调 LLM（或本机 AI CLI）→ 提取 JSON / Mermaid / 大纲 / Markdown
 *      → 骨架/Mermaid 优先下发给在线浏览器用官方转换器渲染成正式 Excalidraw 元素（不碰画布）
 *      → Mermaid 解析失败自动回喂错误给模型修复（最多 3 次），auto 通道失败自动降级骨架通道
 *      → apply=false 返回预览包；apply=true 自动写入实时画布或离线文件。
 */

import {
  extractJson,
  extractMermaid,
  normalizeSkeletonList,
  recoverTruncatedSkeletonJson,
  stripOuterCodeFence,
  extractNoteTitle,
} from "./transforms.mjs";
import { buildElementsFromSkeletonOffline, parseSimpleFlowchartOffline } from "./skeleton-node.mjs";
import {
  MERMAID_SYSTEM_PROMPT,
  SKELETON_SYSTEM_PROMPT,
  ILLUSTRATION_SYSTEM_PROMPT,
  buildMindmapSystemPrompt,
  buildNoteSystemPrompt,
  classifyKind,
} from "./prompts.mjs";
import { chatWithProvider, resolveApiKey } from "./llm-server.mjs";

export function mergeLlmConfig(requestLlm, fallbackLlm, env, serverKeyResolver) {
  const base = { ...(fallbackLlm || {}), ...(requestLlm || {}) };
  const provider = base.provider || env.WB_AI_PROVIDER || "openai";
  const model = base.model || env.WB_AI_MODEL || "";
  const baseUrl = base.baseUrl || env.WB_AI_BASE_URL || "";
  // 注意：apiKey 绝不来自心跳广播的 fallbackLlm（前端心跳不带 Key），只来自本次请求或环境变量
  const explicitKey = requestLlm?.apiKey || base.apiKey || env.WB_AI_API_KEY || "";
  return {
    provider,
    preset: base.preset || "",
    baseUrl,
    model,
    apiKey: explicitKey,
    cliTool: base.cliTool || "claude",
    cliCommand: base.cliCommand,
    timeoutMs: base.timeoutMs || 180000,
  };
}

export function createGenerator({ chatFn, invokeTool, hasLiveClient, getFallbackLlm, env = process.env, cloudDir = "" }) {
  const chat = async (messages, cfg, extra = {}) => {
    const resolved = mergeLlmConfig(cfg, getFallbackLlm?.(), env);
    if (typeof chatFn === "function") {
      return chatFn({ ...resolved, ...extra, messages });
    }
    const apiKey = resolved.apiKey || resolveApiKey(cloudDir, "");
    return chatWithProvider({
      ...resolved,
      ...extra,
      apiKey,
      messages,
    });
  };

  const isTransportError = (err) =>
    err?.code === "COMMAND_TIMEOUT" ||
    /未连接实时通道|没有在线浏览器可执行元素转换|画布执行命令 .* 超时/i.test(String(err?.message || err));

  const convertMermaid = async (code, clientId) => {
    if (hasLiveClient()) {
      try {
        return await invokeTool(
          "__wb_convert",
          { kind: "mermaid", code },
          { internal: true, timeoutMs: 90000, ...(clientId ? { clientId } : {}) },
        );
      } catch (err) {
        // 浏览器掉线/超时属于传输故障而非 Mermaid 语法错误：回退离线 flowchart 解析
        if (!isTransportError(err)) {
          throw err;
        }
      }
    }
    return parseSimpleFlowchartOffline(code);
  };

  const convertSkeleton = async (skeletons, clientId) => {
    if (hasLiveClient()) {
      try {
        return await invokeTool(
          "__wb_convert",
          { kind: "skeleton", skeletons },
          { internal: true, timeoutMs: 90000, ...(clientId ? { clientId } : {}) },
        );
      } catch {
        // 骨架转换器离线实现完全等价，浏览器临时不可用直接离线构造
      }
    }
    return buildElementsFromSkeletonOffline(skeletons);
  };

  const generateMermaidPreview = async (prompt, llm, contextNote, clientId) => {
    const baseUser = `当前画布背景色：${contextNote?.backgroundColor || "#ffffff"}。\n用户需求：${prompt}`;
    let lastErr = "";
    let lastCode = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const userContent =
        attempt === 0
          ? baseUser
          : `你上次生成的 Mermaid 代码是：\n\`\`\`mermaid\n${lastCode}\n\`\`\`\n转换为图形时发生错误：${lastErr}\n请修正所有语法问题，重新输出完整且合法的 \`\`\`mermaid 代码块（只输出代码块）。`;
      const res = await chat(
        [
          { role: "system", content: MERMAID_SYSTEM_PROMPT },
          { role: "user", content: userContent },
        ],
        llm,
        { responseFormat: "text", temperature: 0.3 },
      );
      const code = extractMermaid(res.text);
      lastCode = code;
      try {
        const conv = await convertMermaid(code, clientId);
        if (!conv?.elements?.length) {
          throw new Error("Mermaid 转换结果为空（没有生成任何图形）");
        }
        return {
          kind: "shapes",
          sourceType: "mermaid",
          summary: "Mermaid 图表",
          mermaid: code,
          elements: conv.elements,
          files: conv.files || {},
          count: conv.elements.length,
        };
      } catch (err) {
        lastErr = err?.message || String(err);
      }
    }
    const err = new Error(`Mermaid 转换失败（已自动重试 3 次）：${lastErr}`);
    err.mermaidLastError = lastErr;
    throw err;
  };

  const generateSkeletonPreview = async (prompt, llm, contextNote, extraHint = "", clientId) => {
    const bg = contextNote?.backgroundColor || "#ffffff";
    const existingNote = contextNote?.existingSummary
      ? `\n当前画布已有图形概要（不要与其坐标重叠，若你选择追加位置可自行偏移到更下方）：${contextNote.existingSummary}`
      : "";
    const baseUser = `当前画布背景色：${bg}。\n用户需求：${prompt}${existingNote}${extraHint ? `\n补充要求：${extraHint}` : ""}`;
    let lastErr = "";
    let lastText = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const userContent =
        attempt === 0
          ? baseUser
          : `你上次的输出：\n${lastText.slice(0, 6000)}\n\n存在以下问题：${lastErr}\n请严格按照骨架 JSON 规范修正后重新输出完整 JSON 对象。`;
      const res = await chat(
        [
          { role: "system", content: SKELETON_SYSTEM_PROMPT },
          { role: "user", content: userContent },
        ],
        llm,
        { responseFormat: "json_object", temperature: 0.4 },
      );
      lastText = res.text;
      try {
        const parsed = extractJson(res.text);
        const skeletons = normalizeSkeletonList(parsed);
        const conv = await convertSkeleton(skeletons, clientId);
        if (!conv?.elements?.length) {
          throw new Error("骨架转换结果为空");
        }
        return {
          kind: "shapes",
          sourceType: "skeleton",
          summary: typeof parsed?.summary === "string" ? parsed.summary : "AI 生成图形",
          elements: conv.elements,
          files: conv.files || {},
          count: conv.elements.length,
        };
      } catch (err) {
        lastErr = err?.message || String(err);
      }
    }
    throw new Error(`骨架图形生成失败（已自动重试 3 次）：${lastErr}`);
  };

  const ILLUSTRATION_MAX_ATTEMPTS = 3;

  /**
   * 线稿插画通道：把对象画成「结构线稿 / 手绘草图」（大量自由折线 + 无填充图形 + 少量文字），
   * 而不是流程图卡片。为保证线稿风格，这里统一去掉菱形与箭头（箭头降级为普通折线）、强制透明填充。
   *
   * 稳定性处理（DeepSeek 等模型偶尔会在长 JSON 上陷入重复笔画循环，直到 max_tokens 截断）：
   *  - 每次调用都带重复惩罚（frequency/presence penalty）并压低重试温度；
   *  - 网络/空内容错误也纳入重试（鉴权类错误直接抛出）；
   *  - finish_reason=length 或 JSON 失败时，尝试恢复尾部截断的完整图元；重复图元过多则判为坏结果丢弃重试；
   *  - 重试时不再回灌上次的超长坏输出（避免二次诱导重复），只给出简洁明确的修正指令。
   */
  const generateIllustrationPreview = async (prompt, llm, contextNote, clientId) => {
    const bg = contextNote?.backgroundColor || "#ffffff";
    const baseUser = `当前画布背景色：${bg}（请据此选择墨线颜色：深色背景用 "#e8e8ee"，浅色背景用 "#1e1e1e"）。\n用户需求：${prompt}`;
    let lastErr = "";
    let lastTruncated = false;
    for (let attempt = 0; attempt < ILLUSTRATION_MAX_ATTEMPTS; attempt++) {
      const retryUser =
        `你上一次生成的线稿 JSON 存在问题：${lastErr}。\n` +
        (lastTruncated ? "上次输出过长（超过输出上限被截断），通常是反复画了相同坐标的笔画导致的。\n" : "") +
        "请重新绘制一版更简洁的线稿：图元总数控制在 20~40 个以内；每一条线 / 每个图形只画一次，" +
        "严禁重复输出相同坐标或相同形状的图元；只输出一个紧凑的 JSON 对象 {\"summary\":\"…\",\"elements\":[…]}，" +
        "不要代码围栏与解释，并确保 elements 数组与最外层 JSON 正常闭合。";

      let res;
      try {
        res = await chat(
          [
            { role: "system", content: ILLUSTRATION_SYSTEM_PROMPT },
            { role: "user", content: attempt === 0 ? baseUser : retryUser },
          ],
          llm,
          {
            responseFormat: "json_object",
            temperature: attempt === 0 ? 0.35 : 0.2,
            maxTokens: 8192,
            frequencyPenalty: 0.4,
            presencePenalty: 0.2,
          },
        );
      } catch (err) {
        const msg = err?.message || String(err);
        // 鉴权 / 配置类错误重试无意义，直接抛出
        if (/API Key|未配置|未授权|401|403|鉴权/i.test(msg)) {
          throw err;
        }
        lastErr = msg;
        lastTruncated = /空内容|未返回文本内容/.test(msg);
        continue;
      }

      const rawText = String(res?.text || "");
      let parsed = null;
      let truncated = res?.finishReason === "length";
      try {
        parsed = extractJson(rawText);
      } catch (err) {
        // 输出被截断或尾部残缺：先尝试恢复已写完整的图元
        const recovered = recoverTruncatedSkeletonJson(rawText);
        if (recovered?.elements?.length) {
          parsed = recovered;
          truncated = true;
        } else {
          lastErr = truncated
            ? "模型输出超过长度上限被截断（finish_reason=length），返回的 JSON 不完整"
            : err?.message || String(err);
          lastTruncated = truncated;
          continue;
        }
      }

      try {
        const skeletons = normalizeSkeletonList(parsed, { roughness: 1 });
        // 去重：模型陷入重复循环时会反复输出坐标与形状完全相同的图元
        const seen = new Set();
        const unique = [];
        for (const sk of skeletons) {
          const key =
            sk.type === "line"
              ? `line|${sk.x}|${sk.y}|${JSON.stringify(sk.points || [])}`
              : sk.type === "text"
              ? `text|${sk.x}|${sk.y}|${sk.text || ""}`
              : `${sk.type}|${sk.x}|${sk.y}|${sk.width}|${sk.height}`;
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          unique.push(sk);
        }
        if (unique.length >= 12 && unique.length < skeletons.length * 0.6) {
          throw new Error(
            `模型输出出现大量重复图元（${skeletons.length - unique.length} 个重复），疑似陷入重复循环`,
          );
        }
        // 线稿风格兜底：不要判断菱形与带箭头连线，图形一律透明填充（只描边）
        const lineArt = [];
        for (const sk of unique.slice(0, 150)) {
          if (sk.type === "diamond") {
            continue;
          }
          if (sk.type === "arrow") {
            lineArt.push({ ...sk, type: "line", endArrowhead: undefined, startArrowhead: undefined });
            continue;
          }
          if (sk.type === "rectangle" || sk.type === "ellipse") {
            lineArt.push({ ...sk, backgroundColor: "transparent" });
            continue;
          }
          lineArt.push(sk);
        }
        if (!lineArt.some((sk) => sk.type === "line" || sk.type === "rectangle" || sk.type === "ellipse")) {
          throw new Error("线稿内容为空（缺少图形元素）");
        }
        const conv = await convertSkeleton(lineArt, clientId);
        if (!conv?.elements?.length) {
          throw new Error("线稿转换结果为空");
        }
        return {
          kind: "shapes",
          sourceType: "illustration",
          summary: typeof parsed?.summary === "string" && parsed.summary.trim() ? parsed.summary : "AI 线稿插画",
          elements: conv.elements,
          files: conv.files || {},
          count: conv.elements.length,
        };
      } catch (err) {
        lastErr = err?.message || String(err);
        lastTruncated = truncated;
      }
    }
    throw new Error(`线稿插画生成失败（已自动重试 ${ILLUSTRATION_MAX_ATTEMPTS - 1} 次）：${lastErr}`);
  };

  /** 生成预览包（不写入画布） */
  const generatePreview = async (opts = {}) => {
    const prompt = String(opts.prompt || "").trim();
    if (!prompt && !opts.mermaidCode) {
      throw new Error("prompt 不能为空");
    }
    const targetClientId = opts.clientId || opts.toolContext?.clientId;
    const llm = opts.llm || {};
    const kind = classifyKind(prompt, opts.kind || "auto");
    const contextNote = {
      backgroundColor: opts.backgroundColor || (await getLiveContextBackground(targetClientId)) || "#ffffff",
      existingSummary: opts.existingSummary || "",
    };

    if (kind === "note") {
      const action = opts.action || "create";
      let userContent = prompt;
      if (opts.currentMarkdown && action !== "create") {
        userContent = `${prompt || "请按要求处理下面的笔记"}\n\n【待处理笔记原文】\n${String(opts.currentMarkdown).slice(0, 60000)}`;
      } else if (opts.currentMarkdown && opts.rewriteWithContext) {
        userContent = `${prompt}\n\n参考已有笔记内容：\n${String(opts.currentMarkdown).slice(0, 40000)}`;
      }
      const res = await chat(
        [
          { role: "system", content: buildNoteSystemPrompt(action) },
          { role: "user", content: userContent },
        ],
        llm,
        { responseFormat: "text", temperature: 0.5 },
      );
      const markdown = stripOuterCodeFence(res.text, "markdown");
      return {
        kind: "note",
        title: opts.title?.trim() || extractNoteTitle(markdown),
        markdown,
        emoji: opts.emoji,
        folderTitle: opts.folderTitle,
        chars: markdown.length,
      };
    }

    if (kind === "mindmap") {
      const structure = opts.structure || "mindmap";
      const res = await chat(
        [
          { role: "system", content: buildMindmapSystemPrompt(structure) },
          { role: "user", content: prompt },
        ],
        llm,
        { responseFormat: "text", temperature: 0.4 },
      );
      const outline = stripOuterCodeFence(res.text).replace(/^```(?:markdown|md)?\s*/i, "").replace(/```$/, "").trim();
      return { kind: "mindmap", outline, structure, chars: outline.length };
    }

    const effectiveChannel = opts.channel || (kind === "mermaid" ? "mermaid" : kind === "illustration" ? "illustration" : "auto");
    const autoWantsMermaid =
      kind === "mermaid" ||
      /(流程图|时序图|序列图|架构图|状态图|er\s*图|类图|泳道图|拓扑图|uml|mermaid|flowchart|sequenceDiagram|stateDiagram)/i.test(
        prompt,
      );
    // auto 通道：画具体物体（线稿 / 插画 / 手绘 / 草图，或「画一台…」「画一只…」等）走线稿插画通道，避免被画成流程卡片
    const autoWantsIllustration =
      !autoWantsMermaid &&
      (/(线稿|线描|白描|简笔画|手绘|素描|插画|草图)/i.test(prompt) ||
        (/^\s*(?:请|帮我|给我|麻烦)?\s*(?:画|绘制|描绘|速写)/.test(prompt) &&
          !/(流程|架构|时序|状态|关系|类图|UML|ER图|泳道|拓扑|思维导图|脑图|待办|清单)/i.test(prompt)));
    if (effectiveChannel === "illustration") {
      return await generateIllustrationPreview(prompt, llm, contextNote, targetClientId);
    }
    let mermaidFailedReason = "";
    if (opts.mermaidCode || effectiveChannel === "mermaid" || (effectiveChannel === "auto" && autoWantsMermaid)) {
      try {
        return await generateMermaidPreview(opts.mermaidCode ? opts.mermaidCode : prompt, llm, contextNote, targetClientId);
      } catch (err) {
        if (opts.mermaidCode || effectiveChannel === "mermaid" || (opts.kind === "mermaid" && effectiveChannel !== "auto")) {
          throw err;
        }
        mermaidFailedReason = err?.message || String(err);
        // auto 通道：Mermaid 多次失败自动降级骨架 JSON 通道
      }
    }

    if (effectiveChannel === "auto" && autoWantsIllustration) {
      return await generateIllustrationPreview(prompt, llm, contextNote, targetClientId);
    }

    // channel=skeleton 或 auto 回退
    const hint = mermaidFailedReason
      ? `用户想要流程/关系图（此前 Mermaid 通道失败原因：${mermaidFailedReason.slice(0, 300)}），请务必用清晰的矩形节点与绑定箭头画出完整流程关系`
      : kind === "mermaid"
      ? "用户想要流程/关系图，请用清晰的矩形节点与绑定箭头画出流程关系"
      : "";
    const preview = await generateSkeletonPreview(prompt, llm, contextNote, hint, targetClientId);
    return preview;
  };

  const getLiveContextBackground = async (clientId) => {
    if (!hasLiveClient()) {
      return null;
    }
    try {
      const r = await invokeTool("wb_status", {}, { internal: true, timeoutMs: 8000, ...(clientId ? { clientId } : {}) });
      return r?.viewBackgroundColor || r?.backgroundColor || null;
    } catch {
      return null;
    }
  };

  /** 生成并按 opts.apply !== false 落盘（实时画布或离线文件） */
  const generate = async (opts = {}) => {
    const apply = opts.apply !== false;
    const kind = classifyKind(opts.prompt || "", opts.kind || "auto");
    const preview = await generatePreview(opts);
    if (!apply) {
      return preview;
    }

    const pageMode = opts.mode || (kind === "note" || kind === "mindmap" ? "current" : "append");
    const toolCtx = opts.toolContext || {};
    const effectiveClientId = opts.clientId || toolCtx.clientId;
    const commonPage = {
      pageId: opts.pageId,
      pageName: opts.pageName,
      ...(effectiveClientId ? { clientId: effectiveClientId } : {}),
    };

    if (preview.kind === "shapes") {
      const res = await invokeTool(
        "wb_draw_shapes",
        {
          ...commonPage,
          convertedElements: preview.elements,
          files: preview.files,
          mode: pageMode === "new" ? "newPage" : pageMode === "current" ? "append" : pageMode,
          backgroundColor: opts.backgroundColor,
          ...(opts.fileName ? { fileName: opts.fileName } : {}),
          ...(opts.docName ? { docName: opts.docName } : {}),
        },
        toolCtx,
      );
      if (res && res.ok === false) {
        throw new Error(res.error || "图形写入目标画布失败");
      }
      return { ok: true, kind: "shapes", sourceType: preview.sourceType, summary: preview.summary, count: preview.count, applied: res, preview: opts.includePreview ? preview : undefined };
    }

    if (preview.kind === "mindmap") {
      const res = await invokeTool(
        "wb_set_mindmap",
        {
          ...commonPage,
          outline: preview.outline,
          structure: preview.structure,
          merge: !!opts.merge,
          ...(opts.parentText ? { parentText: opts.parentText } : {}),
          mode: opts.mode === "new" || opts.mode === "newPage" || pageMode === "new" ? "new" : "current",
          ...(opts.fileName ? { fileName: opts.fileName } : {}),
          ...(opts.docName ? { docName: opts.docName } : {}),
        },
        toolCtx,
      );
      if (res && res.ok === false) {
        throw new Error(res.error || "脑图写入目标画布失败");
      }
      return { ok: true, kind: "mindmap", structure: preview.structure, applied: res };
    }

    // note
    const res = await invokeTool(
      "wb_write_note",
      {
        ...commonPage,
        markdown: preview.markdown,
        title: preview.title || opts.title,
        folderTitle: preview.folderTitle || opts.folderTitle,
        emoji: preview.emoji || opts.emoji,
        noteId: opts.noteId,
        action: opts.action || "create",
        ...(opts.fileName ? { fileName: opts.fileName } : {}),
        ...(opts.docName ? { docName: opts.docName } : {}),
      },
      toolCtx,
    );
    if (res && res.ok === false) {
      throw new Error(res.error || "笔记写入目标画布失败");
    }
    return { ok: true, kind: "note", title: preview.title, applied: res };
  };

  return { generate, generatePreview, chat };
}
