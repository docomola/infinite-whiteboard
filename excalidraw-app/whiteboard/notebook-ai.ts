/**
 * 无限白板：笔记本 AI 写作（文生笔记 / 续写 / 润色 / 扩写 / 总结 / 大纲 / 待办 / 翻译）。
 *
 * 纯函数与提示词模板，不依赖 React：
 *  - 任务定义 NOTEBOOK_AI_TASKS
 *  - buildNotebookAiMessages：把任务、指令、当前笔记 / 选中文本组装成对话消息
 *  - cleanAiMarkdown：清理模型输出（去掉包裹整篇的代码围栏、客套开场白）
 *  - splitNoteTitle：从 Markdown 提取标题（# 标题 或首行）与正文，用于「存入新笔记」
 */

export type NotebookAiTaskId =
  | "write"
  | "outline"
  | "continue"
  | "polish"
  | "expand"
  | "summary"
  | "todos"
  | "translate"
  | "custom";

/** 任务资料来自哪里：仅主题输入 / 当前笔记（优先选中内容） */
export type NotebookAiSource = "topic" | "note" | "selection-first";

export interface NotebookAiTask {
  id: NotebookAiTaskId;
  emoji: string;
  label: string;
  /** 任务说明（显示在面板顶部） */
  desc: string;
  /** 输入框占位提示 */
  placeholder: string;
  /** 指令是否必填 */
  requiresInstruction: boolean;
  source: NotebookAiSource;
  maxTokens: number;
  temperature: number;
  system: string;
}

const BASE_SYSTEM =
  "你是一名专业的中文写作与笔记助手，擅长把简短的想法扩写成结构清晰、可直接使用的 Markdown 笔记。\n" +
  "输出要求：\n" +
  "1. 只输出 Markdown 正文，不要用 ``` 代码围栏包裹整篇输出，不要输出任何解释、开场白或结尾客套话。\n" +
  "2. 合理使用标题（# / ## / ###）、列表、加粗、引用、待办清单（- [ ]）、表格等 Markdown 语法，层级清晰。\n" +
  "3. 内容要具体、有信息量，避免空话套话；不确定的事实不要编造具体数字或来源。\n" +
  "4. 使用与用户指令相同的语言（用户明确要求翻译时除外）。";

export const NOTEBOOK_AI_TASKS: NotebookAiTask[] = [
  {
    id: "write",
    emoji: "✨",
    label: "文生笔记",
    desc: "输入一个主题或要求，AI 生成一篇结构完整的 Markdown 笔记（可直接存入新笔记）。",
    placeholder: "例如：写一篇「如何用费曼学习法复习期末考」的笔记，包含步骤、常见误区和待办清单",
    requiresInstruction: true,
    source: "topic",
    maxTokens: 2600,
    temperature: 0.65,
    system: `${BASE_SYSTEM}\n\n本次任务：根据用户给出的主题 / 要求，从零写一篇完整的 Markdown 笔记。第一行必须是「# 标题」（一个简洁有力的标题），随后按逻辑分节展开，结尾给出可执行的清单或要点总结。`,
  },
  {
    id: "outline",
    emoji: "🧭",
    label: "生成大纲",
    desc: "为主题或当前笔记生成层级大纲，便于继续填充内容。",
    placeholder: "主题或补充要求（留空则基于当前笔记生成大纲）",
    requiresInstruction: false,
    source: "selection-first",
    maxTokens: 1800,
    temperature: 0.5,
    system: `${BASE_SYSTEM}\n\n本次任务：输出一份 Markdown 层级大纲。使用 ## / ### 标题与无序列表，最多三级；每个要点用一句话说明要写什么。不要写正文段落。`,
  },
  {
    id: "continue",
    emoji: "➡️",
    label: "续写",
    desc: "顺着当前笔记的最后一段继续往下写，保持语气、人称与格式一致。",
    placeholder: "续写方向或要求（可选，例如：补充实际案例和注意事项）",
    requiresInstruction: false,
    source: "note",
    maxTokens: 2200,
    temperature: 0.7,
    system: `${BASE_SYSTEM}\n\n本次任务：续写用户提供的笔记。只输出「接下来要追加的新内容」，不要重复已有内容，不要复述标题。如果原文结尾是列表或待办清单，就顺着继续补充同类条目；如果是段落，就续写自然段或新的小节。`,
  },
  {
    id: "polish",
    emoji: "🪄",
    label: "润色",
    desc: "优化措辞、逻辑与排版，让文字更通顺、更专业；保留原意与 Markdown 结构。",
    placeholder: "润色要求（可选，例如：更书面化 / 更口语化 / 更简洁）",
    requiresInstruction: false,
    source: "selection-first",
    maxTokens: 2600,
    temperature: 0.4,
    system: `${BASE_SYSTEM}\n\n本次任务：润色用户提供的文本。修正病句、错别字和标点，优化用词与衔接，保留原有 Markdown 结构和信息点，不增删主要观点。直接输出润色后的完整文本。`,
  },
  {
    id: "expand",
    emoji: "📈",
    label: "扩写",
    desc: "把选中内容或当前笔记扩写得更充实：补充解释、例子、步骤与注意事项。",
    placeholder: "扩写要求（可选，例如：每个要点补一个例子 / 扩写到 800 字左右）",
    requiresInstruction: false,
    source: "selection-first",
    maxTokens: 2800,
    temperature: 0.65,
    system: `${BASE_SYSTEM}\n\n本次任务：扩写用户提供的文本。保留原有观点与结构，在每个要点下补充解释、具体例子或执行步骤，使内容更完整。直接输出扩写后的完整文本。`,
  },
  {
    id: "summary",
    emoji: "📌",
    label: "总结摘要",
    desc: "提炼当前笔记的核心内容，生成「摘要 / 关键要点 / 行动建议」。",
    placeholder: "总结要求（可选，例如：面向汇报 / 控制在 200 字内）",
    requiresInstruction: false,
    source: "selection-first",
    maxTokens: 1600,
    temperature: 0.4,
    system: `${BASE_SYSTEM}\n\n本次任务：总结用户提供的笔记。按以下结构输出：\n## 摘要\n（一到三句话）\n## 关键要点\n（3–6 条无序列表）\n## 行动建议\n（可执行的待办清单 - [ ]，最多 5 条）`,
  },
  {
    id: "todos",
    emoji: "✅",
    label: "提取待办",
    desc: "从当前笔记中找出可以执行的事项，整理成待做清单（- [ ]）。",
    placeholder: "补充要求（可选，例如：按紧急程度排序 / 只提取与发布相关的）",
    requiresInstruction: false,
    source: "selection-first",
    maxTokens: 1400,
    temperature: 0.35,
    system: `${BASE_SYSTEM}\n\n本次任务：从用户提供的笔记中提取可执行事项，只输出 Markdown 待办清单，每行一条，格式严格为「- [ ] 事项」，必要时用「- [ ] ~~已完成~~」不建议使用；可按优先级分组（### 今天 / 本周 / 之后）。不要输出其他内容。`,
  },
  {
    id: "translate",
    emoji: "🌐",
    label: "翻译",
    desc: "把选中内容或当前笔记翻译成另一种语言，保留 Markdown 格式。",
    placeholder: "目标语言（默认：英文；例如：日文 / 繁体中文 / 中英对照）",
    requiresInstruction: false,
    source: "selection-first",
    maxTokens: 2600,
    temperature: 0.3,
    system: `${BASE_SYSTEM}\n\n本次任务：把用户提供的文本翻译成【目标语言】指定的语言（“英文”即 English，未指定时默认英文）。只输出目标语言的译文，严格保留原意、专业术语和 Markdown 格式；绝对不要用原文语言改写、扩写、总结或润色，也不要附加任何注释或说明。`,
  },
  {
    id: "custom",
    emoji: "💬",
    label: "自由提问",
    desc: "就当前笔记或任意问题向 AI 提问，结果可追加、插入或存入新笔记。",
    placeholder: "输入你的问题或要求，例如：帮我把这篇笔记改写成演讲稿 / 列出 5 个可以深入的方向",
    requiresInstruction: true,
    source: "selection-first",
    maxTokens: 2400,
    temperature: 0.6,
    system: `${BASE_SYSTEM}\n\n本次任务：回答用户的问题或完成用户的要求。如果用户提供了当前笔记作为参考，请结合笔记内容作答。`,
  },
];

export function getNotebookAiTask(id: NotebookAiTaskId): NotebookAiTask {
  return NOTEBOOK_AI_TASKS.find((t) => t.id === id) || NOTEBOOK_AI_TASKS[0];
}

const clip = (text: string, max: number, fromEnd = false): string => {
  const s = String(text ?? "");
  if (s.length <= max) {
    return s;
  }
  return fromEnd ? `…（前文已省略）\n${s.slice(s.length - max)}` : `${s.slice(0, max)}\n…（后文已省略）`;
};

export interface NotebookAiInput {
  task: NotebookAiTaskId;
  /** 用户输入的主题 / 要求 */
  instruction: string;
  /** 当前笔记标题 */
  title: string;
  /** 当前笔记全文 */
  markdown: string;
  /** 选中文本（编辑区有选区时传入） */
  selection?: string;
  /** 指定资料范围（默认按任务 source 决定） */
  scope?: "selection" | "note" | "none";
  /** 文案版本号：用于测试统计与排查 */
  variant?: string;
}

/** 资料范围解析：返回实际提供给模型的文本与来源说明 */
export function resolveNotebookAiMaterial(input: NotebookAiInput): {
  source: "selection" | "note" | "none";
  material: string;
  label: string;
} {
  const task = getNotebookAiTask(input.task);
  const selection = (input.selection || "").trim();
  const note = (input.markdown || "").trim();
  let source: "selection" | "note" | "none";
  if (input.scope === "selection" && selection) {
    source = "selection";
  } else if (input.scope === "note" && note) {
    source = "note";
  } else if (input.scope === "none" || task.source === "topic") {
    source = "none";
  } else if (task.source === "selection-first" && selection) {
    source = "selection";
  } else if (note) {
    source = "note";
  } else {
    source = "none";
  }
  if (source === "selection") {
    return {
      source,
      material: clip(selection, 6000),
      label: `选中内容 ${selection.length} 字`,
    };
  }
  if (source === "note") {
    const material = task.id === "continue" ? clip(note, 5000, true) : clip(note, 7000);
    return {
      source,
      material,
      label: `当前笔记 ${note.length} 字${input.title ? ` · ${input.title}` : ""}`,
    };
  }
  return { source, material: "", label: "仅主题输入" };
}

export function buildNotebookAiMessages(
  input: NotebookAiInput,
): { role: "system" | "user"; content: string }[] {
  const task = getNotebookAiTask(input.task);
  const { source, material } = resolveNotebookAiMaterial(input);
  const instruction = String(input.instruction ?? "").trim();
  const title = String(input.title ?? "").trim();
  const parts: string[] = [];
  if (source !== "none" && material) {
    parts.push(
      source === "selection"
        ? `【选中的内容】\n${material}`
        : `【当前笔记${title ? `：${title}` : ""}】\n${material}`,
    );
  }
  if (task.id === "translate") {
    const target = instruction || "英文";
    const langName = translateLanguageName(target);
    parts.push(
      `【目标语言】${target}\n【翻译要求】请将上面的内容完整翻译为${target}${langName ? `（${langName}）` : ""}，只输出译文；不要用原文语言改写、扩写或润色。`,
    );
  } else if (task.id === "continue") {
    parts.push(`【续写要求】${instruction || "顺着上文自然续写，补充新的信息点或可执行步骤。"}`);
  } else if (instruction) {
    parts.push(`【用户要求】${instruction}`);
  } else if (task.id === "polish") {
    parts.push("【用户要求】请直接润色以上内容。");
  } else if (task.id === "expand") {
    parts.push("【用户要求】请直接扩写以上内容。");
  } else if (task.id === "summary") {
    parts.push("【用户要求】请按摘要 / 关键要点 / 行动建议的结构总结以上内容。");
  } else if (task.id === "todos") {
    parts.push("【用户要求】请从以上内容提取待办清单。");
  } else if (task.id === "outline") {
    parts.push("【用户要求】请基于以上内容整理一份层级大纲。");
  }
  return [
    { role: "system", content: task.system },
    { role: "user", content: parts.join("\n\n") },
  ];
}

/** 常见目标语言的中 / 英名称映射：用于在翻译指令里给出明确的英文语言名 */
const TRANSLATE_LANG_NAMES: Record<string, string> = {
  英文: "English",
  英语: "English",
  english: "English",
  en: "English",
  中文: "Chinese",
  汉语: "Chinese",
  chinese: "Chinese",
  繁体中文: "Traditional Chinese",
  繁体: "Traditional Chinese",
  日文: "Japanese",
  日语: "Japanese",
  japanese: "Japanese",
  韩文: "Korean",
  韩语: "Korean",
  korean: "Korean",
  法文: "French",
  法语: "French",
  french: "French",
  德文: "German",
  德语: "German",
  german: "German",
  西班牙文: "Spanish",
  西班牙语: "Spanish",
  spanish: "Spanish",
  俄文: "Russian",
  俄语: "Russian",
  russian: "Russian",
  葡萄牙语: "Portuguese",
  意大利语: "Italian",
  阿拉伯语: "Arabic",
  泰语: "Thai",
  越南语: "Vietnamese",
};

/** 把用户填写的目标语言（如「英文」「English」）转成英文语言名，未识别时返回空串 */
export function translateLanguageName(target: string): string {
  const raw = String(target ?? "").trim();
  if (!raw) {
    return "English";
  }
  const key = raw
    .toLowerCase()
    .replace(/[（(].*?[)）]/g, "")
    .trim();
  return TRANSLATE_LANG_NAMES[raw] || TRANSLATE_LANG_NAMES[key] || "";
}

/**
 * 判断翻译结果是否疑似「没有翻译」：结果与原文完全相同，或目标为英文但输出仍以中文为主。
 * 仅对英文 / 拉丁语系目标启用中文占比判断，其他目标只检查是否原样返回。
 */
export function looksUntranslated(
  text: string,
  target: string,
  source = "",
): boolean {
  const out = String(text ?? "").trim();
  if (!out) {
    return false;
  }
  const src = String(source ?? "").trim();
  if (src && out.replace(/\s+/g, "") === src.replace(/\s+/g, "")) {
    return true;
  }
  const name = (
    translateLanguageName(target) ||
    String(target ?? "")
  ).toLowerCase();
  const wantsLatin = /english|french|german|spanish|italian|portuguese|russian|英文|英语|法文|法语|德文|德语|西班牙/.test(
    name,
  );
  if (!wantsLatin) {
    return false;
  }
  const cjk = (out.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const latin = (out.match(/[A-Za-z]/g) || []).length;
  return cjk >= 8 && cjk > latin * 0.6;
}

/**
 * 翻译兜底重试：当模型把「翻译」误做成中文改写 / 扩写时，用更直接的中英双语翻译指令再试一次。
 * 保留「【目标语言】…」标记，便于调用方与日志核对目标语言。
 */
export function buildTranslateRetryMessages(
  messages: { role: string; content: string }[],
  target: string,
): { role: "system" | "user"; content: string }[] {
  const langName = translateLanguageName(target) || target || "English";
  const rawUser = messages.find((m) => m.role === "user")?.content || "";
  const source = rawUser.replace(/\n*【目标语言】[\s\S]*$/, "").trim();
  return [
    {
      role: "system",
      content: `你是一名专业翻译。You are a professional translator. Translate the user's text into ${langName}. Output ONLY the ${langName} translation; preserve the original meaning, Markdown formatting and structure. Never rewrite, expand, summarize or comment in the source language.`,
    },
    {
      role: "user",
      content: `【目标语言】${target}（${langName}）\n请把下面的文本完整翻译为${langName}，只输出译文。\nTranslate the following text into ${langName}; output only the ${langName} translation.\n\n${source || rawUser}`,
    },
  ];
}

/** 清理模型输出：去掉整篇代码围栏、客套开场白与多余空行 */
export function cleanAiMarkdown(raw: string): string {
  let text = String(raw ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  // 整篇被 ```markdown ... ``` 包裹时剥掉围栏
  const fence = /^```(?:markdown|md|text|plaintext)?\s*\n([\s\S]*?)\n```\s*$/i.exec(text);
  if (fence && fence[1]) {
    text = fence[1].trim();
  }
  // 去掉单行客套开场白（如「好的，以下是为你生成的笔记：」）
  const lines = text.split("\n");
  let dropped = 0;
  while (lines.length > 1 && dropped < 2) {
    const head = lines[0].trim();
    if (
      head.length > 0 &&
      head.length <= 48 &&
      /^(好的|当然|没问题|以下是|下面是为|这是为|我已|根据你的要求)/.test(head) &&
      /[：:。!！]\s*$/.test(head) &&
      !/^#/.test(head)
    ) {
      lines.shift();
      dropped++;
      continue;
    }
    break;
  }
  text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return text;
}

/** 把 Markdown 里的行内强调符号去掉，得到适合做标题的纯文本 */
const plainTitle = (line: string): string =>
  String(line ?? "")
    .replace(/^#+\s*/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^\d+[.)、]\s*/, "")
    .replace(/[*_`~>#]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/** 从 AI 输出中拆出「标题 + 正文」：首个 # 标题行作为标题并从正文移除；否则取首行作为标题 */
export function splitNoteTitle(markdown: string): { title: string; body: string } {
  const text = String(markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text) {
    return { title: "", body: "" };
  }
  const lines = text.split("\n");
  const firstIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstIdx >= 0) {
    const first = lines[firstIdx].trim();
    const h1 = /^#\s+(.+)$/.exec(first);
    if (h1) {
      const title = plainTitle(h1[1]).slice(0, 60);
      const body = [...lines.slice(0, firstIdx), ...lines.slice(firstIdx + 1)]
        .join("\n")
        .replace(/^\n+/, "")
        .trim();
      return { title, body };
    }
    const plain = plainTitle(first);
    if (plain && plain.length <= 40 && !/[。！？!?]$/.test(plain)) {
      const rest = lines.slice(firstIdx + 1).join("\n").trim();
      if (rest) {
        return { title: plain.slice(0, 60), body: rest };
      }
    }
  }
  return { title: plainTitle(lines[firstIdx] ?? "").slice(0, 24) || "AI 笔记", body: text };
}
