/**
 * 万象工坊 · 笔记本模式：数据模型、Markdown 解析、统计、笔记模板与 Emoji 分组。
 *
 * 纯函数模块（不依赖 React / DOM），方便在组件与自动化校验里复用。
 * 一个页面的笔记数据形如 `page.notebook = { version, folders, notes, activeNoteId }`，
 * 左侧「文档」列表按分组展示笔记，与白板图形（elements）、思维脑图（mindmap）
 * 一起存在同一个文件里。
 */

export const NOTEBOOK_VERSION = 2;
export const MAX_NOTE_TITLE = 120;
export const MAX_NOTE_CONTENT = 200_000;
export const MAX_NOTES = 300;
export const MAX_FOLDERS = 60;
export const DEFAULT_NOTE_EMOJI = "📝";
export const DEFAULT_FOLDER_EMOJI = "📒";
export const DEFAULT_FOLDER_TITLE = "记事板";

/** 一篇笔记：属于某个分组（folderId 为 null 表示未分组 / 顶层） */
export interface NotebookNote {
  id: string;
  folderId: string | null;
  title: string;
  /** 笔记图标（Emoji） */
  emoji: string;
  markdown: string;
}

/** 文档列表里的一个分组（文件夹） */
export interface NotebookFolder {
  id: string;
  title: string;
  /** 分组图标（Emoji） */
  emoji: string;
  collapsed: boolean;
}

export interface NotebookData {
  version: number;
  folders: NotebookFolder[];
  notes: NotebookNote[];
  activeNoteId: string | null;
}

/** 生成短 id（前缀 + 时间 + 随机） */
export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

export function createNotebook(): NotebookData {
  const folderId = newId("f");
  const noteId = newId("n");
  return {
    version: NOTEBOOK_VERSION,
    folders: [
      {
        id: folderId,
        title: DEFAULT_FOLDER_TITLE,
        emoji: DEFAULT_FOLDER_EMOJI,
        collapsed: false,
      },
    ],
    notes: [
      {
        id: noteId,
        folderId,
        title: "",
        emoji: DEFAULT_NOTE_EMOJI,
        markdown: "",
      },
    ],
    activeNoteId: noteId,
  };
}

export function createNote(folderId: string | null): NotebookNote {
  return {
    id: newId("n"),
    folderId,
    title: "",
    emoji: DEFAULT_NOTE_EMOJI,
    markdown: "",
  };
}

export function createFolder(title = "新分组"): NotebookFolder {
  return {
    id: newId("f"),
    title,
    emoji: DEFAULT_FOLDER_EMOJI,
    collapsed: false,
  };
}

export function findActiveNote(data: NotebookData): NotebookNote | null {
  return (
    data.notes.find((n) => n.id === data.activeNoteId) ?? data.notes[0] ?? null
  );
}

export function cloneNotebook(data: NotebookData): NotebookData {
  return {
    version: NOTEBOOK_VERSION,
    folders: data.folders.map((f) => ({ ...f })),
    notes: data.notes.map((n) => ({ ...n })),
    activeNoteId: data.activeNoteId,
  };
}

const clampTitle = (v: any, max: number): string =>
  typeof v === "string" ? v.slice(0, max) : "";

const clampMarkdown = (v: any): string => {
  let s = typeof v === "string" ? v : "";
  if (s.length > MAX_NOTE_CONTENT) {
    s = s.slice(0, MAX_NOTE_CONTENT);
  }
  return s;
};

const clampEmoji = (v: any, fallback: string): string => {
  if (typeof v !== "string") {
    return fallback;
  }
  const s = v.trim();
  if (!s || s.length > 32 || /\s/.test(s)) {
    return fallback;
  }
  return s;
};

/**
 * 规范化 / 迁移笔记数据：
 *  - v1（{ version:1, title, markdown } 单篇笔记）→ 迁移为「记事板」分组里的第一篇笔记
 *  - v2（分组 + 多篇笔记）→ 补齐缺失字段、丢弃非法引用、限制数量与长度
 */
export function normalizeNotebook(raw: any): NotebookData | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  // ---- v1：单篇笔记 ----
  if (
    !Array.isArray(raw.notes) &&
    (typeof raw.title === "string" || typeof raw.markdown === "string")
  ) {
    const note: NotebookNote = {
      id: "n-1",
      folderId: "f-notes",
      title: clampTitle(raw.title, MAX_NOTE_TITLE),
      emoji: DEFAULT_NOTE_EMOJI,
      markdown: clampMarkdown(raw.markdown),
    };
    return {
      version: NOTEBOOK_VERSION,
      folders: [
        {
          id: "f-notes",
          title: DEFAULT_FOLDER_TITLE,
          emoji: DEFAULT_FOLDER_EMOJI,
          collapsed: false,
        },
      ],
      notes: [note],
      activeNoteId: note.id,
    };
  }

  if (!Array.isArray(raw.notes) && !Array.isArray(raw.folders)) {
    return null;
  }

  // ---- v2：分组 ----
  const folderIds = new Set<string>();
  const folders: NotebookFolder[] = [];
  for (const f of Array.isArray(raw.folders) ? raw.folders : []) {
    if (!f || typeof f !== "object") {
      continue;
    }
    let id =
      typeof f.id === "string" && f.id ? f.id.slice(0, 64) : newId("f");
    while (folderIds.has(id)) {
      id = newId("f");
    }
    folderIds.add(id);
    const title = clampTitle(f.title, MAX_NOTE_TITLE).trim();
    folders.push({
      id,
      title: title || "未命名分组",
      emoji: clampEmoji(f.emoji, DEFAULT_FOLDER_EMOJI),
      collapsed: !!f.collapsed,
    });
    if (folders.length >= MAX_FOLDERS) {
      break;
    }
  }

  // ---- v2：笔记 ----
  const noteIds = new Set<string>();
  const notes: NotebookNote[] = [];
  for (const n of Array.isArray(raw.notes) ? raw.notes : []) {
    if (!n || typeof n !== "object") {
      continue;
    }
    let id =
      typeof n.id === "string" && n.id ? n.id.slice(0, 64) : newId("n");
    while (noteIds.has(id)) {
      id = newId("n");
    }
    noteIds.add(id);
    const folderId =
      typeof n.folderId === "string" && folderIds.has(n.folderId)
        ? n.folderId
        : null;
    notes.push({
      id,
      folderId,
      title: clampTitle(n.title, MAX_NOTE_TITLE),
      emoji: clampEmoji(n.emoji, DEFAULT_NOTE_EMOJI),
      markdown: clampMarkdown(n.markdown),
    });
    if (notes.length >= MAX_NOTES) {
      break;
    }
  }

  let activeNoteId = notes[0]?.id ?? null;
  if (typeof raw.activeNoteId === "string") {
    const hit = notes.find((n) => n.id === raw.activeNoteId);
    if (hit) {
      activeNoteId = hit.id;
    }
  }

  return {
    version: NOTEBOOK_VERSION,
    folders,
    notes,
    activeNoteId,
  };
}

// ---------------------------------------------------------------------------
// 统计
// ---------------------------------------------------------------------------

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const WORD_RE = /[A-Za-z0-9_]+(?:['’-][A-Za-z0-9_]+)*/g;
const TODO_LINE_RE = /^(\s*)([-*+])\s+\[([ xX])\]\s?(.*)$/;

/** 字数：中文按字计，英文 / 数字按词计（与常见笔记软件一致） */
export function countWords(markdown: string): number {
  if (!markdown) {
    return 0;
  }
  const cjk = markdown.match(CJK_RE);
  const words = markdown.replace(CJK_RE, " ").match(WORD_RE);
  return (cjk ? cjk.length : 0) + (words ? words.length : 0);
}

export function countLines(markdown: string): number {
  if (!markdown) {
    return 0;
  }
  return markdown.split("\n").length;
}

export interface TodoStats {
  total: number;
  done: number;
}

/** 统计待做清单（`- [ ]` / `- [x]`）总数与已完成数 */
export function countTodos(markdown: string): TodoStats {
  let total = 0;
  let done = 0;
  if (!markdown) {
    return { total, done };
  }
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const m = TODO_LINE_RE.exec(line);
    if (m) {
      total++;
      if (m[3].toLowerCase() === "x") {
        done++;
      }
    }
  }
  return { total, done };
}

/** 勾选 / 取消勾选指定行（0 起始行号）上的待办项，返回新的 markdown */
export function setTodoChecked(
  markdown: string,
  lineIndex: number,
  checked: boolean,
): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  if (lineIndex < 0 || lineIndex >= lines.length) {
    return markdown;
  }
  const m = TODO_LINE_RE.exec(lines[lineIndex]);
  if (!m) {
    return markdown;
  }
  lines[lineIndex] = `${m[1]}${m[2]} [${checked ? "x" : " "}]${m[4] ? " " + m[4] : ""}`;
  return lines.join("\n");
}

/** 单条待办项（用于编辑视图的交互式待做清单） */
export interface TodoItem {
  /** 该待办在 markdown 中的 0 起始行号 */
  line: number;
  checked: boolean;
  text: string;
  /** 缩进层级（0 为顶层） */
  depth: number;
}

/** 从 markdown 中按出现顺序提取全部待办项（`- [ ]` / `- [x]`） */
export function extractTodos(markdown: string): TodoItem[] {
  const out: TodoItem[] = [];
  if (!markdown) {
    return out;
  }
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = TODO_LINE_RE.exec(lines[i]);
    if (!m) {
      continue;
    }
    out.push({
      line: i,
      checked: m[3].toLowerCase() === "x",
      text: m[4],
      depth: Math.floor(m[1].replace(/\t/g, "  ").length / 2),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 笔记模板
// ---------------------------------------------------------------------------

export interface NoteTemplate {
  id: string;
  label: string;
  hint: string;
  title: string;
  /** 用它填充空笔记时一并设置的图标 Emoji */
  emoji: string;
  markdown: string;
}

export const NOTE_TEMPLATES: NoteTemplate[] = [
  {
    id: "todo",
    label: "待做清单",
    hint: "待办事项 + 已完成",
    title: "待做清单",
    emoji: "✅",
    markdown: [
      "# 待做清单",
      "",
      "## 今天要做",
      "- [ ] 待办事项 1",
      "- [ ] 待办事项 2",
      "- [ ] 待办事项 3",
      "",
      "## 已完成",
      "- [x] 示例：在预览里点一下复选框就能勾选",
      "",
    ].join("\n"),
  },
  {
    id: "meeting",
    label: "会议纪要",
    hint: "时间 / 要点 / 结论待办",
    title: "会议纪要",
    emoji: "📋",
    markdown: [
      "# 会议纪要",
      "",
      "- **时间**：",
      "- **参会人**：",
      "- **主题**：",
      "",
      "## 讨论要点",
      "1. ",
      "2. ",
      "",
      "## 结论与待办",
      "- [ ] 待办事项（负责人 / 截止时间）",
      "- [ ] ",
      "",
    ].join("\n"),
  },
  {
    id: "weekly",
    label: "周计划",
    hint: "重点目标 + 每日记录",
    title: "本周计划",
    emoji: "🗓️",
    markdown: [
      "# 本周计划",
      "",
      "## 重点目标",
      "- [ ] 目标 1",
      "- [ ] 目标 2",
      "",
      "## 每日记录",
      "### 周一",
      "- ",
      "",
      "### 周二",
      "- ",
      "",
      "## 本周总结",
      "> 写下一句本周最大的收获",
      "",
    ].join("\n"),
  },
  {
    id: "reading",
    label: "读书笔记",
    hint: "观点 / 摘录 / 思考",
    title: "读书笔记",
    emoji: "📖",
    markdown: [
      "# 读书笔记：《书名》",
      "",
      "> 一句话总结这本书",
      "",
      "## 核心观点",
      "- ",
      "- ",
      "",
      "## 精彩摘录",
      "> ",
      "",
      "## 我的思考",
      "- ",
      "",
    ].join("\n"),
  },
];

// ---------------------------------------------------------------------------
// Markdown 解析（块级）
// ---------------------------------------------------------------------------

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "em"; text: string }
  | { type: "del"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; text: string; href: string };

export interface ListItemNode {
  id: string;
  depth: number;
  ordered: boolean;
  /** null 表示普通列表项；true / false 表示待办项已完成 / 未完成 */
  checked: boolean | null;
  text: string;
  /** 在 markdown 原文中的行号（0 起始），用于预览里点击复选框回写 */
  line: number;
  children: ListItemNode[];
}

export type MdBlock =
  | { type: "heading"; level: number; text: string; line: number }
  | { type: "paragraph"; text: string; line: number }
  | { type: "list"; items: ListItemNode[]; line: number }
  | { type: "quote"; lines: string[]; line: number }
  | { type: "code"; lang: string; code: string; line: number }
  | { type: "hr"; line: number };

const RE_FENCE = /^\s{0,3}(```+|~~~+)\s*([\w+#.-]*)\s*$/;
const RE_HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RE_HR = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const RE_QUOTE = /^\s{0,3}>\s?(.*)$/;
const RE_LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RE_TODO = /^\[([ xX])\]\s+(.*)$/;

export function parseMarkdown(markdown: string): MdBlock[] {
  const src = (markdown || "").replace(/\r\n?/g, "\n");
  const lines = src.split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // 围栏代码块
    const fence = RE_FENCE.exec(line);
    if (fence) {
      const marker = fence[1][0];
      const minLen = fence[1].length;
      const lang = fence[2] || "";
      const start = i;
      const buf: string[] = [];
      i++;
      while (i < lines.length) {
        const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1][0] === marker && close[1].length >= minLen) {
          i++;
          break;
        }
        buf.push(lines[i]);
        i++;
      }
      blocks.push({ type: "code", lang, code: buf.join("\n"), line: start });
      continue;
    }

    // 标题
    const h = RE_HEADING.exec(line);
    if (h) {
      blocks.push({
        type: "heading",
        level: h[1].length,
        text: h[2],
        line: i,
      });
      i++;
      continue;
    }

    // 分割线
    if (RE_HR.test(line)) {
      blocks.push({ type: "hr", line: i });
      i++;
      continue;
    }

    // 引用（连续以 > 开头的行合并为一个引用块）
    if (RE_QUOTE.test(line)) {
      const start = i;
      const qlines: string[] = [];
      while (i < lines.length) {
        const m = RE_QUOTE.exec(lines[i]);
        if (!m) {
          break;
        }
        qlines.push(m[1]);
        i++;
      }
      blocks.push({ type: "quote", lines: qlines, line: start });
      continue;
    }

    // 列表（支持缩进嵌套、有序 / 无序混排、待办清单）
    if (RE_LIST.test(line)) {
      const start = i;
      const items: ListItemNode[] = [];
      const stack: ListItemNode[] = [];
      while (i < lines.length) {
        const m = RE_LIST.exec(lines[i]);
        if (!m) {
          break;
        }
        const indent = m[1].replace(/\t/g, "  ").length;
        const depth = Math.min(6, Math.floor(indent / 2));
        const marker = m[2];
        const ordered = /\d/.test(marker);
        let content = m[3];
        let checked: boolean | null = null;
        const tm = RE_TODO.exec(content);
        if (tm) {
          checked = tm[1].toLowerCase() === "x";
          content = tm[2];
        }
        while (stack.length && stack[stack.length - 1].depth >= depth) {
          stack.pop();
        }
        const item: ListItemNode = {
          id: `li-${i}`,
          depth,
          ordered,
          checked,
          text: content,
          line: i,
          children: [],
        };
        if (stack.length) {
          stack[stack.length - 1].children.push(item);
        } else {
          item.depth = 0;
          items.push(item);
        }
        stack.push(item);
        i++;
      }
      blocks.push({ type: "list", items, line: start });
      continue;
    }

    // 段落：连续的非空行，且不是其他块的起始行
    const start = i;
    const pLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const l = lines[i];
      if (
        !l.trim() ||
        RE_FENCE.test(l) ||
        RE_HEADING.test(l) ||
        RE_HR.test(l) ||
        RE_QUOTE.test(l) ||
        RE_LIST.test(l)
      ) {
        break;
      }
      pLines.push(l);
      i++;
    }
    blocks.push({ type: "paragraph", text: pLines.join("\n"), line: start });
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Markdown 解析（行内：加粗 / 斜体 / 删除线 / 行内代码 / 链接 / 转义）
// ---------------------------------------------------------------------------

const ESCAPABLE = /[\\`*_{}\[\]()#+\-.!~>|]/;
const isWordChar = (ch: string | undefined) => !!ch && /[A-Za-z0-9]/.test(ch);

export function parseInline(text: string): InlineToken[] {
  const s = text || "";
  const tokens: InlineToken[] = [];
  let buf = "";
  let i = 0;
  const flush = () => {
    if (buf) {
      tokens.push({ type: "text", text: buf });
      buf = "";
    }
  };

  const tryDelimited = (
    marker: string,
    type: "strong" | "em" | "del",
  ): boolean => {
    if (!s.startsWith(marker, i)) {
      return false;
    }
    if (marker[0] === "_" && isWordChar(s[i - 1])) {
      return false;
    }
    let from = i + marker.length;
    while (from < s.length) {
      const end = s.indexOf(marker, from);
      if (end === -1) {
        return false;
      }
      const inner = s.slice(i + marker.length, end);
      const after = s[end + marker.length];
      if (!inner || /^\s|\s$/.test(inner)) {
        from = end + marker.length;
        continue;
      }
      if (marker[0] === "_" && isWordChar(after)) {
        from = end + marker.length;
        continue;
      }
      if (type === "em" && inner.includes("*")) {
        from = end + marker.length;
        continue;
      }
      flush();
      tokens.push({ type, text: inner });
      i = end + marker.length;
      return true;
    }
    return false;
  };

  while (i < s.length) {
    const c = s[i];
    // 反斜杠转义
    if (c === "\\" && i + 1 < s.length && ESCAPABLE.test(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    // 行内代码
    if (c === "`") {
      const end = s.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        tokens.push({ type: "code", text: s.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    // 图片语法：按原文显示（不做特殊渲染）
    if (c === "!" && s[i + 1] === "[") {
      const close = s.indexOf("](", i + 2);
      const endParen = close !== -1 ? s.indexOf(")", close + 2) : -1;
      if (close !== -1 && endParen !== -1) {
        buf += s.slice(i, endParen + 1);
        i = endParen + 1;
        continue;
      }
    }
    // 链接 [文字](地址)
    if (c === "[") {
      const close = s.indexOf("](", i + 1);
      if (close > i + 1) {
        const endParen = s.indexOf(")", close + 2);
        if (endParen > close + 2) {
          const label = s.slice(i + 1, close);
          const href = s.slice(close + 2, endParen).trim();
          if (
            label &&
            href &&
            !/\s/.test(href) &&
            /^(https?:\/\/|mailto:|#|\/|\.\.?\/)/i.test(href)
          ) {
            flush();
            tokens.push({ type: "link", text: label, href });
            i = endParen + 1;
            continue;
          }
        }
      }
    }
    // 加粗 / 删除线 / 斜体（** 必须在 * 之前判断）
    if (c === "*" || c === "_" || c === "~") {
      if ((c === "*" || c === "_") && tryDelimited(c + c, "strong")) {
        continue;
      }
      if (c === "~" && tryDelimited("~~", "del")) {
        continue;
      }
      if ((c === "*" || c === "_") && tryDelimited(c, "em")) {
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return tokens;
}
