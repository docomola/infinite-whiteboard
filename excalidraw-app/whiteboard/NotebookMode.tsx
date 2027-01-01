/**
 * 无限白板：笔记本模式（以文字为主 · Markdown · 列表 · 待做清单 · Emoji）。
 *
 * 自包含的全画布笔记层（覆盖在 Excalidraw 画布之上，与思维脑图模式同构），
 * 数据保存在当前页面的 page.notebook 里，随云端保存 / 自动保存 / 本地草稿 / 备份一起走，
 * 与白板图形（elements）、思维脑图（mindmap）共存于同一个文件。
 *
 * 布局：
 *  - 左侧「文档」列表：分组（可折叠）→ 多篇笔记；可新建 / 重命名 / 复制 / 删除（带确认）/ 换图标
 *  - 右侧当前笔记：整块纸面与顶部通栏格式工具栏融为一体（无独立卡片框），
 *    下方 Emoji 图标 + 标题 + 正文；两种视图「编辑 / 预览」（记住上次选择，无分栏）
 *
 * 能力：
 *  - 格式工具栏：H1 / H2 / H3、加粗、斜体、删除线、行内代码、Emoji、无序 / 有序列表、
 *               待做清单、引用、代码块、分割线、笔记模板（待办清单 / 会议纪要 / 周计划 / 读书笔记）
 *  - 实时预览：标题、段落、列表（含嵌套）、可点击勾选的待做清单、引用、代码块、分割线、链接、行内格式
 *  - 编辑视图底部「待做清单」交互区：勾选 / 取消即划掉并回写正文（- [ ] ↔ - [x]）
 *  - 编辑增强：Enter 自动续写列表 / 待办标记（空项回车退出列表）、Tab 缩进、Ctrl+B / Ctrl+I
 *  - 字数 / 行数 / 待办完成进度统计；内容 180ms 防抖落库，切换模式 / 页面 / 关闭标签前立即冲刷
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DEFAULT_EMOJI_GROUP, EMOJI_GROUPS } from "./emoji";
import * as Focus from "./focus";
import * as NB from "./notebook";
import {
  buildPrintableHtml,
  downloadBlob,
  extractOutline,
  safeFileName,
  tokenizeCode,
} from "./notebook-tools";
import * as WB from "./store";
import { useWhiteboard } from "./store";
import { TopbarExtra } from "./TopbarSlot";
import NotebookAiPanel from "./ai/NotebookAiPanel";
import { splitNoteTitle } from "./notebook-ai";

import type {
  NotebookAiApplyAction,
  NotebookAiApplyResult,
  NotebookAiContext,
} from "./ai/NotebookAiPanel";

import type {
  ChangeEvent,
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
} from "react";
import type { NotebookAction, NotebookFocusTarget } from "./focus";
import type {
  InlineToken,
  ListItemNode,
  NotebookData,
  NotebookFolder,
  NotebookNote,
  NoteTemplate,
} from "./notebook";

import "./notebook.scss";

// ---------------------------------------------------------------------------
// 图标
// ---------------------------------------------------------------------------

const ICON_PATHS: Record<string, ReactNode> = {
  note: (
    <>
      <path d="M6.5 3.5h10.5A1.5 1.5 0 0 1 18.5 5v14.5H7.5a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2Z" />
      <path d="M5.5 17.5a2 2 0 0 1 2-2h11" />
      <path d="M9 7.5h5.5M9 10.5h4" />
    </>
  ),
  edit: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>
  ),
  preview: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  bold: (
    <>
      <path d="M7.5 5h5.6a3.3 3.3 0 0 1 0 6.6H7.5z" />
      <path d="M7.5 11.6h6.3a3.7 3.7 0 0 1 0 7.4H7.5z" />
    </>
  ),
  italic: (
    <>
      <path d="M16.5 5h-5M13.5 19h-5M14.5 5l-4 14" />
    </>
  ),
  strike: (
    <>
      <path d="M5 12h14" />
      <path d="M16.3 7.4C15.8 6 14.4 5 12.1 5c-2.6 0-4.2 1.2-4.2 2.8 0 1 .6 1.8 1.8 2.4" />
      <path d="M8 16.3c.6 1.6 2 2.7 4.4 2.7 2.6 0 4.4-1.3 4.4-3 0-.7-.2-1.4-.7-1.9" />
    </>
  ),
  code: (
    <>
      <path d="m8 7-5 5 5 5M16 7l5 5-4.8 4.8" />
    </>
  ),
  ul: (
    <>
      <circle cx="4.2" cy="6" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="4.2" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="4.2" cy="18" r="1.1" fill="currentColor" stroke="none" />
      <path d="M9 6h11M9 12h11M9 18h11" />
    </>
  ),
  ol: (
    <>
      <path d="M10 6h10M10 12h10M10 18h10" />
      <path d="M3.6 5h1.1v4M3.2 9h2.1" />
      <path d="M3.2 13.3c.3-.6.8-.8 1.3-.8.7 0 1.2.4 1.2 1 0 .9-1.5 1.5-2.5 2.5h2.6" />
    </>
  ),
  todo: (
    <>
      <rect x="2.8" y="4.4" width="6.2" height="6.2" rx="1.5" />
      <path d="m4.4 7.5 1.2 1.2 2-2.5" />
      <path d="M12 7.5h9" />
      <rect x="2.8" y="13.4" width="6.2" height="6.2" rx="1.5" />
      <path d="M12 16.5h9" />
    </>
  ),
  quote: (
    <>
      <path d="M9.5 6.5C6.4 7.6 4.5 9.9 4.5 13v4.5h5V12H7.2c.1-1.6 1-2.9 3-3.6z" />
      <path d="M19 6.5c-3.1 1.1-5 3.4-5 6.5v4.5h5V12h-2.3c.1-1.6 1-2.9 3-3.6z" />
    </>
  ),
  codeblock: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.4" />
      <path d="m9 9.8-2.6 2.2L9 14.2M15 9.8l2.6 2.2L15 14.2" />
    </>
  ),
  hr: (
    <>
      <path d="M4 12h16" />
      <path d="M7 8.5h.01M12 8.5h.01M17 8.5h.01M7 15.5h.01M12 15.5h.01M17 15.5h.01" />
    </>
  ),
  template: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="2.2" />
      <path d="M8 8.5h8M8 12h8M8 15.5h5" />
    </>
  ),
  chevron: (
    <>
      <path d="m6 9 6 6 6-6" />
    </>
  ),
  check: (
    <>
      <path d="m5 12.6 4.4 4.4L19 7.4" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14M5 12h14" />
    </>
  ),
  folderPlus: (
    <>
      <path d="M3.5 7.3a2 2 0 0 1 2-2h3.4l2 2.2h7.6a2 2 0 0 1 2 2v7.2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <path d="M12 11v4M10 13h4" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7" />
      <path d="m6.6 7 .8 11.8a1.7 1.7 0 0 0 1.7 1.7h5.8a1.7 1.7 0 0 0 1.7-1.7L17.4 7" />
      <path d="M10 11v5.5M14 11v5.5" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6.2a1.7 1.7 0 0 0-1.7-1.7H6.2a1.7 1.7 0 0 0-1.7 1.7v7.6a1.7 1.7 0 0 0 1.7 1.7h2.3" />
    </>
  ),
  close: (
    <>
      <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
  outline: (
    <>
      <path d="M4 6.5h3M4 12h3M4 17.5h3" />
      <path d="M10 6.5h10M10 12h8M10 17.5h6" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.5v11" />
      <path d="m7.5 10 4.5 4.5 4.5-4.5" />
      <path d="M4.5 17.5v2A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
    </>
  ),
  printer: (
    <>
      <path d="M7 8V3.5h10V8" />
      <rect x="3.5" y="8" width="17" height="9" rx="2" />
      <path d="M7 14h10v6.5H7z" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m4.5 17 4.5-4 3.5 3 3-2.5 4 3.5" />
    </>
  ),
  ai: (
    <>
      <path d="M11 3.6 12.7 8l4.4 1.7-4.4 1.7L11 15.8 9.3 11.4 4.9 9.7 9.3 8Z" />
      <path d="m18 14.4.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9Z" />
    </>
  ),
};

const Icon = ({ name, size = 15 }: { name: string; size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {ICON_PATHS[name] ?? ICON_PATHS.edit}
  </svg>
);

// ---------------------------------------------------------------------------
// Markdown 渲染（预览）
// ---------------------------------------------------------------------------

const URL_SPLIT_RE = /(https?:\/\/[^\s<>()]+)/g;

const renderTextWithBreaks = (text: string, key: string): ReactNode[] => {
  const parts = text.split(URL_SPLIT_RE);
  return parts.map((part, i) => {
    if (!part) {
      return null;
    }
    if (/^https?:\/\//.test(part)) {
      return (
        <a
          key={`${key}-u${i}`}
          href={part}
          target="_blank"
          rel="noreferrer noopener"
        >
          {part}
        </a>
      );
    }
    const lines = part.split("\n");
    return (
      <Fragment key={`${key}-s${i}`}>
        {lines.map((ln, j) => (
          <Fragment key={`${key}-l${i}-${j}`}>
            {j > 0 && <br />}
            {ln}
          </Fragment>
        ))}
      </Fragment>
    );
  });
};

const renderInline = (tokens: InlineToken[], keyPrefix: string): ReactNode[] =>
  tokens.map((t, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (t.type) {
      case "strong":
        return (
          <strong key={key}>
            {renderInline(NB.parseInline(t.text), key)}
          </strong>
        );
      case "em":
        return (
          <em key={key}>{renderInline(NB.parseInline(t.text), key)}</em>
        );
      case "del":
        return (
          <del key={key}>{renderInline(NB.parseInline(t.text), key)}</del>
        );
      case "code":
        return (
          <code key={key} className="nbm-inline-code">
            {t.text}
          </code>
        );
      case "link":
        return (
          <a key={key} href={t.href} target="_blank" rel="noreferrer noopener">
            {t.text}
          </a>
        );
      default:
        return <Fragment key={key}>{renderTextWithBreaks(t.text, key)}</Fragment>;
    }
  });

type ToggleTodo = (line: number, checked: boolean) => void;

const renderListItems = (
  items: ListItemNode[],
  keyPrefix: string,
  onToggleTodo: ToggleTodo,
): ReactNode => {
  // 同一层里连续的有序 / 无序项各自成组，混排时也能正确渲染
  const groups: { ordered: boolean; items: ListItemNode[] }[] = [];
  for (const it of items) {
    const last = groups[groups.length - 1];
    if (last && last.ordered === it.ordered) {
      last.items.push(it);
    } else {
      groups.push({ ordered: it.ordered, items: [it] });
    }
  }
  return groups.map((g, gi) => {
    const Tag = g.ordered ? "ol" : "ul";
    const hasTask = g.items.some((x) => x.checked !== null);
    return (
      <Tag
        key={`${keyPrefix}-g${gi}`}
        className={`nbm-list${g.ordered ? " nbm-list--ol" : ""}${
          hasTask ? " nbm-list--task" : ""
        }`}
      >
        {g.items.map((it) => renderListItem(it, keyPrefix, onToggleTodo))}
      </Tag>
    );
  });
};

const renderListItem = (
  it: ListItemNode,
  keyPrefix: string,
  onToggleTodo: ToggleTodo,
): ReactNode => {
  const children =
    it.children.length > 0
      ? renderListItems(it.children, `${keyPrefix}-${it.id}-c`, onToggleTodo)
      : null;
  if (it.checked !== null) {
    const checked = it.checked;
    return (
      <li
        key={`${keyPrefix}-${it.id}`}
        className={`nbm-li nbm-li--task${checked ? " is-done" : ""}`}
        data-line={it.line}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-label={checked ? "标记为未完成" : "标记为已完成"}
          className={`nbm-check${checked ? " is-checked" : ""}`}
          data-testid="nbm-todo"
          data-line={it.line}
          data-checked={checked ? "true" : "false"}
          title={checked ? "标记为未完成" : "标记为已完成"}
          onClick={() => onToggleTodo(it.line, !checked)}
        >
          {checked && <Icon name="check" size={12} />}
        </button>
        <span className="nbm-li__text">
          {renderInline(NB.parseInline(it.text), `${keyPrefix}-${it.id}-t`)}
        </span>
        {children}
      </li>
    );
  }
  return (
    <li key={`${keyPrefix}-${it.id}`} className="nbm-li" data-line={it.line}>
      <span className="nbm-li__text">
        {renderInline(NB.parseInline(it.text), `${keyPrefix}-${it.id}-t`)}
      </span>
      {children}
    </li>
  );
};

const renderQuote = (lines: string[], key: string): ReactNode => {
  const paras: string[][] = [];
  let cur: string[] = [];
  for (const l of lines) {
    if (!l.trim()) {
      if (cur.length) {
        paras.push(cur);
        cur = [];
      }
    } else {
      cur.push(l);
    }
  }
  if (cur.length) {
    paras.push(cur);
  }
  if (!paras.length) {
    paras.push([""]);
  }
  return paras.map((p, i) => (
    <p key={`${key}-p${i}`}>
      {p.map((ln, j) => (
        <Fragment key={j}>
          {j > 0 && <br />}
          {renderInline(NB.parseInline(ln), `${key}-${i}-${j}`)}
        </Fragment>
      ))}
    </p>
  ));
};

const MarkdownPreview = ({
  markdown,
  onToggleTodo,
  onApplyTemplate,
}: {
  markdown: string;
  onToggleTodo: ToggleTodo;
  onApplyTemplate: (tpl: NoteTemplate) => void;
}) => {
  const blocks = useMemo(() => NB.parseMarkdown(markdown), [markdown]);
  if (!markdown.trim()) {
    return (
      <div className="nbm-empty" data-testid="nbm-empty">
        <div className="nbm-empty__icon">
          <Icon name="note" size={26} />
        </div>
        <h3 className="nbm-empty__title">开始记点什么</h3>
        <p className="nbm-empty__desc">
          在编辑视图里写 Markdown，切到预览就能看到排版效果；也可以先选一个笔记模板：
        </p>
        <div className="nbm-empty__cards">
          {NB.NOTE_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className="nbm-tplcard"
              data-testid={`nbm-tpl-${tpl.id}`}
              onClick={() => onApplyTemplate(tpl)}
            >
              <span className="nbm-tplcard__label">{tpl.label}</span>
              <span className="nbm-tplcard__hint">{tpl.hint}</span>
            </button>
          ))}
        </div>
        <ul className="nbm-empty__tips">
          <li>
            <code>#</code> 标题 · <code>**加粗**</code> · <code>*斜体*</code> ·{" "}
            <code>`代码`</code> · <code>[链接](https://…)</code>
          </li>
          <li>
            <code>- 列表</code> · <code>1. 编号</code> · <code>- [ ] 待办</code>
            （预览里可直接点复选框勾选）
          </li>
          <li>
            <code>&gt; 引用</code> · <code>```</code> 代码块 · <code>---</code>{" "}
            分割线 · 工具栏 😀 可插入 Emoji
          </li>
        </ul>
      </div>
    );
  }
  return (
    <div className="nbm-preview" data-testid="nbm-preview">
      {blocks.map((b, idx) => {
        switch (b.type) {
          case "heading": {
            const level = Math.min(4, Math.max(1, b.level));
            const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4";
            return (
              <Tag
                key={`b${idx}`}
                className={`nbm-h nbm-h${level}`}
                data-line={b.line}
              >
                {renderInline(NB.parseInline(b.text), `h${idx}`)}
              </Tag>
            );
          }
          case "paragraph":
            return (
              <p key={`b${idx}`} className="nbm-p" data-line={b.line}>
                {renderInline(NB.parseInline(b.text), `p${idx}`)}
              </p>
            );
          case "list":
            return (
              <Fragment key={`b${idx}`}>
                {renderListItems(b.items, `l${idx}`, onToggleTodo)}
              </Fragment>
            );
          case "quote":
            return (
              <blockquote key={`b${idx}`} className="nbm-quote" data-line={b.line}>
                {renderQuote(b.lines, `q${idx}`)}
              </blockquote>
            );
          case "code":
            return (
              <pre key={`b${idx}`} className="nbm-code" data-line={b.line}>
                {b.lang && <span className="nbm-code__lang">{b.lang}</span>}
                <code data-testid="nbm-code-highlight">
                  {tokenizeCode(b.code, b.lang).map((t, ti) =>
                    t.cls ? (
                      <span key={ti} className={`nbm-tok nbm-tok--${t.cls}`}>
                        {t.text}
                      </span>
                    ) : (
                      <Fragment key={ti}>{t.text}</Fragment>
                    ),
                  )}
                </code>
              </pre>
            );
          case "hr":
            return <hr key={`b${idx}`} className="nbm-hr" data-line={b.line} />;
          default:
            return null;
        }
      })}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 纯文本编辑辅助（工具栏 / 快捷键）
// ---------------------------------------------------------------------------

interface EditResult {
  value: string;
  selStart: number;
  selEnd: number;
}

const HEADING_RE = /^(\s*)#{1,6}\s+/;
const QUOTE_RE = /^(\s*)>\s?/;
const LIST_MARKER_RE =
  /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d{1,9}[.)]\s+)/;

const lineRange = (value: string, start: number, end: number) => {
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  let endPos = end;
  if (endPos > start && value[endPos - 1] === "\n") {
    endPos -= 1;
  }
  let lineEnd = value.indexOf("\n", endPos);
  if (lineEnd === -1) {
    lineEnd = value.length;
  }
  return { lineStart, lineEnd, block: value.slice(lineStart, lineEnd) };
};

const resultForBlock = (
  value: string,
  lineStart: number,
  lineEnd: number,
  newBlock: string,
): EditResult => ({
  value: value.slice(0, lineStart) + newBlock + value.slice(lineEnd),
  selStart: lineStart,
  selEnd: lineStart + newBlock.length,
});

const toggleHeading = (
  value: string,
  start: number,
  end: number,
  level: number,
): EditResult => {
  const { lineStart, lineEnd, block } = lineRange(value, start, end);
  const lines = block.split("\n");
  const nonEmpty = lines.filter((l) => l.trim());
  const targetRe = new RegExp(`^\\s*#{${level}}\\s+`);
  const target = `${"#".repeat(level)} `;
  const allTarget = nonEmpty.length > 0 && nonEmpty.every((l) => targetRe.test(l));
  const next = lines.map((l) => {
    if (!l.trim()) {
      return l;
    }
    const stripped = l.replace(HEADING_RE, "$1");
    return allTarget ? stripped : stripped.replace(/^(\s*)/, `$1${target}`);
  });
  return resultForBlock(value, lineStart, lineEnd, next.join("\n"));
};

type PrefixKind = "ul" | "ol" | "todo" | "quote";

const togglePrefix = (
  value: string,
  start: number,
  end: number,
  kind: PrefixKind,
): EditResult => {
  const { lineStart, lineEnd, block } = lineRange(value, start, end);
  const lines = block.split("\n");
  const nonEmpty = lines.filter((l) => l.trim());
  const test = (l: string): boolean => {
    switch (kind) {
      case "ul":
        return /^\s*[-*+]\s+(?!\[[ xX]\]\s)/.test(l);
      case "ol":
        return /^\s*\d{1,9}[.)]\s+/.test(l);
      case "todo":
        return /^\s*[-*+]\s+\[[ xX]\]\s+/.test(l);
      case "quote":
        return /^\s*>\s?/.test(l);
    }
  };
  const all = nonEmpty.length > 0 && nonEmpty.every(test);
  let n = 1;
  const next = lines.map((l) => {
    if (!l.trim()) {
      return l;
    }
    if (all) {
      if (kind === "quote") {
        return l.replace(QUOTE_RE, "$1");
      }
      return l.replace(LIST_MARKER_RE, "$1");
    }
    const indent = (/^(\s*)/.exec(l) || ["", ""])[1];
    if (kind === "quote") {
      return `${indent}> ${l.slice(indent.length)}`;
    }
    const stripped = l.replace(LIST_MARKER_RE, "$1");
    const body = stripped.slice((/^(\s*)/.exec(stripped) || ["", ""])[1].length);
    if (kind === "ul") {
      return `${indent}- ${body}`;
    }
    if (kind === "todo") {
      return `${indent}- [ ] ${body}`;
    }
    return `${indent}${n++}. ${body}`;
  });
  return resultForBlock(value, lineStart, lineEnd, next.join("\n"));
};

const wrapInline = (
  value: string,
  start: number,
  end: number,
  before: string,
  after: string,
  placeholder: string,
): EditResult => {
  const sel = value.slice(start, end);
  const inner = sel || placeholder;
  const next = value.slice(0, start) + before + inner + after + value.slice(end);
  return {
    value: next,
    selStart: start + before.length,
    selEnd: start + before.length + inner.length,
  };
};

const wrapCodeBlock = (
  value: string,
  start: number,
  end: number,
): EditResult => {
  const sel = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = before && !before.endsWith("\n") ? "\n" : "";
  if (sel) {
    const trail = after && !after.startsWith("\n") ? "\n" : "";
    const ins = `${lead}\`\`\`\n${sel}\n\`\`\``;
    return {
      value: before + ins + trail + after,
      selStart: start + lead.length + 4,
      selEnd: start + lead.length + 4 + sel.length,
    };
  }
  const ins = `${lead}\`\`\`\n\n\`\`\``;
  const pos = start + lead.length + 4;
  return { value: before + ins + after, selStart: pos, selEnd: pos };
};

const insertHr = (value: string, start: number, end: number): EditResult => {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = before && !before.endsWith("\n") ? "\n" : "";
  const tail = !after ? "\n" : after.startsWith("\n") ? "\n" : "\n\n";
  const ins = `${lead}---${tail}`;
  const pos = start + lead.length + 4;
  return { value: before + ins + after, selStart: pos, selEnd: pos };
};

// ---------------------------------------------------------------------------
// 视图偏好（编辑 / 预览 —— 不再提供分栏视图）
// ---------------------------------------------------------------------------

const VIEW_KEY = "infinite-whiteboard:notebook-view";
type NoteView = "edit" | "preview";

const loadInitialView = (): NoteView => {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === "edit" || saved === "preview") {
      return saved;
    }
    // 旧版本可能存过 "split"（分栏），统一回落到编辑视图
  } catch {
    // ignore
  }
  return "edit";
};

const OUTLINE_KEY = "infinite-whiteboard:notebook-outline";
const AI_OPEN_KEY = "infinite-whiteboard:notebook-ai-open";

const loadAiOpenPref = (): boolean => {
  try {
    return localStorage.getItem(AI_OPEN_KEY) === "1";
  } catch {
    return false;
  }
};

const FONT_STEP_KEY = "infinite-whiteboard:notebook-font-step";
const FONT_STEP_MIN = -2;
const FONT_STEP_MAX = 3;

const loadOutlinePref = (): boolean => {
  try {
    return localStorage.getItem(OUTLINE_KEY) !== "0";
  } catch {
    return true;
  }
};

const loadFontStep = (): number => {
  try {
    const raw = Number(localStorage.getItem(FONT_STEP_KEY));
    if (Number.isFinite(raw)) {
      return Math.max(FONT_STEP_MIN, Math.min(FONT_STEP_MAX, Math.round(raw)));
    }
  } catch {
    // ignore
  }
  return 0;
};

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
const formatClock = (ts: number): string => {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/** 顶部保存状态（订阅全局白板状态，单独成组件避免整篇笔记频繁重渲染） */
const NoteSaveStatus = () => {
  const st = useWhiteboard();
  let label = "本地草稿";
  let status = "local";
  if (st.saving) {
    label = "保存中…";
    status = "saving";
  } else if (st.saveError) {
    label = "保存失败";
    status = "error";
  } else if (st.dirty) {
    label = "有未保存更改";
    status = "dirty";
  } else if (st.savedAt) {
    label = `已保存 ${formatClock(st.savedAt)}`;
    status = "saved";
  }
  return (
    <span
      className={`nbm-save nbm-save--${status}`}
      data-testid="nbm-save-status"
      data-status={status}
      title="云端保存状态"
    >
      <span className="nbm-save__dot" aria-hidden="true" />
      {label}
    </span>
  );
};

// ---------------------------------------------------------------------------
// 工具栏按钮
// ---------------------------------------------------------------------------

const ToolBtn = ({
  testid,
  title,
  icon,
  glyph,
  label,
  wide,
  active,
  disabled,
  onClick,
}: {
  testid: string;
  title: string;
  icon?: string;
  glyph?: string;
  label?: string;
  wide?: boolean;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    className={`nbm-tool${wide || label ? " nbm-tool--wide" : ""}${
      active ? " is-active" : ""
    }`}
    data-testid={testid}
    title={title}
    aria-label={title}
    aria-pressed={wide ? !!active : undefined}
    disabled={disabled}
    onMouseDown={(e) => e.preventDefault()}
    onClick={onClick}
  >
    {glyph ? (
      <span className="nbm-tool__glyph">{glyph}</span>
    ) : (
      <Icon name={icon || "edit"} />
    )}
    {label && <span className="nbm-tool__label">{label}</span>}
  </button>
);

// ---------------------------------------------------------------------------
// 笔记本主组件
// ---------------------------------------------------------------------------

const COMMIT_DELAY = 180;

type RenameTarget = { kind: "note" | "folder"; id: string };

type EmojiTarget =
  | { kind: "insert" }
  | { kind: "note-icon"; noteId: string }
  | { kind: "folder-icon"; folderId: string };

type ConfirmDelete = { kind: "note" | "folder"; id: string; title: string };

// Emoji 选择器在页面里的占位（含内边距与边框），用于贴边时收敛位置
const EMOJI_W = 354;
const EMOJI_H = 340;

const NotebookMode = ({
  pageId,
  raw,
}: {
  pageId: string;
  raw: NotebookData | undefined;
}) => {
  const [initial] = useState<NotebookData>(
    () => NB.normalizeNotebook(raw) ?? NB.createNotebook(),
  );
  const [data, setDataState] = useState<NotebookData>(initial);
  const [view, setViewState] = useState<NoteView>(loadInitialView);
  const [tplOpen, setTplOpen] = useState(false);
  const [emojiTarget, setEmojiTarget] = useState<EmojiTarget | null>(null);
  const [emojiAnchor, setEmojiAnchor] = useState<{ left: number; top: number } | null>(
    null,
  );
  const [emojiGroup, setEmojiGroup] = useState<string>(DEFAULT_EMOJI_GROUP);
  const [rename, setRename] = useState<RenameTarget | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDel, setConfirmDel] = useState<ConfirmDelete | null>(null);

  // 阅读 / 写作体验：大纲、查找替换、字号
  const [outlineOpen, setOutlineOpen] = useState<boolean>(loadOutlinePref);
  const [outlineActive, setOutlineActive] = useState<number>(-1);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [findCount, setFindCount] = useState<{ index: number; total: number }>({
    index: 0,
    total: 0,
  });
  const [fontStep, setFontStep] = useState<number>(loadFontStep);
  // AI 写作面板（文生笔记 / 续写 / 润色 / 扩写 / 总结 / 翻译）
  const [aiOpen, setAiOpen] = useState<boolean>(loadAiOpenPref);
  const [aiFocusToken, setAiFocusToken] = useState(0);
  const setAiOpenPersist = (next: boolean) => {
    setAiOpen(next);
    try {
      localStorage.setItem(AI_OPEN_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const rootRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const previewPaneRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const tplMenuRef = useRef<HTMLDivElement>(null);
  const emojiPopRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameValueRef = useRef("");
  const renameRef = useRef<RenameTarget | null>(null);
  const emojiTargetRef = useRef<EmojiTarget | null>(null);
  const emojiTriggerRef = useRef<HTMLElement | null>(null);
  const pageIdRef = useRef(pageId);
  pageIdRef.current = pageId;

  const dataRef = useRef<NotebookData>(initial);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const viewRef = useRef<NoteView>(view);
  viewRef.current = view;
  const outlineItemsRef = useRef<ReturnType<typeof extractOutline>>([]);
  const focusHandlerRef = useRef<() => void>(() => {});
  const actionHandlerRef = useRef<(action: NotebookAction) => void>(() => {});
  const openFindRef = useRef<() => void>(() => {});

  const commitNow = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) {
      return;
    }
    dirtyRef.current = false;
    WB.setPageNotebook(pageIdRef.current, NB.cloneNotebook(dataRef.current));
  }, []);

  const scheduleCommit = useCallback(() => {
    dirtyRef.current = true;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      commitNow();
    }, COMMIT_DELAY);
  }, [commitNow]);

  const updateData = (
    next: NotebookData,
    opts?: { immediate?: boolean },
  ) => {
    dataRef.current = next;
    setDataState(next);
    if (opts?.immediate) {
      dirtyRef.current = true;
      commitNow();
    } else {
      scheduleCommit();
    }
  };

  const patchNote = (
    noteId: string,
    patch: Partial<NotebookNote>,
    immediate = false,
  ) => {
    const cur = dataRef.current;
    if (!cur.notes.some((n) => n.id === noteId)) {
      return;
    }
    updateData(
      {
        ...cur,
        notes: cur.notes.map((n) => (n.id === noteId ? { ...n, ...patch } : n)),
      },
      { immediate },
    );
  };

  const patchActive = (patch: Partial<NotebookNote>, immediate = false) => {
    const cur = dataRef.current;
    const note = NB.findActiveNote(cur);
    if (!note) {
      return;
    }
    patchNote(note.id, patch, immediate);
  };

  // 切换模式 / 切页卸载、关闭或刷新页面之前，把还没落库的修改冲刷进 store
  useEffect(() => {
    const flush = () => commitNow();
    window.addEventListener("beforeunload", flush, true);
    window.addEventListener("pagehide", flush, true);
    return () => {
      window.removeEventListener("beforeunload", flush, true);
      window.removeEventListener("pagehide", flush, true);
      commitNow();
    };
  }, [commitNow]);

  // 模板菜单：点击外部或按 Esc 关闭
  useEffect(() => {
    if (!tplOpen) {
      return;
    }
    const onDown = (e: PointerEvent) => {
      if (tplMenuRef.current && !tplMenuRef.current.contains(e.target as Node)) {
        setTplOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setTplOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [tplOpen]);

  // 内联重命名：输入框出现后聚焦并全选
  useEffect(() => {
    if (!rename) {
      return;
    }
    const el = renameInputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, [rename]);

  // Emoji 选择器：点击外部或按 Esc 关闭
  useEffect(() => {
    if (!emojiTarget) {
      return;
    }
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t && emojiPopRef.current && emojiPopRef.current.contains(t as Node)) {
        return;
      }
      if (t && t.closest && t.closest("[data-emoji-anchor]")) {
        return;
      }
      emojiTargetRef.current = null;
      emojiTriggerRef.current = null;
      setEmojiTarget(null);
      setEmojiAnchor(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        emojiTargetRef.current = null;
        emojiTriggerRef.current = null;
        setEmojiTarget(null);
        setEmojiAnchor(null);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [emojiTarget]);

  const setView = (next: NoteView) => {
    setViewState(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // ignore
    }
  };

  // ---------------------------------------------------------------- 文档树操作

  const selectNote = (noteId: string) => {
    const cur = dataRef.current;
    if (cur.activeNoteId === noteId && cur.notes.some((n) => n.id === noteId)) {
      return;
    }
    if (!cur.notes.some((n) => n.id === noteId)) {
      return;
    }
    setTplOpen(false);
    updateData({ ...cur, activeNoteId: noteId }, { immediate: true });
  };

  const addNote = (folderId?: string | null) => {
    const cur = dataRef.current;
    if (cur.notes.length >= NB.MAX_NOTES) {
      return;
    }
    let target: string | null;
    if (folderId !== undefined) {
      target = folderId;
    } else {
      const curNote = NB.findActiveNote(cur);
      target = curNote ? curNote.folderId : cur.folders[0]?.id ?? null;
    }
    if (target && !cur.folders.some((f) => f.id === target)) {
      target = null;
    }
    const note = NB.createNote(target);
    const folders = target
      ? cur.folders.map((f) =>
          f.id === target && f.collapsed ? { ...f, collapsed: false } : f,
        )
      : cur.folders;
    setTplOpen(false);
    updateData(
      { ...cur, folders, notes: [...cur.notes, note], activeNoteId: note.id },
      { immediate: true },
    );
    window.requestAnimationFrame(() => {
      const el = titleRef.current;
      if (el) {
        el.focus();
      }
    });
  };

  const addFolder = () => {
    const cur = dataRef.current;
    if (cur.folders.length >= NB.MAX_FOLDERS) {
      return;
    }
    const folder = NB.createFolder();
    updateData({ ...cur, folders: [...cur.folders, folder] });
    startRename("folder", folder.id);
  };

  const toggleFolder = (folderId: string) => {
    const cur = dataRef.current;
    updateData({
      ...cur,
      folders: cur.folders.map((f) =>
        f.id === folderId ? { ...f, collapsed: !f.collapsed } : f,
      ),
    });
  };

  const startRename = (kind: "note" | "folder", id: string) => {
    const cur = dataRef.current;
    let value = "";
    if (kind === "note") {
      const note = cur.notes.find((n) => n.id === id);
      if (!note) {
        return;
      }
      value = note.title;
    } else {
      const folder = cur.folders.find((f) => f.id === id);
      if (!folder) {
        return;
      }
      value = folder.title;
    }
    renameValueRef.current = value;
    renameRef.current = { kind, id };
    setRenameValue(value);
    setRename({ kind, id });
  };

  const cancelRename = () => {
    renameRef.current = null;
    setRename(null);
  };

  const commitRename = () => {
    const r = renameRef.current;
    if (!r) {
      return;
    }
    renameRef.current = null;
    setRename(null);
    const value = renameValueRef.current.trim().slice(0, NB.MAX_NOTE_TITLE);
    const cur = dataRef.current;
    if (r.kind === "note") {
      const note = cur.notes.find((n) => n.id === r.id);
      if (!note || note.title === value) {
        return;
      }
      patchNote(r.id, { title: value }, true);
    } else {
      const folder = cur.folders.find((f) => f.id === r.id);
      if (!folder) {
        return;
      }
      const title = value || "未命名分组";
      if (folder.title === title) {
        return;
      }
      updateData(
        {
          ...cur,
          folders: cur.folders.map((f) =>
            f.id === r.id ? { ...f, title } : f,
          ),
        },
        { immediate: true },
      );
    }
  };

  const duplicateNote = (noteId: string) => {
    const cur = dataRef.current;
    if (cur.notes.length >= NB.MAX_NOTES) {
      return;
    }
    const idx = cur.notes.findIndex((n) => n.id === noteId);
    if (idx === -1) {
      return;
    }
    const src = cur.notes[idx];
    const copy: NotebookNote = {
      ...src,
      id: NB.newId("n"),
      title: (src.title.trim() ? `${src.title} 副本` : "未命名笔记").slice(
        0,
        NB.MAX_NOTE_TITLE,
      ),
    };
    const notes = [...cur.notes.slice(0, idx + 1), copy, ...cur.notes.slice(idx + 1)];
    setTplOpen(false);
    updateData({ ...cur, notes, activeNoteId: copy.id }, { immediate: true });
  };

  const askDelete = (kind: "note" | "folder", id: string, title: string) => {
    setTplOpen(false);
    setConfirmDel({ kind, id, title: title || (kind === "note" ? "未命名笔记" : "未命名分组") });
  };

  const doDelete = () => {
    const c = confirmDel;
    if (!c) {
      return;
    }
    setConfirmDel(null);
    const cur = dataRef.current;
    if (renameRef.current && renameRef.current.id === c.id) {
      cancelRename();
    }
    if (c.kind === "note") {
      const idx = cur.notes.findIndex((n) => n.id === c.id);
      const notes = cur.notes.filter((n) => n.id !== c.id);
      let activeNoteId = cur.activeNoteId;
      if (activeNoteId === c.id || !notes.some((n) => n.id === activeNoteId)) {
        activeNoteId = notes[Math.min(Math.max(idx, 0), notes.length - 1)]?.id ?? null;
      }
      updateData({ ...cur, notes, activeNoteId }, { immediate: true });
    } else {
      // 删除分组：分组里的笔记保留，移到列表顶层（未分组）
      const folders = cur.folders.filter((f) => f.id !== c.id);
      const notes = cur.notes.map((n) =>
        n.folderId === c.id ? { ...n, folderId: null } : n,
      );
      updateData({ ...cur, folders, notes }, { immediate: true });
    }
  };

  // ---------------------------------------------------------------- Emoji

  const closeEmoji = () => {
    emojiTargetRef.current = null;
    emojiTriggerRef.current = null;
    setEmojiTarget(null);
    setEmojiAnchor(null);
  };

  const openEmoji = (target: EmojiTarget, el: HTMLElement) => {
    if (emojiTargetRef.current && emojiTriggerRef.current === el) {
      closeEmoji();
      return;
    }
    const host = mainRef.current ?? rootRef.current;
    if (!host) {
      return;
    }
    // 选择器渲染在右侧主区（.nbm-main，position: relative）里，坐标以主区为基准
    const rr = host.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    let left = er.left - rr.left;
    let top = er.bottom - rr.top + 8;
    if (target.kind !== "insert") {
      // 侧栏 / 标题旁的图标按钮：优先放到按钮右侧
      left = er.right - rr.left + 8;
      top = er.top - rr.top;
    }
    left = Math.max(8, Math.min(left, Math.max(8, rr.width - EMOJI_W - 8)));
    top = Math.max(8, Math.min(top, Math.max(8, rr.height - EMOJI_H - 8)));
    emojiTargetRef.current = target;
    emojiTriggerRef.current = el;
    setEmojiGroup(DEFAULT_EMOJI_GROUP);
    setEmojiAnchor({ left, top });
    setEmojiTarget(target);
  };

  const applyEdit = (nextValue: string, selStart: number, selEnd = selStart) => {
    patchActive({ markdown: nextValue });
    window.requestAnimationFrame(() => {
      const ta = taRef.current;
      if (ta) {
        ta.focus();
        try {
          ta.setSelectionRange(selStart, selEnd);
        } catch {
          // ignore
        }
      }
    });
  };

  const insertEmojiAtCursor = (emoji: string) => {
    const cur = NB.findActiveNote(dataRef.current);
    if (!cur) {
      return;
    }
    const value = cur.markdown;
    const ta = taRef.current;
    let s = ta ? ta.selectionStart ?? value.length : value.length;
    let e = ta ? ta.selectionEnd ?? value.length : value.length;
    if (
      !ta ||
      (document.activeElement !== ta && s === 0 && e === 0 && value.length > 0)
    ) {
      // 还没点进编辑框时，Emoji 默认插到文末
      s = e = value.length;
    }
    const next = value.slice(0, s) + emoji + value.slice(e);
    applyEdit(next, s + emoji.length, s + emoji.length);
  };

  const pickEmoji = (emoji: string) => {
    const t = emojiTargetRef.current;
    if (!t) {
      return;
    }
    if (t.kind === "insert") {
      closeEmoji();
      insertEmojiAtCursor(emoji);
      return;
    }
    if (t.kind === "note-icon") {
      patchNote(t.noteId, { emoji }, true);
    } else {
      const cur = dataRef.current;
      updateData(
        {
          ...cur,
          folders: cur.folders.map((f) =>
            f.id === t.folderId ? { ...f, emoji } : f,
          ),
        },
        { immediate: true },
      );
    }
    closeEmoji();
  };

  // ---------------------------------------------------------------- 笔记编辑操作

  const toggleTodo = (lineIndex: number, checked: boolean) => {
    const cur = NB.findActiveNote(dataRef.current);
    if (!cur) {
      return;
    }
    const next = NB.setTodoChecked(cur.markdown, lineIndex, checked);
    if (next === cur.markdown) {
      return;
    }
    patchActive({ markdown: next }, true);
  };

  const applyTemplate = (tpl: NoteTemplate) => {
    setTplOpen(false);
    const curData = dataRef.current;
    const note = NB.findActiveNote(curData);
    if (!note) {
      return;
    }
    if (!note.markdown.trim()) {
      const nextTitle = note.title.trim() ? note.title : tpl.title;
      const nextEmoji =
        note.emoji === NB.DEFAULT_NOTE_EMOJI ? tpl.emoji : note.emoji;
      patchActive(
        { title: nextTitle, markdown: tpl.markdown, emoji: nextEmoji },
        true,
      );
      window.requestAnimationFrame(() => {
        const ta = taRef.current;
        if (ta) {
          ta.focus();
          const pos = tpl.markdown.length;
          try {
            ta.setSelectionRange(pos, pos);
          } catch {
            // ignore
          }
        }
      });
      return;
    }
    const ta = taRef.current;
    const base = note.markdown;
    const s = ta && view !== "preview" ? ta.selectionStart : base.length;
    const e = ta && view !== "preview" ? ta.selectionEnd : base.length;
    const before = base.slice(0, s);
    const after = base.slice(e);
    const lead =
      before && !before.endsWith("\n\n")
        ? before.endsWith("\n")
          ? "\n"
          : "\n\n"
        : "";
    const trail = !after ? "\n" : after.startsWith("\n") ? "\n" : "\n\n";
    const ins = `${lead}${tpl.markdown.replace(/\n+$/, "")}${trail}`;
    const next = before + ins + after;
    applyEdit(next, s + ins.length, s + ins.length);
  };

  const runTool = (id: string) => {
    const ta = taRef.current;
    if (!ta) {
      return;
    }
    const note = NB.findActiveNote(dataRef.current);
    if (!note) {
      return;
    }
    const value = note.markdown;
    let s = ta.selectionStart ?? value.length;
    let e = ta.selectionEnd ?? value.length;
    if (document.activeElement !== ta && s === 0 && e === 0 && value.length > 0) {
      // 还没点进编辑框时，工具栏按钮默认作用在文末
      s = e = value.length;
    }
    let r: EditResult | null = null;
    switch (id) {
      case "h1":
        r = toggleHeading(value, s, e, 1);
        break;
      case "h2":
        r = toggleHeading(value, s, e, 2);
        break;
      case "h3":
        r = toggleHeading(value, s, e, 3);
        break;
      case "bold":
        r = wrapInline(value, s, e, "**", "**", "加粗文字");
        break;
      case "italic":
        r = wrapInline(value, s, e, "*", "*", "斜体文字");
        break;
      case "strike":
        r = wrapInline(value, s, e, "~~", "~~", "删除线文字");
        break;
      case "code":
        r = wrapInline(value, s, e, "`", "`", "代码");
        break;
      case "ul":
        r = togglePrefix(value, s, e, "ul");
        break;
      case "ol":
        r = togglePrefix(value, s, e, "ol");
        break;
      case "todo":
        r = togglePrefix(value, s, e, "todo");
        break;
      case "quote":
        r = togglePrefix(value, s, e, "quote");
        break;
      case "codeblock":
        r = wrapCodeBlock(value, s, e);
        break;
      case "hr":
        r = insertHr(value, s, e);
        break;
      default:
        break;
    }
    if (r && r.value !== value) {
      applyEdit(r.value, r.selStart, r.selEnd);
    }
  };

  const onEditorKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "b") {
        e.preventDefault();
        runTool("bold");
        return;
      }
      if (k === "i") {
        e.preventDefault();
        runTool("italic");
        return;
      }
      if (k === "s") {
        // 先把最新文字落库，再交给全局 Ctrl+S 去保存
        commitNow();
        return;
      }
      return;
    }
    if (e.key === "Tab" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      const { selectionStart: s, selectionEnd: en, value } = ta;
      const next = value.slice(0, s) + "  " + value.slice(en);
      applyEdit(next, s + 2, s + 2);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      const { selectionStart: s, selectionEnd: en, value } = ta;
      if (s !== en) {
        return;
      }
      const lineStart = value.lastIndexOf("\n", s - 1) + 1;
      let lineEnd = value.indexOf("\n", s);
      if (lineEnd === -1) {
        lineEnd = value.length;
      }
      if (s !== lineEnd) {
        return;
      }
      const line = value.slice(lineStart, lineEnd);
      const insAt = (text: string) => {
        // 阻止浏览器默认换行：由下面按列表 / 待办 / 引用规则接管 Enter
        e.preventDefault();
        const next = value.slice(0, s) + text + value.slice(s);
        const pos = s + text.length;
        applyEdit(next, pos, pos);
      };
      const exitMarker = (indent: string) => {
        e.preventDefault();
        const next = value.slice(0, lineStart) + indent + value.slice(s);
        applyEdit(next, lineStart + indent.length, lineStart + indent.length);
      };
      // 待办项：续写 "- [ ] "，空项回车退出列表
      let m = /^(\s*)([-*+])\s+\[[ xX]\](?:\s(.*))?$/.exec(line);
      if (m) {
        if (!(m[3] || "").trim()) {
          exitMarker(m[1]);
        } else {
          insAt(`\n${m[1]}${m[2]} [ ] `);
        }
        return;
      }
      // 有序列表：序号 +1
      m = /^(\s*)(\d{1,9})([.)])\s+(.*)$/.exec(line);
      if (m) {
        if (!m[4].trim()) {
          exitMarker(m[1]);
        } else {
          insAt(`\n${m[1]}${Number(m[2]) + 1}${m[3]} `);
        }
        return;
      }
      // 无序列表
      m = /^(\s*)([-*+])\s+(.*)$/.exec(line);
      if (m) {
        if (!m[3].trim()) {
          exitMarker(m[1]);
        } else {
          insAt(`\n${m[1]}${m[2]} `);
        }
        return;
      }
      // 引用
      m = /^(\s*)>\s?(.*)$/.exec(line);
      if (m) {
        if (!m[2].trim()) {
          exitMarker(m[1]);
        } else {
          insAt(`\n${m[1]}> `);
        }
        return;
      }
    }
  };

  const onTitleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const ta = taRef.current;
      if (ta) {
        ta.focus();
        try {
          ta.setSelectionRange(0, 0);
        } catch {
          // ignore
        }
      }
    }
  };

  const onRenameKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitRename();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancelRename();
    }
  };

  // ---------------------------------------------------------------- 大纲 / 查找替换 / 字号 / 导出

  const persistFontStep = (next: number) => {
    setFontStep(next);
    try {
      localStorage.setItem(FONT_STEP_KEY, String(next));
    } catch {
      // ignore
    }
  };

  const changeFont = (delta: number, reset = false) => {
    const cur = reset ? 0 : fontStepRef.current;
    const next = reset
      ? 0
      : Math.max(FONT_STEP_MIN, Math.min(FONT_STEP_MAX, cur + delta));
    if (next === cur && !reset) {
      return;
    }
    fontStepRef.current = next;
    persistFontStep(next);
  };
  const fontStepRef = useRef(fontStep);
  fontStepRef.current = fontStep;

  const toggleOutline = () => {
    setOutlineOpen((v) => {
      const nv = !v;
      try {
        localStorage.setItem(OUTLINE_KEY, nv ? "1" : "0");
      } catch {
        // ignore
      }
      return nv;
    });
  };

  const openFind = () => {
    setView("edit");
    setFindOpen(true);
    const ta = taRef.current;
    let seed = "";
    if (ta) {
      const sel = ta.value.slice(ta.selectionStart ?? 0, ta.selectionEnd ?? 0);
      if (sel && !sel.includes("\n") && sel.length <= 100) {
        seed = sel;
      }
    }
    if (seed) {
      setFindText(seed);
    }
    window.requestAnimationFrame(() => {
      const el = findInputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    });
  };
  openFindRef.current = openFind;

  const closeFind = () => {
    setFindOpen(false);
    setFindCount({ index: 0, total: 0 });
    window.requestAnimationFrame(() => taRef.current?.focus());
  };

  const countOccurrences = (hay: string, needle: string): number[] => {
    const out: number[] = [];
    if (!needle) {
      return out;
    }
    const h = hay.toLowerCase();
    const n = needle.toLowerCase();
    let from = 0;
    let guard = 0;
    while (guard++ < 20000) {
      const idx = h.indexOf(n, from);
      if (idx < 0) {
        break;
      }
      out.push(idx);
      from = idx + Math.max(1, needle.length);
    }
    return out;
  };

  const findInEditor = (direction: 1 | -1) => {
    const ta = taRef.current;
    const note = NB.findActiveNote(dataRef.current);
    const q = findText;
    if (!ta || !note || !q) {
      setFindCount({ index: 0, total: 0 });
      return;
    }
    const all = countOccurrences(note.markdown, q);
    if (!all.length) {
      setFindCount({ index: 0, total: 0 });
      return;
    }
    const start = direction > 0 ? ta.selectionEnd ?? 0 : ta.selectionStart ?? 0;
    let hit = -1;
    if (direction > 0) {
      hit = all.find((p) => p >= start) ?? all[0];
    } else {
      const before = all.filter((p) => p < start);
      hit = before.length ? before[before.length - 1] : all[all.length - 1];
    }
    const end = hit + q.length;
    ta.focus({ preventScroll: true });
    try {
      ta.setSelectionRange(hit, end);
    } catch {
      // ignore
    }
    // 把命中行滚到编辑区中部附近
    const before = note.markdown.slice(0, hit);
    const lineNo = before.split("\n").length - 1;
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 26;
    ta.scrollTop = Math.max(0, lineNo * lh - ta.clientHeight * 0.35);
    setFindCount({ index: all.indexOf(hit) + 1, total: all.length });
    const items = outlineItemsRef.current;
    if (items.length) {
      let act = items[0].line;
      for (const it of items) {
        if (it.line <= lineNo) {
          act = it.line;
        } else {
          break;
        }
      }
      setOutlineActive(act);
    }
  };

  const doReplace = () => {
    if (viewRef.current !== "edit" || !findText) {
      return;
    }
    const note = NB.findActiveNote(dataRef.current);
    const ta = taRef.current;
    if (!note || !ta) {
      return;
    }
    const s = ta.selectionStart ?? 0;
    const e = ta.selectionEnd ?? 0;
    const selected = note.markdown.slice(s, e);
    if (!selected || selected.toLowerCase() !== findText.toLowerCase()) {
      findInEditor(1);
      return;
    }
    const next = note.markdown.slice(0, s) + replaceText + note.markdown.slice(e);
    const pos = s + replaceText.length;
    applyEdit(next, pos, pos);
    const all = countOccurrences(next, findText);
    setFindCount({ index: 0, total: all.length });
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => findInEditor(1));
    });
  };

  const replaceAllInEditor = () => {
    if (viewRef.current !== "edit" || !findText) {
      return;
    }
    const note = NB.findActiveNote(dataRef.current);
    const ta = taRef.current;
    if (!note || !ta) {
      return;
    }
    const md = note.markdown;
    const all = countOccurrences(md, findText);
    if (!all.length) {
      setFindCount({ index: 0, total: 0 });
      return;
    }
    const lower = md.toLowerCase();
    const needle = findText.toLowerCase();
    let out = "";
    let last = 0;
    for (const pos of all) {
      out += md.slice(last, pos) + replaceText;
      last = pos + needle.length;
    }
    out += md.slice(last);
    const caret = Math.min(md.length, (ta.selectionStart ?? 0) + (out.length - md.length));
    applyEdit(out, Math.max(0, caret), Math.max(0, caret));
    setFindCount({ index: 0, total: 0 });
    WB.showToast(`已替换 ${all.length} 处`, "success");
  };

  const jumpToHeading = (h: { line: number; level: number }) => {
    setOutlineActive(h.line);
    const md = NB.findActiveNote(dataRef.current)?.markdown ?? "";
    const lines = md.split("\n");
    if (viewRef.current === "preview") {
      const pane = previewPaneRef.current;
      const preview = pane?.querySelector('[data-testid="nbm-preview"]') as HTMLElement | null;
      if (!pane || !preview) {
        return;
      }
      const els = [...preview.querySelectorAll<HTMLElement>("[data-line]")];
      const exact =
        els.find((el) => Number(el.getAttribute("data-line")) === h.line) ||
        els.find((el) => Number(el.getAttribute("data-line")) >= h.line) ||
        null;
      const target =
        exact && /^H[1-6]$/.test(exact.tagName)
          ? exact
          : ([...preview.querySelectorAll<HTMLElement>("h1,h2,h3,h4")].find(
              (el) => Number(el.getAttribute("data-line")) >= h.line,
            ) ?? exact);
      if (target) {
        const pr = pane.getBoundingClientRect();
        const tr = target.getBoundingClientRect();
        pane.scrollTo({ top: pane.scrollTop + tr.top - pr.top - 16, behavior: "smooth" });
      }
      return;
    }
    const ta = taRef.current;
    if (!ta) {
      return;
    }
    let offset = 0;
    for (let i = 0; i < h.line && i < lines.length; i++) {
      offset += lines[i].length + 1;
    }
    ta.focus({ preventScroll: true });
    try {
      ta.setSelectionRange(offset, offset + (lines[h.line]?.length ?? 0));
    } catch {
      // ignore
    }
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 26;
    ta.scrollTop = Math.max(0, h.line * lh - 40);
  };

  const syncOutlineFromPreview = () => {
    const items = outlineItemsRef.current;
    if (!items.length) {
      return;
    }
    const pane = previewPaneRef.current;
    if (!pane) {
      return;
    }
    const paneTop = pane.getBoundingClientRect().top;
    const heads = [...pane.querySelectorAll<HTMLElement>('[data-testid="nbm-preview"] h1, [data-testid="nbm-preview"] h2, [data-testid="nbm-preview"] h3')];
    if (!heads.length) {
      return;
    }
    let active = heads[0];
    for (const el of heads) {
      if (el.getBoundingClientRect().top - paneTop <= 96) {
        active = el;
      } else {
        break;
      }
    }
    const line = Number(active.getAttribute("data-line"));
    if (Number.isFinite(line)) {
      setOutlineActive(line);
    }
  };

  // 编辑区按光标所在行同步大纲高亮（textarea 自动换行时按 scrollTop 反推逻辑行会偏移）
  const syncOutlineFromEditor = () => {
    const items = outlineItemsRef.current;
    const ta = taRef.current;
    if (!items.length || !ta) {
      return;
    }
    const pos = ta.selectionStart ?? 0;
    const lineNo = ta.value.slice(0, Math.max(0, pos)).split("\n").length - 1;
    let active = items[0].line;
    for (const it of items) {
      if (it.line <= lineNo) {
        active = it.line;
      } else {
        break;
      }
    }
    setOutlineActive(active);
  };

  // ---------------------------------------------------------------- 图片粘贴 / 拖拽插入

  const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

  const insertImages = (files: File[]) => {
    const imgs = files.filter((f) => f && f.type && f.type.startsWith("image/")).slice(0, 6);
    if (!imgs.length) {
      return;
    }
    const note = NB.findActiveNote(dataRef.current);
    if (!note) {
      return;
    }
    const tooBig = imgs.find((f) => f.size > MAX_IMAGE_BYTES);
    if (tooBig) {
      WB.showToast("图片过大：单张需不超过 3 MB", "error");
      return;
    }
    const ta = taRef.current;
    let s = note.markdown.length;
    let e = note.markdown.length;
    if (viewRef.current === "edit" && ta && document.activeElement === ta) {
      s = ta.selectionStart ?? s;
      e = ta.selectionEnd ?? e;
    }
    Promise.all(
      imgs.map(
        (file) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("读取图片失败"));
            reader.readAsDataURL(file);
          }),
      ),
    )
      .then((urls) => {
        const valid = urls.filter((u) => u.startsWith("data:image/"));
        if (!valid.length) {
          WB.showToast("没有读取到可用的图片", "error");
          return;
        }
        const latest = NB.findActiveNote(dataRef.current);
        if (!latest) {
          return;
        }
        const base = latest.markdown;
        const start = Math.min(s, base.length);
        const end = Math.min(Math.max(e, start), base.length);
        const snippets = valid
          .map((u, i) => `![图片${i + 1}](${u})`)
          .join("\n");
        const next =
          base.slice(0, start) +
          (start > 0 && !base.slice(0, start).endsWith("\n") ? "\n" : "") +
          snippets +
          (end < base.length && !base.slice(end).startsWith("\n") ? "\n" : "") +
          base.slice(end);
        const pos = start + snippets.length;
        applyEdit(next, pos, pos);
        WB.showToast(`已插入 ${valid.length} 张图片（Markdown 内嵌图片）`, "success");
      })
      .catch((err: unknown) => {
        WB.showToast(
          err instanceof Error ? err.message : "插入图片失败",
          "error",
        );
      });
  };

  // ---------------------------------------------------------------- 导出 Markdown / PDF

  const exportMarkdown = () => {
    const note = NB.findActiveNote(dataRef.current);
    if (!note) {
      return;
    }
    commitNow();
    const title = note.title.trim() || "未命名笔记";
    const filename = `${safeFileName(title)}.md`;
    downloadBlob(
      new Blob([note.markdown], { type: "text/markdown;charset=utf-8" }),
      filename,
    );
    WB.showToast(`已导出 Markdown：${filename}`, "success");
  };

  const exportPdf = () => {
    const note = NB.findActiveNote(dataRef.current);
    if (!note) {
      return;
    }
    commitNow();
    const title = note.title.trim() || "未命名笔记";
    const html = buildPrintableHtml(title, note.markdown);
    document
      .querySelectorAll('[data-testid="nbm-print-frame"]')
      .forEach((el) => el.remove());
    const iframe = document.createElement("iframe");
    iframe.setAttribute("data-testid", "nbm-print-frame");
    iframe.setAttribute("aria-hidden", "true");
    iframe.setAttribute("title", `打印预览：${title}`);
    iframe.style.cssText =
      "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      iframe.remove();
      WB.showToast("无法创建打印视图", "error");
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();
    let printed = false;
    const go = () => {
      if (printed) {
        return;
      }
      printed = true;
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // 无头环境忽略
      }
    };
    const timer = window.setTimeout(go, 400);
    iframe.addEventListener(
      "load",
      () => {
        window.clearTimeout(timer);
        window.setTimeout(go, 200);
      },
      { once: true },
    );
    WB.showToast("已打开打印预览：选择「另存为 PDF」即可导出", "success");
  };

  // ---------------------------------------------------------------- 跨模式定位（命令面板 / 全局搜索）

  const applyFocusTarget = (target: NotebookFocusTarget) => {
    const note = dataRef.current.notes.find((n) => n.id === target.noteId);
    if (!note) {
      return;
    }
    const md = note.markdown;
    const lines = md.split("\n");
    const line = Math.max(0, Math.min(target.line ?? 0, Math.max(0, lines.length - 1)));
    let offset = 0;
    for (let i = 0; i < line; i++) {
      offset += lines[i].length + 1;
    }
    if (viewRef.current === "preview") {
      window.requestAnimationFrame(() => {
        const pane = previewPaneRef.current;
        const preview = pane?.querySelector('[data-testid="nbm-preview"]') as HTMLElement | null;
        if (!pane || !preview) {
          return;
        }
        const els = [...preview.querySelectorAll<HTMLElement>("[data-line]")];
        let best: HTMLElement | null = null;
        for (const el of els) {
          const l = Number(el.getAttribute("data-line"));
          if (Number.isFinite(l) && l <= line) {
            best = el;
          }
        }
        if (!best && els.length) {
          best = els[0];
        }
        if (best) {
          const pr = pane.getBoundingClientRect();
          const br = best.getBoundingClientRect();
          pane.scrollTo({
            top: Math.max(0, pane.scrollTop + br.top - pr.top - 48),
            behavior: "smooth",
          });
          best.classList.add("is-focus-flash");
          window.setTimeout(() => best?.classList.remove("is-focus-flash"), 1800);
        }
        setOutlineActive(line);
      });
      return;
    }
    window.requestAnimationFrame(() => {
      const ta = taRef.current;
      if (!ta) {
        return;
      }
      const q = (target.query || "").trim();
      let start = offset;
      let end = offset + (lines[line]?.length ?? 0);
      if (q) {
        const lineLower = (lines[line] || "").toLowerCase();
        const hitInLine = lineLower.indexOf(q.toLowerCase());
        if (hitInLine >= 0) {
          start = offset + hitInLine;
          end = start + q.length;
        } else {
          const hit = md.toLowerCase().indexOf(q.toLowerCase(), offset);
          if (hit >= 0 && hit < offset + (lines[line]?.length ?? 0) + 2) {
            start = hit;
            end = hit + q.length;
          }
        }
      }
      ta.focus({ preventScroll: true });
      try {
        ta.setSelectionRange(start, end);
      } catch {
        // ignore
      }
      const lh = parseFloat(getComputedStyle(ta).lineHeight) || 26;
      ta.scrollTop = Math.max(0, line * lh - ta.clientHeight * 0.3);
      setOutlineActive(line);
    });
  };

  // ---------------------------------------------------------------- AI 写作（文生笔记）

  const getAiContext = (): NotebookAiContext => {
    const note = NB.findActiveNote(dataRef.current);
    const md = note?.markdown ?? "";
    const ta = viewRef.current === "edit" ? taRef.current : null;
    let selection = "";
    if (ta) {
      const s = Math.min(ta.selectionStart ?? 0, ta.selectionEnd ?? 0);
      const e = Math.max(ta.selectionStart ?? 0, ta.selectionEnd ?? 0);
      if (e > s) {
        selection = md.slice(s, e);
      }
    }
    return {
      title: note?.title ?? "",
      markdown: md,
      selection,
      hasSelection: selection.trim().length > 0,
      view: viewRef.current,
    };
  };

  const applyAiResult = (
    rawText: string,
    action: NotebookAiApplyAction,
  ): NotebookAiApplyResult => {
    const text = String(rawText ?? "").trim();
    if (!text) {
      return { ok: false, message: "没有可写入的内容" };
    }
    const cur = dataRef.current;
    if (action === "new-note") {
      if (cur.notes.length >= NB.MAX_NOTES) {
        return {
          ok: false,
          message: `最多只能保存 ${NB.MAX_NOTES} 篇笔记，请先删除一些旧笔记`,
        };
      }
      const curNote = NB.findActiveNote(cur);
      let folderId: string | null = curNote
        ? curNote.folderId
        : cur.folders[0]?.id ?? null;
      if (folderId && !cur.folders.some((f) => f.id === folderId)) {
        folderId = null;
      }
      const { title: aiTitle, body } = splitNoteTitle(text);
      const base = NB.createNote(folderId);
      const nextNote: NotebookNote = {
        ...base,
        title: (aiTitle || "AI 笔记").slice(0, NB.MAX_NOTE_TITLE),
        emoji: "✨",
        markdown:
          body.length > NB.MAX_NOTE_CONTENT
            ? body.slice(0, NB.MAX_NOTE_CONTENT)
            : body,
      };
      const folders = folderId
        ? cur.folders.map((f) =>
            f.id === folderId && f.collapsed ? { ...f, collapsed: false } : f,
          )
        : cur.folders;
      setTplOpen(false);
      updateData(
        {
          ...cur,
          folders,
          notes: [...cur.notes, nextNote],
          activeNoteId: nextNote.id,
        },
        { immediate: true },
      );
      return { ok: true, message: `已存入新笔记「${nextNote.title}」` };
    }
    const note = NB.findActiveNote(cur);
    if (!note) {
      return { ok: false, message: "当前没有打开的笔记，请先新建或选择一篇笔记" };
    }
    const md = note.markdown ?? "";
    const ta = viewRef.current === "edit" ? taRef.current : null;
    let nextMd = md;
    let caret: number | null = null;
    if (action === "append") {
      const baseEnd = md.replace(/\s+$/, "");
      nextMd = baseEnd ? `${baseEnd}\n\n${text}\n` : `${text}\n`;
    } else if (action === "replace") {
      const s = ta ? Math.min(ta.selectionStart ?? 0, ta.selectionEnd ?? 0) : 0;
      const e = ta ? Math.max(ta.selectionStart ?? 0, ta.selectionEnd ?? 0) : 0;
      if (!ta || e <= s) {
        return { ok: false, message: "请先在编辑区的正文里选中要替换的文字" };
      }
      nextMd = md.slice(0, s) + text + md.slice(e);
      caret = s + text.length;
    } else {
      // insert：编辑视图插入到光标处；预览视图或没有焦点时插入到文末
      const pos = ta
        ? Math.max(0, Math.min(ta.selectionStart ?? md.length, md.length))
        : md.length;
      const before = md.slice(0, pos);
      const after = md.slice(pos);
      const pre =
        before.length === 0
          ? ""
          : before.endsWith("\n\n")
          ? ""
          : before.endsWith("\n")
          ? "\n"
          : "\n\n";
      const suf =
        after.length === 0
          ? ""
          : after.startsWith("\n\n")
          ? ""
          : after.startsWith("\n")
          ? "\n"
          : "\n\n";
      const inserted = pre + text + suf;
      nextMd = before + inserted + after;
      caret = before.length + inserted.length;
    }
    if (nextMd.length > NB.MAX_NOTE_CONTENT) {
      return {
        ok: false,
        message: `内容超出单篇笔记上限（${NB.MAX_NOTE_CONTENT} 字符），请删减后再试`,
      };
    }
    const nextData: NotebookData = {
      ...cur,
      notes: cur.notes.map((n) => (n.id === note.id ? { ...n, markdown: nextMd } : n)),
    };
    updateData(nextData, { immediate: true });
    if (action === "insert" || action === "replace") {
      if (viewRef.current !== "edit") {
        setView("edit");
      }
      const target = caret;
      window.setTimeout(() => {
        const el = taRef.current;
        if (!el) {
          return;
        }
        el.focus();
        if (target !== null) {
          try {
            el.setSelectionRange(target, target);
          } catch {
            // ignore
          }
          const lh = parseFloat(getComputedStyle(el).lineHeight) || 26;
          const line = nextMd.slice(0, target).split("\n").length - 1;
          el.scrollTop = Math.max(0, line * lh - el.clientHeight * 0.35);
        }
      }, 60);
    }
    return {
      ok: true,
      message:
        action === "append"
          ? "已追加到笔记末尾"
          : action === "replace"
          ? "已用生成结果替换选中内容"
          : "已插入到光标处",
    };
  };

  focusHandlerRef.current = () => {
    const target = Focus.consumeNotebookFocus();
    if (!target) {
      return;
    }
    if (!dataRef.current.notes.some((n) => n.id === target.noteId)) {
      return;
    }
    if (dataRef.current.activeNoteId !== target.noteId) {
      selectNote(target.noteId);
    }
    // 等切换笔记后的渲染落定再定位
    window.setTimeout(() => applyFocusTarget(target), 90);
  };

  actionHandlerRef.current = (action) => {
    switch (action) {
      case "find":
        openFindRef.current();
        break;
      case "toggle-outline":
        toggleOutline();
        break;
      case "font-up":
        changeFont(1);
        break;
      case "font-down":
        changeFont(-1);
        break;
      case "font-reset":
        changeFont(0, true);
        break;
      case "export-md":
        exportMarkdown();
        break;
      case "export-pdf":
        exportPdf();
        break;
      case "ai-open":
        setAiOpen(true);
        try {
          localStorage.setItem(AI_OPEN_KEY, "1");
        } catch {
          // ignore
        }
        setAiFocusToken((n) => n + 1);
        break;
      default:
        break;
    }
  };

  useEffect(() => {
    const onFocus = () => focusHandlerRef.current();
    const onAction = (event: Event) => {
      const detail = (event as CustomEvent).detail as NotebookAction;
      actionHandlerRef.current(Focus.consumeNotebookAction() || detail);
    };
    window.addEventListener(Focus.NOTEBOOK_FOCUS_EVENT, onFocus);
    window.addEventListener(Focus.NOTEBOOK_ACTION_EVENT, onAction);
    focusHandlerRef.current();
    // 组件挂载前派发的动作（例如从顶栏 AI 菜单 / 命令面板一键打开 AI 写作）在挂载后补执行
    const pending = Focus.consumeNotebookAction();
    if (pending) {
      actionHandlerRef.current(pending);
    }
    return () => {
      window.removeEventListener(Focus.NOTEBOOK_FOCUS_EVENT, onFocus);
      window.removeEventListener(Focus.NOTEBOOK_ACTION_EVENT, onAction);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ctrl+F：笔记本内打开查找替换（不触发浏览器自带查找）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "f"
      ) {
        e.preventDefault();
        e.stopPropagation();
        openFindRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // ---------------------------------------------------------------- 渲染

  const activeNote =
    data.notes.find((n) => n.id === data.activeNoteId) ??
    data.notes[0] ??
    null;
  const title = activeNote?.title ?? "";
  const markdown = activeNote?.markdown ?? "";

  const stats = useMemo(
    () => ({
      words: NB.countWords(markdown),
      lines: NB.countLines(markdown),
      todos: NB.countTodos(markdown),
    }),
    [markdown],
  );
  const todoItems = useMemo(() => NB.extractTodos(markdown), [markdown]);
  const outlineItems = useMemo(() => extractOutline(markdown), [markdown]);
  outlineItemsRef.current = outlineItems;
  const todosPct = stats.todos.total
    ? Math.round((stats.todos.done / stats.todos.total) * 100)
    : 0;
  const formatDisabled = view === "preview";

  const renderRenameInput = (placeholder: string) => (
    <input
      ref={renameInputRef}
      className="nbm-rename"
      data-testid="nbm-rename-input"
      value={renameValue}
      placeholder={placeholder}
      maxLength={NB.MAX_NOTE_TITLE}
      spellCheck={false}
      onChange={(e: ChangeEvent<HTMLInputElement>) => {
        renameValueRef.current = e.target.value;
        setRenameValue(e.target.value);
      }}
      onBlur={commitRename}
      onKeyDown={onRenameKeyDown}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );

  const renderNoteRow = (note: NotebookNote) => {
    const isActive = activeNote?.id === note.id;
    const isRenaming = rename?.kind === "note" && rename.id === note.id;
    const label = note.title.trim() || "未命名笔记";
    const inFolder =
      !!note.folderId && data.folders.some((f) => f.id === note.folderId);
    return (
      <div
        key={note.id}
        className={`nbm-note-row${isActive ? " is-active" : ""}${
          inFolder ? " is-in-folder" : ""
        }`}
        data-testid="nbm-note-row"
        data-note-id={note.id}
        data-folder-id={note.folderId ?? ""}
        data-active={isActive ? "true" : "false"}
        data-title={note.title}
        data-emoji={note.emoji}
        role="treeitem"
        aria-selected={isActive}
        aria-label={label}
        tabIndex={0}
        onClick={() => {
          if (!isRenaming) {
            selectNote(note.id);
          }
        }}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !isRenaming) {
            e.preventDefault();
            selectNote(note.id);
          }
        }}
      >
        {isRenaming ? (
          renderRenameInput("笔记标题")
        ) : (
          <>
            <button
              type="button"
              className="nbm-row-emoji"
              data-testid="nbm-note-emoji-btn"
              data-emoji-anchor="1"
              title="更换图标（Emoji）"
              aria-label={`更换「${label}」的图标`}
              onClick={(e) => {
                e.stopPropagation();
                openEmoji({ kind: "note-icon", noteId: note.id }, e.currentTarget);
              }}
            >
              {note.emoji || NB.DEFAULT_NOTE_EMOJI}
            </button>
            <span
              className="nbm-row-title"
              data-testid="nbm-note-label"
              title={label}
              onDoubleClick={(e) => {
                e.stopPropagation();
                startRename("note", note.id);
              }}
            >
              {label}
            </span>
            <span className="nbm-row-acts">
              <button
                type="button"
                className="nbm-iconbtn"
                data-testid="nbm-note-rename"
                title="重命名"
                aria-label={`重命名「${label}」`}
                onClick={(e) => {
                  e.stopPropagation();
                  startRename("note", note.id);
                }}
              >
                <Icon name="edit" size={13} />
              </button>
              <button
                type="button"
                className="nbm-iconbtn"
                data-testid="nbm-note-duplicate"
                title="复制一份"
                aria-label={`复制「${label}」`}
                onClick={(e) => {
                  e.stopPropagation();
                  duplicateNote(note.id);
                }}
              >
                <Icon name="copy" size={13} />
              </button>
              <button
                type="button"
                className="nbm-iconbtn nbm-iconbtn--danger"
                data-testid="nbm-note-delete"
                title="删除笔记"
                aria-label={`删除「${label}」`}
                onClick={(e) => {
                  e.stopPropagation();
                  askDelete("note", note.id, note.title);
                }}
              >
                <Icon name="trash" size={13} />
              </button>
            </span>
          </>
        )}
      </div>
    );
  };

  const renderFolderRow = (folder: NotebookFolder) => {
    const isRenaming = rename?.kind === "folder" && rename.id === folder.id;
    const children = data.notes.filter((n) => n.folderId === folder.id);
    return (
      <Fragment key={folder.id}>
        <div
          className={`nbm-folder-row${folder.collapsed ? "" : " is-open"}`}
          data-testid="nbm-folder-row"
          data-folder-id={folder.id}
          data-collapsed={folder.collapsed ? "true" : "false"}
          data-title={folder.title}
          data-emoji={folder.emoji}
          role="treeitem"
          aria-expanded={!folder.collapsed}
          aria-label={folder.title}
          tabIndex={0}
          onClick={() => {
            if (!isRenaming) {
              toggleFolder(folder.id);
            }
          }}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !isRenaming) {
              e.preventDefault();
              toggleFolder(folder.id);
            }
          }}
        >
          <span className="nbm-folder-caret" aria-hidden="true">
            <Icon name="chevron" size={12} />
          </span>
          {isRenaming ? (
            renderRenameInput("分组名称")
          ) : (
            <>
              <button
                type="button"
                className="nbm-row-emoji"
                data-testid="nbm-folder-emoji"
                data-emoji-anchor="1"
                title="更换分组图标（Emoji）"
                aria-label={`更换「${folder.title}」的图标`}
                onClick={(e) => {
                  e.stopPropagation();
                  openEmoji(
                    { kind: "folder-icon", folderId: folder.id },
                    e.currentTarget,
                  );
                }}
              >
                {folder.emoji || NB.DEFAULT_FOLDER_EMOJI}
              </button>
              <span
                className="nbm-folder-title"
                data-testid="nbm-folder-label"
                title={folder.title}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  startRename("folder", folder.id);
                }}
              >
                {folder.title}
              </span>
              <span className="nbm-folder-count">{children.length}</span>
              <span className="nbm-row-acts">
                <button
                  type="button"
                  className="nbm-iconbtn"
                  data-testid="nbm-folder-add"
                  title="在此分组新建笔记"
                  aria-label={`在「${folder.title}」新建笔记`}
                  onClick={(e) => {
                    e.stopPropagation();
                    addNote(folder.id);
                  }}
                >
                  <Icon name="plus" size={13} />
                </button>
                <button
                  type="button"
                  className="nbm-iconbtn"
                  data-testid="nbm-folder-rename"
                  title="重命名分组"
                  aria-label={`重命名「${folder.title}」`}
                  onClick={(e) => {
                    e.stopPropagation();
                    startRename("folder", folder.id);
                  }}
                >
                  <Icon name="edit" size={13} />
                </button>
                <button
                  type="button"
                  className="nbm-iconbtn nbm-iconbtn--danger"
                  data-testid="nbm-folder-delete"
                  title="删除分组（其中的笔记会保留到顶层）"
                  aria-label={`删除「${folder.title}」`}
                  onClick={(e) => {
                    e.stopPropagation();
                    askDelete("folder", folder.id, folder.title);
                  }}
                >
                  <Icon name="trash" size={13} />
                </button>
              </span>
            </>
          )}
        </div>
        {!folder.collapsed && children.map(renderNoteRow)}
      </Fragment>
    );
  };

  const rootNotes = useMemo(() => {
    const folderIds = new Set(data.folders.map((f) => f.id));
    return data.notes.filter((n) => !n.folderId || !folderIds.has(n.folderId));
  }, [data]);

  const emojiGroupData =
    EMOJI_GROUPS.find((g) => g.id === emojiGroup) ?? EMOJI_GROUPS[0];

  return (
    <div
      ref={rootRef}
      className={`nbm-root nbm-root--${view}`}
      style={{ "--nbm-fs": `${15 + fontStep}px` } as CSSProperties}
      data-testid="wb-notebook"
      data-view={view}
      data-font-step={fontStep}
      data-find-open={findOpen ? "true" : "false"}
      data-outline-open={outlineOpen && outlineItems.length > 0 ? "true" : "false"}
      data-ai-open={aiOpen ? "true" : "false"}
      data-words={stats.words}
      data-lines={stats.lines}
      data-todos-total={stats.todos.total}
      data-todos-done={stats.todos.done}
      data-title={title}
      data-notes={data.notes.length}
      data-folders={data.folders.length}
      data-active-note={activeNote?.id ?? ""}
      data-note-emoji={activeNote?.emoji ?? ""}
      aria-label="笔记本"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
          commitNow();
        }
        if (e.key === "Escape" && confirmDel) {
          setConfirmDel(null);
        }
      }}
    >
      {/* 左侧：文档列表 */}
      <aside className="nbm-sidebar" data-testid="nbm-sidebar" aria-label="文档列表">
        <div className="nbm-sidebar__head">
          <span className="nbm-sidebar__label">文档</span>
          <div className="nbm-sidebar__tools">
            <button
              type="button"
              className="nbm-iconbtn"
              data-testid="nbm-new-note"
              title="新建笔记"
              aria-label="新建笔记"
              onClick={() => addNote()}
            >
              <Icon name="plus" size={16} />
            </button>
            <button
              type="button"
              className="nbm-iconbtn"
              data-testid="nbm-new-folder"
              title="新建分组"
              aria-label="新建分组"
              onClick={addFolder}
            >
              <Icon name="folderPlus" size={15} />
            </button>
          </div>
        </div>
        <div
          className="nbm-tree"
          role="tree"
          aria-label="文档树"
          data-testid="nbm-tree"
        >
          {data.folders.map(renderFolderRow)}
          {rootNotes.map(renderNoteRow)}
          {data.folders.length === 0 && rootNotes.length === 0 && (
            <div className="nbm-tree__empty" data-testid="nbm-tree-empty">
              还没有笔记，点右上角的 ＋ 新建一篇
            </div>
          )}
        </div>
        <div className="nbm-sidebar__foot" data-testid="nbm-note-count">
          共 {data.notes.length} 篇笔记
          {data.folders.length > 0 ? ` · ${data.folders.length} 个分组` : ""}
        </div>
      </aside>

      {/* 右侧：当前笔记 */}
      <main ref={mainRef} className="nbm-main" data-testid="nbm-main">
        {/* 视图切换（编辑 / 预览）：移到顶栏第一排菜单栏（不再悬浮在画布左上角） */}
        <TopbarExtra>
          <div
            className="nbm-views"
            role="group"
            aria-label="笔记视图"
            data-testid="nbm-view-switch"
            data-topbar-extra="notebook"
          >
            <button
              type="button"
              className={`nbm-viewbtn${view === "edit" ? " is-active" : ""}`}
              aria-pressed={view === "edit"}
              data-testid="nbm-view-edit"
              title="编辑（写 Markdown 原文）"
              onClick={() => setView("edit")}
            >
              <Icon name="edit" size={13} />
              <span>编辑</span>
            </button>
            <button
              type="button"
              className={`nbm-viewbtn${view === "preview" ? " is-active" : ""}`}
              aria-pressed={view === "preview"}
              data-testid="nbm-view-preview"
              title="预览（渲染效果，可直接勾选待办）"
              onClick={() => setView("preview")}
            >
              <Icon name="preview" size={13} />
              <span>预览</span>
            </button>
          </div>
        </TopbarExtra>

        {activeNote ? (
          <>
            {/* 顶部：格式工具栏（与笔记区融为一体） */}
            <div
              className="nbm-toolbar"
              role="toolbar"
              aria-label="格式工具"
              data-testid="nbm-toolbar"
            >
              <ToolBtn testid="nbm-tool-h1" title="一级标题" glyph="H1" disabled={formatDisabled} onClick={() => runTool("h1")} />
              <ToolBtn testid="nbm-tool-h2" title="二级标题" glyph="H2" disabled={formatDisabled} onClick={() => runTool("h2")} />
              <ToolBtn testid="nbm-tool-h3" title="三级标题" glyph="H3" disabled={formatDisabled} onClick={() => runTool("h3")} />
              <span className="nbm-sep" />
              <ToolBtn testid="nbm-tool-bold" title="加粗（Ctrl+B）" icon="bold" disabled={formatDisabled} onClick={() => runTool("bold")} />
              <ToolBtn testid="nbm-tool-italic" title="斜体（Ctrl+I）" icon="italic" disabled={formatDisabled} onClick={() => runTool("italic")} />
              <ToolBtn testid="nbm-tool-strike" title="删除线" icon="strike" disabled={formatDisabled} onClick={() => runTool("strike")} />
              <ToolBtn testid="nbm-tool-code" title="行内代码" icon="code" disabled={formatDisabled} onClick={() => runTool("code")} />
              <ToolBtn
                testid="nbm-tool-emoji"
                title="插入 Emoji"
                glyph="😀"
                active={emojiTarget?.kind === "insert"}
                disabled={formatDisabled}
                onClick={() => {
                  const el = rootRef.current?.querySelector(
                    '[data-testid="nbm-tool-emoji"]',
                  ) as HTMLElement | null;
                  if (el) {
                    openEmoji({ kind: "insert" }, el);
                  }
                }}
              />
              <span className="nbm-sep" />
              <ToolBtn testid="nbm-tool-ul" title="无序列表" icon="ul" disabled={formatDisabled} onClick={() => runTool("ul")} />
              <ToolBtn testid="nbm-tool-ol" title="有序列表" icon="ol" disabled={formatDisabled} onClick={() => runTool("ol")} />
              <ToolBtn testid="nbm-tool-todo" title="待做清单" icon="todo" disabled={formatDisabled} onClick={() => runTool("todo")} />
              <ToolBtn testid="nbm-tool-quote" title="引用" icon="quote" disabled={formatDisabled} onClick={() => runTool("quote")} />
              <span className="nbm-sep" />
              <ToolBtn testid="nbm-tool-codeblock" title="代码块" icon="codeblock" disabled={formatDisabled} onClick={() => runTool("codeblock")} />
              <ToolBtn testid="nbm-tool-hr" title="分割线" icon="hr" disabled={formatDisabled} onClick={() => runTool("hr")} />
              <span className="nbm-sep" />
              <div className="nbm-tpl" ref={tplMenuRef}>
                <ToolBtn
                  testid="nbm-tool-template"
                  title="插入笔记模板"
                  icon="template"
                  label="模板"
                  wide
                  active={tplOpen}
                  onClick={() => setTplOpen((v) => !v)}
                />
                {tplOpen && (
                  <div className="nbm-tplmenu" role="menu" data-testid="nbm-tplmenu">
                    {NB.NOTE_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        role="menuitem"
                        className="nbm-tplmenu__item"
                        data-testid={`nbm-tpl-op-${tpl.id}`}
                        onClick={() => applyTemplate(tpl)}
                      >
                        <span className="nbm-tplmenu__label">
                          <span className="nbm-tplmenu__emoji">{tpl.emoji}</span>
                          {tpl.label}
                        </span>
                        <span className="nbm-tplmenu__hint">{tpl.hint}</span>
                      </button>
                    ))}
                    <div className="nbm-tplmenu__foot">
                      {markdown.trim()
                        ? "当前笔记已有内容：模板会插入到光标处"
                        : "当前笔记为空：模板会直接填入并补上标题"}
                    </div>
                  </div>
                )}
              </div>

              {/* 右侧：AI 写作 / 大纲 / 查找替换 / 字号 / 导出 */}
              <div className="nbm-tools-right">
                <ToolBtn
                  testid="nbm-ai-toggle"
                  title={
                    aiOpen
                      ? "关闭 AI 写作面板"
                      : "AI 写作（文生笔记 / 续写 / 润色 / 扩写 / 总结 / 翻译）"
                  }
                  icon="ai"
                  label="AI 写作"
                  wide
                  active={aiOpen}
                  onClick={() => {
                    if (aiOpen) {
                      setAiOpenPersist(false);
                    } else {
                      setAiOpenPersist(true);
                      setAiFocusToken((n) => n + 1);
                    }
                  }}
                />
                <span className="nbm-sep" />
                <ToolBtn
                  testid="nbm-outline-toggle"
                  title={outlineOpen ? "隐藏大纲目录" : "显示大纲目录（H1–H3）"}
                  icon="outline"
                  active={outlineOpen}
                  onClick={toggleOutline}
                />
                <ToolBtn
                  testid="nbm-find-toggle"
                  title="查找替换（Ctrl+F）"
                  icon="search"
                  active={findOpen}
                  onClick={() => (findOpen ? closeFind() : openFind())}
                />
                <span className="nbm-sep" />
                <button
                  type="button"
                  className="nbm-fsbtn"
                  data-testid="nbm-font-down"
                  title="减小正文字号"
                  aria-label="减小正文字号"
                  disabled={fontStep <= FONT_STEP_MIN}
                  onClick={() => changeFont(-1)}
                >
                  A−
                </button>
                <span
                  className="nbm-fsval"
                  data-testid="nbm-font-label"
                  title="当前正文字号（点击恢复默认）"
                  role="button"
                  tabIndex={0}
                  onClick={() => changeFont(0, true)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      changeFont(0, true);
                    }
                  }}
                >
                  {15 + fontStep}px
                </span>
                <button
                  type="button"
                  className="nbm-fsbtn"
                  data-testid="nbm-font-up"
                  title="增大正文字号"
                  aria-label="增大正文字号"
                  disabled={fontStep >= FONT_STEP_MAX}
                  onClick={() => changeFont(1)}
                >
                  A+
                </button>
                <span className="nbm-sep" />
                <ToolBtn
                  testid="nbm-export-md"
                  title="导出 Markdown（.md）"
                  icon="download"
                  onClick={exportMarkdown}
                />
                <ToolBtn
                  testid="nbm-export-pdf"
                  title="导出 PDF（打开打印预览，选择另存为 PDF）"
                  icon="printer"
                  onClick={exportPdf}
                />
              </div>
            </div>

            {/* 查找替换栏 */}
            {findOpen && (
              <div className="nbm-findbar" data-testid="nbm-findbar" role="search">
                <div className="nbm-findbar__field">
                  <input
                    ref={findInputRef}
                    className="nbm-findbar__input"
                    data-testid="nbm-find-input"
                    value={findText}
                    placeholder="查找内容"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => {
                      setFindText(e.target.value);
                      setFindCount({ index: 0, total: 0 });
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        e.preventDefault();
                        findInEditor(e.shiftKey ? -1 : 1);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        closeFind();
                      }
                    }}
                  />
                  <span className="nbm-findbar__count" data-testid="nbm-find-count">
                    {findText
                      ? findCount.total
                        ? `${findCount.index}/${findCount.total}`
                        : "0/0"
                      : ""}
                  </span>
                  <button
                    type="button"
                    className="nbm-findbar__btn"
                    data-testid="nbm-find-prev"
                    title="上一个（Shift+Enter）"
                    aria-label="上一个"
                    disabled={!findText}
                    onClick={() => findInEditor(-1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="nbm-findbar__btn"
                    data-testid="nbm-find-next"
                    title="下一个（Enter）"
                    aria-label="下一个"
                    disabled={!findText}
                    onClick={() => findInEditor(1)}
                  >
                    ↓
                  </button>
                </div>
                <div className="nbm-findbar__field">
                  <input
                    className="nbm-findbar__input"
                    data-testid="nbm-replace-input"
                    value={replaceText}
                    placeholder="替换为"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => setReplaceText(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        e.preventDefault();
                        doReplace();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        closeFind();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="nbm-findbar__btn nbm-findbar__btn--text"
                    data-testid="nbm-find-replace"
                    title="替换当前匹配（没有选中匹配时跳到下一个）"
                    disabled={!findText}
                    onClick={doReplace}
                  >
                    替换
                  </button>
                  <button
                    type="button"
                    className="nbm-findbar__btn nbm-findbar__btn--text"
                    data-testid="nbm-find-replace-all"
                    title="全部替换"
                    disabled={!findText}
                    onClick={replaceAllInEditor}
                  >
                    全部替换
                  </button>
                  <button
                    type="button"
                    className="nbm-findbar__btn"
                    data-testid="nbm-find-close"
                    title="关闭（Esc）"
                    aria-label="关闭查找替换"
                    onClick={closeFind}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* 纸张 */}
            <div className="nbm-scroll">
              <div className="nbm-paper" data-testid="nbm-paper">
                <div className="nbm-paper__head">
                  <button
                    type="button"
                    className="nbm-note-emoji"
                    data-testid="nbm-note-emoji"
                    data-emoji-anchor="1"
                    title="更换笔记图标（Emoji）"
                    aria-label="更换笔记图标"
                    onClick={(e) =>
                      openEmoji(
                        { kind: "note-icon", noteId: activeNote.id },
                        e.currentTarget,
                      )
                    }
                  >
                    {activeNote.emoji || NB.DEFAULT_NOTE_EMOJI}
                  </button>
                  <input
                    ref={titleRef}
                    className="nbm-title"
                    data-testid="nbm-title"
                    value={title}
                    placeholder="无标题笔记"
                    maxLength={NB.MAX_NOTE_TITLE}
                    spellCheck={false}
                    onChange={(e: ChangeEvent<HTMLInputElement>) =>
                      patchActive({ title: e.target.value })
                    }
                    onBlur={() => commitNow()}
                    onKeyDown={onTitleKeyDown}
                  />
                  <div className="nbm-meta" data-testid="nbm-stats">
                    <span>{stats.words} 字</span>
                    <span className="nbm-meta__dot" />
                    <span>{stats.lines} 行</span>
                    <span className="nbm-meta__dot" />
                    <NoteSaveStatus />
                    {stats.todos.total > 0 && (
                      <>
                        <span className="nbm-meta__dot" />
                        <span
                          className="nbm-meta__todo"
                          data-testid="nbm-todo-progress"
                          data-done={stats.todos.done}
                          data-total={stats.todos.total}
                          data-pct={todosPct}
                        >
                          <span className="nbm-progress" aria-hidden="true">
                            <span
                              className="nbm-progress__fill"
                              style={{ width: `${todosPct}%` }}
                            />
                          </span>
                          待办 {stats.todos.done}/{stats.todos.total}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="nbm-body">
                  {view === "edit" && (
                    <div
                      className="nbm-pane nbm-pane--edit"
                      onDragOver={(e) => {
                        if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) {
                          e.preventDefault();
                        }
                      }}
                      onDrop={(e) => {
                        const files = [...(e.dataTransfer?.files || [])];
                        if (files.some((f) => f.type.startsWith("image/"))) {
                          e.preventDefault();
                          insertImages(files);
                        }
                      }}
                    >
                      <textarea
                        ref={taRef}
                        className="nbm-editor"
                        data-testid="nbm-editor"
                        value={markdown}
                        onPaste={(e) => {
                          const items = [...(e.clipboardData?.items || [])];
                          const files = items
                            .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
                            .map((it) => it.getAsFile())
                            .filter((f): f is File => !!f);
                          if (!files.length) {
                            return;
                          }
                          e.preventDefault();
                          insertImages(files);
                        }}
                        onSelect={syncOutlineFromEditor}
                        onKeyUp={(e) => {
                          if (
                            e.key.startsWith("Arrow") ||
                            e.key === "Home" ||
                            e.key === "End" ||
                            e.key === "PageUp" ||
                            e.key === "PageDown"
                          ) {
                            syncOutlineFromEditor();
                          }
                        }}
                        placeholder={
                          "开始记录…\n支持 Markdown：# 标题、**加粗**、*斜体*、- 列表、1. 编号、- [ ] 待办、> 引用、``` 代码块，工具栏 😀 可插入 Emoji"
                        }
                        spellCheck={false}
                        onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                          patchActive({ markdown: e.target.value })
                        }
                        onBlur={() => commitNow()}
                        onKeyDown={onEditorKeyDown}
                      />
                      {todoItems.length > 0 && (
                        <section
                          className="nbm-todo-dock"
                          data-testid="nbm-todo-dock"
                          aria-label="待做清单"
                        >
                          <div className="nbm-todo-dock__head">
                            <span className="nbm-todo-dock__title">待做清单</span>
                            <span
                              className="nbm-todo-dock__count"
                              data-testid="nbm-todo-dock-count"
                              data-done={stats.todos.done}
                              data-total={stats.todos.total}
                            >
                              {stats.todos.done}/{stats.todos.total}
                            </span>
                            <span className="nbm-progress" aria-hidden="true">
                              <span
                                className="nbm-progress__fill"
                                style={{ width: `${todosPct}%` }}
                              />
                            </span>
                          </div>
                          <ul className="nbm-todo-dock__list">
                            {todoItems.map((t, idx) => (
                              <li
                                key={`${t.line}-${idx}`}
                                className={`nbm-todo-dock__item${
                                  t.checked ? " is-done" : ""
                                }`}
                                data-testid="nbm-todo-dock-item"
                                data-line={t.line}
                                data-checked={t.checked ? "true" : "false"}
                                style={{ paddingLeft: Math.min(t.depth, 6) * 16 }}
                              >
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={t.checked}
                                  aria-label={
                                    t.checked ? "标记为未完成" : "标记为已完成"
                                  }
                                  title={
                                    t.checked ? "标记为未完成" : "标记为已完成"
                                  }
                                  className={`nbm-check${
                                    t.checked ? " is-checked" : ""
                                  }`}
                                  data-testid="nbm-todo-dock-check"
                                  data-line={t.line}
                                  data-checked={t.checked ? "true" : "false"}
                                  onClick={() => toggleTodo(t.line, !t.checked)}
                                >
                                  {t.checked && <Icon name="check" size={12} />}
                                </button>
                                <span className="nbm-todo-dock__text">
                                  {t.text
                                    ? renderInline(
                                        NB.parseInline(t.text),
                                        `dock-${t.line}`,
                                      )
                                    : "（空事项）"}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </section>
                      )}
                    </div>
                  )}
                  {view === "preview" && (
                    <div
                      ref={previewPaneRef}
                      className="nbm-pane nbm-pane--preview"
                      data-testid="nbm-preview-pane"
                      onScroll={syncOutlineFromPreview}
                      onDragOver={(e) => {
                        if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) {
                          e.preventDefault();
                        }
                      }}
                      onDrop={(e) => {
                        const files = [...(e.dataTransfer?.files || [])];
                        if (files.some((f) => f.type.startsWith("image/"))) {
                          e.preventDefault();
                          insertImages(files);
                        }
                      }}
                    >
                      <MarkdownPreview
                        markdown={markdown}
                        onToggleTodo={toggleTodo}
                        onApplyTemplate={applyTemplate}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="nbm-no-note" data-testid="nbm-no-note">
            <div className="nbm-empty__icon">
              <Icon name="note" size={26} />
            </div>
            <h3>还没有笔记</h3>
            <p>在左侧点「＋」新建一篇笔记，或先建一个分组来整理笔记。</p>
            <button
              type="button"
              className="nbm-btn nbm-btn--primary"
              data-testid="nbm-new-note-empty"
              onClick={() => addNote()}
            >
              新建笔记
            </button>
          </div>
        )}

        {/* AI 写作面板（文生笔记 / 续写 / 润色 / 扩写 / 总结 / 翻译）*/}
        {aiOpen && (
          <NotebookAiPanel
            getContext={getAiContext}
            onApply={applyAiResult}
            onClose={() => setAiOpenPersist(false)}
            focusToken={aiFocusToken}
          />
        )}

        {/* 大纲目录（H1–H3，滚动高亮）*/}
        {outlineItems.length > 0 && outlineOpen && (
          <nav
            className="nbm-outline"
            data-testid="nbm-outline"
            aria-label="大纲目录"
          >
            <div className="nbm-outline__head">
              <span>大纲</span>
              <span className="nbm-outline__count" data-testid="nbm-outline-count">
                {outlineItems.length}
              </span>
            </div>
            <div className="nbm-outline__list">
              {outlineItems.map((h, idx) => {
                const active = outlineActive === h.line;
                return (
                  <button
                    key={`${h.line}-${idx}`}
                    type="button"
                    className={`nbm-outline__item nbm-outline__item--h${h.level}${
                      active ? " is-active" : ""
                    }`}
                    data-testid="nbm-outline-item"
                    data-line={h.line}
                    data-level={h.level}
                    data-active={active ? "true" : "false"}
                    title={h.text}
                    onClick={() => jumpToHeading(h)}
                  >
                    {h.text}
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {/* Emoji 选择器 */}
        {emojiTarget && emojiAnchor && (
          <div
            ref={emojiPopRef}
            className="nbm-emoji"
            data-testid="nbm-emoji-picker"
            data-emoji-mode={emojiTarget.kind}
            style={{ left: emojiAnchor.left, top: emojiAnchor.top }}
            role="dialog"
            aria-label="选择 Emoji"
          >
            <div className="nbm-emoji__head">
              <span className="nbm-emoji__title">
                {emojiTarget.kind === "insert" ? "插入 Emoji" : "选择图标 Emoji"}
              </span>
              <button
                type="button"
                className="nbm-iconbtn"
                data-testid="nbm-emoji-close"
                title="关闭"
                aria-label="关闭 Emoji 选择器"
                onClick={closeEmoji}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            <div className="nbm-emoji__tabs" role="tablist" aria-label="Emoji 分类">
              {EMOJI_GROUPS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={g.id === emojiGroupData.id}
                  className={`nbm-emoji__tab${
                    g.id === emojiGroupData.id ? " is-active" : ""
                  }`}
                  data-testid={`nbm-emoji-tab-${g.id}`}
                  title={g.label}
                  aria-label={g.label}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setEmojiGroup(g.id)}
                >
                  {g.glyph}
                </button>
              ))}
            </div>
            <div className="nbm-emoji__label">{emojiGroupData.label}</div>
            <div className="nbm-emoji__grid" data-testid="nbm-emoji-grid">
              {emojiGroupData.emojis.map((em) => (
                <button
                  key={em}
                  type="button"
                  className="nbm-emoji__item"
                  data-testid="nbm-emoji-item"
                  data-emoji={em}
                  title={em}
                  aria-label={em}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pickEmoji(em)}
                >
                  {em}
                </button>
              ))}
            </div>
            <div className="nbm-emoji__foot">
              {emojiTarget.kind === "insert"
                ? "点击表情插入到光标处"
                : emojiTarget.kind === "note-icon"
                  ? "点击设为这篇笔记的图标"
                  : "点击设为这个分组的图标"}
            </div>
          </div>
        )}
      </main>

      {/* 删除确认 */}
      {confirmDel && (
        <div
          className="nbm-modal"
          data-testid="nbm-confirm-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={confirmDel.kind === "note" ? "删除笔记" : "删除分组"}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setConfirmDel(null);
            }
          }}
        >
          <div className="nbm-modal__card">
            <div className="nbm-modal__title">
              {confirmDel.kind === "note" ? "删除笔记" : "删除分组"}
            </div>
            <p className="nbm-modal__desc">
              {confirmDel.kind === "note" ? (
                <>
                  确定删除笔记「{confirmDel.title}」吗？删除后无法恢复。
                </>
              ) : (
                <>
                  确定删除分组「{confirmDel.title}」吗？分组里的笔记会保留，并移到列表顶层。
                </>
              )}
            </p>
            <div className="nbm-modal__acts">
              <button
                type="button"
                className="nbm-btn"
                data-testid="nbm-confirm-cancel"
                onClick={() => setConfirmDel(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="nbm-btn nbm-btn--danger"
                data-testid="nbm-confirm-ok"
                onClick={doDelete}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * 根据白板当前模式，在画布区域上层渲染笔记本。
 * 与思维脑图同构：数据挂在页面（page.notebook）上，随文件保存。
 */
export const NotebookLayer = () => {
  const st = useWhiteboard();
  if (st.mode !== "notebook") {
    return null;
  }
  const page =
    st.doc.pages.find((p) => p.id === st.doc.activePageId) || st.doc.pages[0];
  if (!page) {
    return null;
  }
  return (
    <NotebookMode
      // 仅按页面 id 作为 key：切页重挂载，首次保存后 doc.id 变化不会重置输入状态
      key={page.id}
      pageId={page.id}
      raw={page.notebook}
    />
  );
};
