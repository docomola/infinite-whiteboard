/**
 * 万象工坊：笔记辅助工具（大纲提取 / 代码高亮分词 / 导出与打印 HTML）。
 *
 * 纯函数模块，不依赖 React，方便单独复用与测试。
 */

// ---------------------------------------------------------------------------
// 通用：文件名与下载
// ---------------------------------------------------------------------------

export function safeFileName(name: string, fallback = "未命名笔记"): string {
  const cleaned = String(name ?? "")
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || fallback).slice(0, 60);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }, 4000);
}

// ---------------------------------------------------------------------------
// 大纲目录（H1–H3，跳过代码围栏）
// ---------------------------------------------------------------------------

export interface OutlineItem {
  level: 1 | 2 | 3;
  text: string;
  line: number;
}

const stripInline = (raw: string): string =>
  String(raw ?? "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(\*|_)(.+?)\1/g, "$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/\s+#+\s*$/, "")
    .trim();

export function extractOutline(markdown: string): OutlineItem[] {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out: OutlineItem[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fm = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fm) {
      const marker = fm[1][0];
      if (!fence) {
        fence = marker;
      } else if (fence === marker) {
        fence = null;
      }
      continue;
    }
    if (fence) {
      continue;
    }
    const hm = /^\s{0,3}(#{1,3})\s+(.*)$/.exec(line);
    if (hm) {
      const text = stripInline(hm[2]);
      if (text) {
        out.push({
          level: hm[1].length as 1 | 2 | 3,
          text,
          line: i,
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 代码块轻量高亮（关键词 / 字符串 / 注释 / 数字）
// ---------------------------------------------------------------------------

export interface CodeToken {
  text: string;
  cls: "" | "kw" | "str" | "com" | "num";
}

const KEYWORDS = new Set([
  // JS / TS
  "const", "let", "var", "function", "return", "if", "else", "for", "while",
  "do", "switch", "case", "break", "continue", "new", "class", "extends",
  "import", "from", "export", "default", "async", "await", "try", "catch",
  "finally", "throw", "typeof", "instanceof", "in", "of", "this", "super",
  "true", "false", "null", "undefined", "void", "delete", "yield", "static",
  "interface", "type", "enum", "implements", "public", "private", "protected",
  "readonly", "as", "satisfies", "keyof",
  // Python
  "def", "lambda", "None", "True", "False", "and", "or", "not", "is", "with",
  "pass", "raise", "except", "elif", "global", "nonlocal", "assert", "del",
  "self", "print",
  // 通用
  "struct", "fn", "pub", "let", "mut", "impl", "trait", "match", "use", "mod",
  "package", "func", "go", "defer", "range", "select", "chan", "map",
]);

const HASH_COMMENT_LANGS = new Set([
  "py", "python", "sh", "bash", "zsh", "shell", "yaml", "yml", "rb", "ruby",
  "toml", "ini", "conf", "dockerfile", "makefile", "perl", "ps1",
]);

export function tokenizeCode(code: string, lang = ""): CodeToken[] {
  const src = String(code ?? "");
  const lower = (lang || "").toLowerCase();
  const hashComment = HASH_COMMENT_LANGS.has(lower);
  const commentPart = hashComment ? "#[^\\n]*" : "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/";
  const re = new RegExp(
    `(${commentPart})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|\\b(\\d+(?:\\.\\d+)?)\\b|\\b([A-Za-z_$][\\w$]*)\\b`,
    "g",
  );
  const tokens: CodeToken[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let guard = 0;
  while ((m = re.exec(src)) && guard++ < 20000) {
    if (m.index > last) {
      tokens.push({ text: src.slice(last, m.index), cls: "" });
    }
    if (m[1]) {
      tokens.push({ text: m[1], cls: "com" });
    } else if (m[2]) {
      tokens.push({ text: m[2], cls: "str" });
    } else if (m[3]) {
      tokens.push({ text: m[3], cls: "num" });
    } else if (m[4]) {
      tokens.push({ text: m[4], cls: KEYWORDS.has(m[4]) ? "kw" : "" });
    }
    last = m.index + m[0].length;
  }
  if (last < src.length) {
    tokens.push({ text: src.slice(last), cls: "" });
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// 打印 / 导出 PDF 用的独立 HTML
// ---------------------------------------------------------------------------

const escapeHtml = (text: string): string =>
  String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function renderInlineHtml(raw: string): string {
  // 先抽出代码片段，避免里面的 * _ 被当成强调
  const codes: string[] = [];
  let text = String(raw ?? "").replace(/`([^`]+)`/g, (_m, code: string) => {
    codes.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  text = escapeHtml(text);
  // 图片与链接
  text = text.replace(
    /!\[([^\]]*)\]\(([^)\s]+)\)/g,
    (_m, alt: string, url: string) =>
      `<img src="${url}" alt="${alt}" style="max-width:100%" />`,
  );
  text = text.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_m, label: string, url: string) =>
      `<a href="${url}" target="_blank" rel="noreferrer">${label}</a>`,
  );
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  text = text.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^\w_])_([^_\n]+)_/g, "$1<em>$2</em>");
  text = text.replace(/\u0000(\d+)\u0000/g, (_m, idx: string) => codes[Number(idx)] ?? "");
  return text;
}

interface PrintListItem {
  depth: number;
  ordered: boolean;
  checked: boolean | null;
  text: string;
}

function renderListHtml(items: PrintListItem[]): string {
  let html = "";
  const stack: { ordered: boolean }[] = [];
  const openList = (ordered: boolean) => {
    html += ordered ? "<ol>" : "<ul>";
    stack.push({ ordered });
  };
  const closeList = () => {
    const top = stack.pop();
    html += top?.ordered ? "</ol>" : "</ul>";
  };
  for (const item of items) {
    const targetDepth = item.depth;
    while (stack.length - 1 > targetDepth) {
      closeList();
    }
    while (stack.length - 1 < targetDepth) {
      openList(item.ordered);
    }
    if (stack.length === 0) {
      openList(item.ordered);
    }
    const cls = item.checked !== null ? ' class="task"' : "";
    const check =
      item.checked !== null
        ? `<input type="checkbox" disabled ${item.checked ? "checked" : ""} /> `
        : "";
    html += `<li${cls}>${check}${renderInlineHtml(item.text)}</li>`;
  }
  while (stack.length) {
    closeList();
  }
  return html;
}

export function markdownToHtml(markdown: string): string {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s{0,3}(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      const marker = fence[1][0];
      const minLen = fence[1].length;
      const lang = fence[2] || "";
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
      out.push(
        `<pre><code${lang ? ` class="lang-${escapeHtml(lang)}"` : ""}>${escapeHtml(
          buf.join("\n"),
        )}</code></pre>`,
      );
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderInlineHtml(heading[2])}</h${level}>`);
      i++;
      continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      out.push("<hr />");
      i++;
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
        q.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${markdownToHtml(q.join("\n"))}</blockquote>`);
      continue;
    }
    if (/^\s*(?:[-*+]|\d{1,9}[.)])\s+/.test(line)) {
      const items: PrintListItem[] = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(lines[i]);
        if (!m) {
          break;
        }
        const indent = m[1].replace(/\t/g, "  ").length;
        const depth = Math.min(4, Math.floor(indent / 2));
        let text = m[3];
        let checked: boolean | null = null;
        const tm = /^\[([ xX])\]\s+(.*)$/.exec(text);
        if (tm) {
          checked = tm[1].toLowerCase() === "x";
          text = tm[2];
        }
        items.push({
          depth,
          ordered: /\d/.test(m[2]),
          checked,
          text,
        });
        i++;
      }
      out.push(renderListHtml(items));
      continue;
    }
    // 段落
    const para: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s{0,3}(`{3,}|~{3,})/.test(lines[i]) &&
      !/^\s{0,3}#{1,6}\s+/.test(lines[i]) &&
      !/^\s{0,3}>/.test(lines[i]) &&
      !/^\s*(?:[-*+]|\d{1,9}[.)])\s+/.test(lines[i]) &&
      !/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    out.push(`<p>${para.map((l) => renderInlineHtml(l)).join("<br />")}</p>`);
  }
  return out.join("\n");
}

export function buildPrintableHtml(title: string, markdown: string): string {
  const safeTitle = escapeHtml(title || "未命名笔记");
  const body = markdownToHtml(markdown);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${safeTitle}</title>
<style>
  @page { margin: 18mm 16mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 32px 8px;
    color: #1c1c26;
    background: #ffffff;
    font-family: "鸿蒙黑体", "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
    font-size: 15px;
    line-height: 1.8;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  main { max-width: 780px; margin: 0 auto; }
  h1.doc-title { margin: 0 0 18px; font-size: 26px; line-height: 1.35; letter-spacing: -0.2px; }
  h1, h2, h3, h4, h5, h6 { line-height: 1.4; margin: 1.1em 0 0.45em; page-break-after: avoid; }
  h1 { font-size: 24px; padding-bottom: 8px; border-bottom: 1px solid #e4e5ef; }
  h2 { font-size: 20px; }
  h3 { font-size: 17px; }
  h4 { font-size: 15.5px; color: #555; }
  p { margin: 0.5em 0; }
  a { color: #4c6ef5; }
  blockquote {
    margin: 0.7em 0;
    padding: 4px 14px;
    border-left: 3px solid #4c6ef5;
    background: rgba(76, 110, 245, 0.08);
    color: #444;
  }
  code { font-family: ui-monospace, Consolas, "Cascadia Code", monospace; font-size: 0.88em; }
  p code, li code { padding: 1px 5px; border-radius: 4px; background: #f3f4f8; border: 1px solid #e6e7f0; }
  pre {
    margin: 0.8em 0;
    padding: 12px 14px;
    border-radius: 8px;
    background: #f3f4f8;
    border: 1px solid #e6e7f0;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
    page-break-inside: avoid;
  }
  pre code { white-space: pre-wrap; }
  ul, ol { margin: 0.5em 0; padding-left: 1.6em; }
  li { margin: 0.2em 0; }
  li.task { list-style: none; margin-left: -1.3em; }
  li.task input { margin-right: 6px; }
  hr { border: none; border-top: 1px solid #e4e5ef; margin: 1.3em 0; }
  img { max-width: 100%; border-radius: 6px; }
  del { color: #888; }
  footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #eee; color: #999; font-size: 11px; }
  @media print {
    body { padding: 0; }
    footer { display: none; }
  }
</style>
</head>
<body>
<main>
<h1 class="doc-title">${safeTitle}</h1>
${body}
</main>
<footer>由万象工坊导出</footer>
</body>
</html>`;
}
