/**
 * 无限白板：全局搜索 / 命令面板（Ctrl+K）。
 *
 * 一个入口同时搜索当前工作区里的：
 *  - 白板文字（点击切回白板并选中、居中该元素）
 *  - 脑图节点（点击切到脑图、展开祖先分支并居中选中）
 *  - 笔记标题与正文（点击切到笔记、切到对应笔记并定位到命中行）
 *  - 云端文件（点击直接打开）
 * 并把常用操作（切模式、保存、打开云端、历史快照、AI 面板等）做成可搜索命令。
 */

import { useEffect, useMemo, useRef, useState } from "react";

import { openAiModal, openAiPanel, toggleAiPanel, useAiUi } from "./ai/aiUiStore";
import * as Focus from "./focus";
import { useNativeMenus } from "./native";
import * as WB from "./store";
import { useWhiteboard } from "./store";

import type { ReactNode } from "react";

type PaletteKind =
  | "command"
  | "whiteboard"
  | "mindmap"
  | "notebook"
  | "aicanvas"
  | "cloud";

interface PaletteItem {
  id: string;
  kind: PaletteKind;
  group: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  badge?: string;
  /** 额外可搜索文本（不显示） */
  extra?: string;
  run: () => void;
}

const GROUP_LABEL: Record<PaletteKind, string> = {
  command: "命令",
  whiteboard: "白板文字",
  mindmap: "脑图节点",
  notebook: "笔记",
  aicanvas: "AI 画板节点",
  cloud: "云端文件",
};

const GROUP_ORDER: PaletteKind[] = [
  "command",
  "whiteboard",
  "mindmap",
  "notebook",
  "aicanvas",
  "cloud",
];

const GROUP_LIMIT: Record<PaletteKind, number> = {
  command: 56,
  whiteboard: 10,
  mindmap: 12,
  notebook: 8,
  aicanvas: 10,
  cloud: 8,
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const renderHighlight = (text: string, query: string): ReactNode => {
  const q = query.trim();
  if (!q) {
    return text;
  }
  const re = new RegExp(escapeRe(q), "gi");
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let guard = 0;
  while ((m = re.exec(text)) && guard++ < 50) {
    if (m.index > last) {
      out.push(text.slice(last, m.index));
    }
    out.push(<mark key={`${m.index}-${guard}`}>{m[0]}</mark>);
    last = m.index + m[0].length;
    if (m[0].length === 0) {
      re.lastIndex++;
    }
  }
  if (last < text.length) {
    out.push(text.slice(last));
  }
  return out.length ? out : text;
};

const flatten = (text: string): string => text.replace(/\s+/g, " ").trim();

const snippetAround = (
  text: string,
  index: number,
  length: number,
  radius = 26,
): string => {
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + length + radius);
  const before = start > 0 ? "…" : "";
  const after = end < text.length ? "…" : "";
  return `${before}${flatten(text.slice(start, end))}${after}`;
};

const lineAt = (text: string, index: number): number => {
  if (index <= 0) {
    return 0;
  }
  let line = 0;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
};

const SearchIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.2-3.2" />
  </svg>
);

const KBadge = ({ children }: { children: ReactNode }) => (
  <span className="wb-palette__kbd">{children}</span>
);

const CommandPalette = () => {
  const st = useWhiteboard();
  const nat = useNativeMenus();
  const aiUi = useAiUi();
  const open = st.paletteOpen;
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setQuery("");
    setActiveIndex(0);
    // 打开时后台刷新一次云端文件列表（用于搜索云端文件）
    void WB.loadCloudList();
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        WB.closePalette();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  const activePage = useMemo(() => {
    const pages = st.doc.pages || [];
    return pages.find((p) => p.id === st.doc.activePageId) || pages[0];
  }, [st.doc]);

  // 与输入无关的全部候选项（命令 / 白板文字 / 脑图节点 / 云端文件）
  const baseItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    const pushCommand = (
      id: string,
      title: string,
      run: () => void,
      opts?: {
        subtitle?: string;
        shortcut?: string;
        badge?: string;
        extra?: string;
      },
    ) => {
      items.push({
        id: `cmd-${id}`,
        kind: "command",
        group: GROUP_LABEL.command,
        title,
        run,
        ...opts,
      });
    };

    pushCommand(
      "mode-whiteboard",
      "切换到白板视图",
      () => WB.setMode("whiteboard"),
      {
        subtitle: "自由绘制 · 线框 · 图形与文字",
        badge: st.mode === "whiteboard" ? "当前" : undefined,
        extra: "whiteboard 白板 模式",
      },
    );
    pushCommand(
      "mode-mindmap",
      "切换到思维脑图视图",
      () => WB.setMode("mindmap"),
      {
        subtitle: "自动布局的思维导图 / 逻辑图 / 组织图",
        badge: st.mode === "mindmap" ? "当前" : undefined,
        extra: "mindmap 脑图 模式",
      },
    );
    pushCommand(
      "mode-notebook",
      "切换到笔记本视图",
      () => WB.setMode("notebook"),
      {
        subtitle: "Markdown 笔记 · 文档列表 · 待做清单",
        badge: st.mode === "notebook" ? "当前" : undefined,
        extra: "notebook 笔记 模式",
      },
    );
    pushCommand(
      "mode-aicanvas",
      "切换到 AI 画板视图",
      () => WB.setMode("ai-canvas"),
      {
        subtitle: "无限画布 · 文生图 / 图生图节点 · 连线 · 提示词库 · 画布助手",
        badge: st.mode === "ai-canvas" ? "当前" : undefined,
        extra: "aicanvas ai canvas 画板 生图 文生图 模式",
      },
    );
    pushCommand(
      "open-cloud",
      "打开云端文件…",
      () => WB.openDialog({ type: "open" }),
      {
        subtitle: "浏览并打开已保存到云端的白板文件",
        extra: "cloud open 云端 文件 打开",
      },
    );
    pushCommand("save", "保存到云端", () => WB.requestSave(), {
      shortcut: "Ctrl+S",
      subtitle: st.doc.id
        ? `覆盖保存当前文件「${st.doc.name}」`
        : "首次保存会弹出命名对话框",
      extra: "save 保存 cloud",
    });
    pushCommand(
      "history",
      "版本历史（历史快照）…",
      () => WB.openDialog({ type: "history" }),
      {
        subtitle: "查看最近 30 次保存的快照，可预览、对比与恢复",
        extra: "history 历史 快照 版本 恢复",
      },
    );
    pushCommand("new", "新建白板", () => WB.requestNewDocument(), {
      subtitle: "清空当前工作区，新建一个空白文件",
      extra: "new 新建",
    });
    if (nat?.exportImage) {
      pushCommand("export-image", "导出图片…", () => nat.exportImage(), {
        shortcut: "Ctrl+Shift+E",
        subtitle: "把当前白板画布导出为 PNG / SVG",
        extra: "export 导出 图片 png svg",
      });
    }
    pushCommand("ai-panel", "AI 生成面板", () => toggleAiPanel(), {
      subtitle: aiUi.panelOpen
        ? "当前已打开 · 再点一次关闭"
        : "按当前模式生成：白板图形 / 思维脑图 / 笔记 / AI 画板生图",
      badge: aiUi.panelOpen ? "已打开" : undefined,
      extra: "ai assistant 助手 面板 生成",
    });
    pushCommand("ai-draw", "AI 生成图形 / 流程图…", () => inMode("whiteboard", () => openAiPanel()), {
      subtitle: "切到白板模式，用自然语言描述要画的图形或流程",
      extra: "ai draw 生成 图形 流程图",
    });
    pushCommand("ai-mindmap", "AI 生成思维脑图…", () => inMode("mindmap", () => openAiPanel()), {
      subtitle: "切到脑图模式，生成思维导图 / 逻辑图 / 组织图",
      extra: "ai mindmap 生成 脑图",
    });
    pushCommand("ai-note", "AI 生成笔记…", () => inMode("notebook", () => openAiPanel()), {
      subtitle: "切到笔记模式，新建 / 改写 / 润色笔记",
      extra: "ai note 生成 笔记",
    });
    pushCommand(
      "ai-write",
      "笔记：AI 写作（文生笔记）…",
      () =>
        inMode("notebook", () => Focus.requestNotebookAction("ai-open")),
      {
        subtitle: "用一句话生成 / 续写 / 润色 / 扩写 / 总结 / 翻译笔记",
        extra: "ai write notebook 文生笔记 写作 续写 润色 扩写 总结 大纲 翻译",
      },
    );
    pushCommand("ai-settings", "AI 设置…", () =>
      openAiModal("settings"),
    {
      subtitle: "模型与 API · MCP / CLI 接入 · 文档与 Skills",
      extra: "ai settings model api image 模型 设置 生图 接口 接入 文档",
    });
    const inMode = (
      mode: "whiteboard" | "mindmap" | "notebook" | "ai-canvas",
      fn: () => void,
    ) => {
      if (st.mode !== mode) {
        WB.setMode(mode);
        window.setTimeout(fn, 150);
      } else {
        fn();
      }
    };
    pushCommand(
      "ac-new-node",
      "AI 画板：新建生图节点",
      () => inMode("ai-canvas", () => Focus.requestAiCanvasAction("new-node")),
      {
        subtitle: "在无限画布上新建一个文生图节点",
        extra: "aicanvas image node 画板 新建 生图 节点",
      },
    );
    pushCommand(
      "ac-library",
      "AI 画板：打开提示词库",
      () =>
        inMode("ai-canvas", () => Focus.requestAiCanvasAction("prompt-library")),
      {
        subtitle: "32 条内置提示词 · 分类 / 搜索 / 收藏 / 自定义",
        extra: "aicanvas prompt library 画板 提示词 模板",
      },
    );
    pushCommand(
      "ac-assistant",
      "AI 画板：画布助手（对话生成节点）",
      () =>
        inMode("ai-canvas", () => Focus.requestAiCanvasAction("toggle-assistant")),
      {
        subtitle: "用自然语言让助手创建并连接生图节点",
        extra: "aicanvas assistant chat 画板 助手 对话",
      },
    );
    pushCommand(
      "ac-fit",
      "AI 画板：适应画布（显示全部节点）",
      () => inMode("ai-canvas", () => Focus.requestAiCanvasAction("fit")),
      { extra: "aicanvas fit zoom 画板 适应 缩放" },
    );
    pushCommand(
      "ac-export",
      "AI 画板：导出 JSON",
      () => inMode("ai-canvas", () => Focus.requestAiCanvasAction("export-json")),
      {
        subtitle: "导出节点、连线、提示词与生成图片",
        extra: "aicanvas export json 画板 导出",
      },
    );
    pushCommand(
      "ac-import",
      "AI 画板：导入 JSON",
      () => inMode("ai-canvas", () => Focus.requestAiCanvasAction("import-json")),
      {
        subtitle: "从导出的 .json 文件恢复 AI 画板",
        extra: "aicanvas import json 画板 导入",
      },
    );
    pushCommand(
      "nb-find",
      "笔记：查找 / 替换",
      () => inMode("notebook", () => Focus.requestNotebookAction("find")),
      {
        shortcut: "Ctrl+F",
        subtitle: "在当前笔记正文里查找并替换文字",
        extra: "notebook find replace 笔记 查找 替换",
      },
    );
    pushCommand(
      "nb-outline",
      "笔记：显示 / 隐藏大纲目录",
      () => inMode("notebook", () => Focus.requestNotebookAction("toggle-outline")),
      {
        subtitle: "按 H1–H3 标题生成目录，点击跳转、滚动高亮",
        extra: "notebook outline 笔记 大纲 目录",
      },
    );
    pushCommand(
      "nb-font-up",
      "笔记：放大正文字号",
      () => inMode("notebook", () => Focus.requestNotebookAction("font-up")),
      { extra: "notebook font bigger 笔记 字号 放大" },
    );
    pushCommand(
      "nb-font-down",
      "笔记：缩小正文字号",
      () => inMode("notebook", () => Focus.requestNotebookAction("font-down")),
      { extra: "notebook font smaller 笔记 字号 缩小" },
    );
    pushCommand(
      "nb-export-md",
      "笔记：导出 Markdown (.md)",
      () => inMode("notebook", () => Focus.requestNotebookAction("export-md")),
      {
        subtitle: "把当前笔记导出为 .md 文件",
        extra: "notebook export markdown 笔记 导出 md",
      },
    );
    pushCommand(
      "nb-export-pdf",
      "笔记：导出 PDF（打印）",
      () => inMode("notebook", () => Focus.requestNotebookAction("export-pdf")),
      {
        subtitle: "打开打印预览，选择「另存为 PDF」",
        extra: "notebook export pdf print 笔记 导出 pdf 打印",
      },
    );
    pushCommand(
      "mm-export-md",
      "脑图：导出 Markdown (.md)",
      () => inMode("mindmap", () => Focus.requestMindmapExport("md")),
      {
        subtitle: "按层级输出标题与缩进列表",
        extra: "mindmap export markdown 脑图 导出 md",
      },
    );
    pushCommand(
      "mm-export-xmind",
      "脑图：导出 XMind (.xmind)",
      () => inMode("mindmap", () => Focus.requestMindmapExport("xmind")),
      {
        subtitle: "XMind 2020+ 可直接打开",
        extra: "mindmap export xmind 脑图 导出 xmind",
      },
    );
    pushCommand(
      "mm-export-png",
      "脑图：导出 PNG 图片",
      () => inMode("mindmap", () => Focus.requestMindmapExport("png")),
      {
        subtitle: "2x 清晰度白底图，适合分享",
        extra: "mindmap export png image 脑图 导出 图片 png",
      },
    );
    if (nat) {
      pushCommand(
        "theme",
        nat.appTheme === "dark" ? "切换为浅色主题" : "切换为深色主题",
        () => nat.setAppTheme(nat.appTheme === "dark" ? "light" : "dark"),
        { extra: "theme dark light 主题 深色 浅色 外观" },
      );
    }
    pushCommand("help", "使用说明", () => WB.openDialog({ type: "help" }), {
      extra: "help 帮助 使用说明",
    });
    if (nat?.openShortcuts) {
      pushCommand("shortcuts", "键盘快捷键", () => nat.openShortcuts(), {
        shortcut: "?",
        extra: "shortcuts 快捷键 keyboard",
      });
    }

    if (activePage) {
      // 白板文字
      const els = activePage.elements || [];
      for (const el of els as any[]) {
        if (!el || el.isDeleted || el.type !== "text") {
          continue;
        }
        const text = flatten(String(el.text ?? ""));
        if (!text) {
          continue;
        }
        items.push({
          id: `wb-${el.id}`,
          kind: "whiteboard",
          group: GROUP_LABEL.whiteboard,
          title: text.length > 120 ? `${text.slice(0, 120)}…` : text,
          subtitle: "白板画布文本 · 点击选中并定位",
          extra: text,
          run: () => WB.focusWhiteboardElement(el.id),
        });
      }

      // 脑图节点
      const mm = activePage.mindmap;
      if (mm && mm.nodes) {
        const nodes = Object.values(mm.nodes) as any[];
        for (const n of nodes) {
          const text = flatten(String(n?.text ?? ""));
          if (!text) {
            continue;
          }
          items.push({
            id: `mm-${n.id}`,
            kind: "mindmap",
            group: GROUP_LABEL.mindmap,
            title: text.length > 120 ? `${text.slice(0, 120)}…` : text,
            subtitle:
              n.id === mm.rootId
                ? "脑图中心主题 · 点击定位"
                : "脑图节点 · 点击定位",
            extra: text,
            run: () => WB.focusMindmapNode(n.id),
          });
        }
      }

      // AI 画板节点（提示词）
      const ac = activePage.aicanvas;
      if (ac && Array.isArray(ac.nodes)) {
        (ac.nodes as any[]).forEach((n, idx) => {
          const text = flatten(String(n?.prompt ?? ""));
          if (!text) {
            return;
          }
          const imgCount = Array.isArray(n?.images) ? n.images.length : 0;
          items.push({
            id: `ac-${n.id}`,
            kind: "aicanvas",
            group: GROUP_LABEL.aicanvas,
            title: text.length > 120 ? `${text.slice(0, 120)}…` : text,
            subtitle: `AI 画板节点 #${idx + 1} · ${imgCount} 张图 · 点击定位`,
            extra: `${text} aicanvas ai 画板 生图`,
            run: () => WB.focusAiCanvasNode(n.id),
          });
        });
      }
    }

    // 云端文件
    for (const entry of st.cloudList.entries || []) {
      items.push({
        id: `cloud-${entry.remoteFileName}`,
        kind: "cloud",
        group: GROUP_LABEL.cloud,
        title: entry.name,
        subtitle: `云端文件 · ID ${entry.id}${
          entry.id === st.doc.id ? " · 当前打开" : ""
        }`,
        extra: `cloud 云端 文件 ${entry.remoteFileName}`,
        run: () => WB.pickCloudEntry(entry),
      });
    }

    return items;
  }, [
    activePage,
    aiUi.panelOpen,
    nat,
    st.cloudList.entries,
    st.doc.id,
    st.doc.name,
    st.mode,
  ]);

  const q = query.trim();
  const qLower = q.toLowerCase();

  const groups = useMemo(() => {
    const filtered: PaletteItem[] = [];
    for (const item of baseItems) {
      if (!qLower) {
        if (item.kind === "command") {
          filtered.push(item);
        }
        continue;
      }
      const hay = `${item.title}\n${item.subtitle ?? ""}\n${
        item.extra ?? ""
      }`.toLowerCase();
      if (hay.includes(qLower)) {
        filtered.push(item);
      }
    }

    // 笔记：单独扫描标题与正文，记录命中行号
    const notes = activePage?.notebook?.notes;
    if (qLower && notes?.length) {
      let count = 0;
      for (const note of notes) {
        if (count >= GROUP_LIMIT.notebook) {
          break;
        }
        const title = String(note.title ?? "无标题笔记");
        const md = String(note.markdown ?? "");
        const titleIdx = title.toLowerCase().indexOf(qLower);
        const mdIdx = md.toLowerCase().indexOf(qLower);
        if (titleIdx < 0 && mdIdx < 0) {
          continue;
        }
        const line = mdIdx >= 0 ? lineAt(md, mdIdx) : 0;
        const subtitle =
          mdIdx >= 0
            ? `笔记正文第 ${line + 1} 行 · ${snippetAround(md, mdIdx, q.length)}`
            : "笔记标题命中";
        filtered.push({
          id: `nb-${note.id}`,
          kind: "notebook",
          group: GROUP_LABEL.notebook,
          title,
          subtitle,
          run: () => WB.focusNotebookLocation(note.id, line, q),
        });
        count++;
      }
    }

    const out: { kind: PaletteKind; label: string; items: PaletteItem[] }[] = [];
    for (const kind of GROUP_ORDER) {
      const list = filtered
        .filter((i) => i.kind === kind)
        .slice(0, GROUP_LIMIT[kind]);
      if (list.length) {
        out.push({ kind, label: GROUP_LABEL[kind], items: list });
      }
    }
    return out;
  }, [activePage, baseItems, q, qLower]);

  const flatItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  useEffect(() => {
    setActiveIndex((prev) => {
      if (!flatItems.length) {
        return 0;
      }
      return Math.min(prev, flatItems.length - 1);
    });
  }, [flatItems.length]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const el = listRef.current?.querySelector(
      `[data-palette-index="${activeIndex}"]`,
    ) as HTMLElement | null;
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  if (!open) {
    return null;
  }

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) {
      return;
    }
    WB.closePalette();
    try {
      item.run();
    } catch (error) {
      console.error("[palette] command failed", error);
    }
  };

  let runningIndex = -1;
  const totalMatches = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <div
      className="wb-palette-backdrop"
      data-testid="wb-palette-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          WB.closePalette();
        }
      }}
    >
      <div
        className="wb-palette"
        role="dialog"
        aria-modal="true"
        aria-label="全局搜索与命令面板"
        data-testid="wb-palette"
      >
        <div className="wb-palette__search">
          <span className="wb-palette__search-icon">
            <SearchIcon />
          </span>
          <input
            ref={inputRef}
            className="wb-palette__input"
            data-testid="wb-palette-input"
            value={query}
            placeholder="搜索白板文字、脑图节点、笔记正文、AI 画板节点、云端文件，或输入命令…"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (flatItems.length) {
                  setActiveIndex((i) => (i + 1) % flatItems.length);
                }
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                if (flatItems.length) {
                  setActiveIndex(
                    (i) => (i - 1 + flatItems.length) % flatItems.length,
                  );
                }
              } else if (event.key === "Enter") {
                event.preventDefault();
                runItem(flatItems[activeIndex]);
              } else if (event.key === "Escape") {
                event.preventDefault();
                WB.closePalette();
              } else if (
                (event.ctrlKey || event.metaKey) &&
                event.key.toLowerCase() === "k"
              ) {
                event.preventDefault();
                WB.closePalette();
              }
            }}
          />
          <button
            type="button"
            className="wb-palette__esc"
            data-testid="wb-palette-close"
            title="关闭（Esc）"
            onClick={() => WB.closePalette()}
          >
            Esc
          </button>
        </div>

        <div
          ref={listRef}
          className="wb-palette__results"
          data-testid="wb-palette-results"
          role="listbox"
        >
          {groups.map((group) => (
            <div
              key={group.kind}
              className="wb-palette__group"
              data-group={group.kind}
            >
              <div className="wb-palette__group-title">{group.label}</div>
              {group.items.map((item) => {
                runningIndex++;
                const index = runningIndex;
                const active = index === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`wb-palette__item${active ? " is-active" : ""}`}
                    data-testid={`wb-palette-item-${index}`}
                    data-palette-index={index}
                    data-kind={item.kind}
                    data-id={item.id}
                    onMouseMove={() => {
                      if (activeIndex !== index) {
                        setActiveIndex(index);
                      }
                    }}
                    onClick={() => runItem(item)}
                  >
                    <span className="wb-palette__item-main">
                      <span className="wb-palette__item-title">
                        {renderHighlight(item.title, q)}
                      </span>
                      {item.subtitle && (
                        <span className="wb-palette__item-sub">
                          {renderHighlight(item.subtitle, q)}
                        </span>
                      )}
                    </span>
                    <span className="wb-palette__item-side">
                      {item.badge && (
                        <span className="wb-palette__badge">{item.badge}</span>
                      )}
                      {item.shortcut && <KBadge>{item.shortcut}</KBadge>}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          {totalMatches === 0 && (
            <div className="wb-palette__empty" data-testid="wb-palette-empty">
              {q
                ? `没有找到与「${q}」匹配的白板文字、脑图节点、笔记、AI 画板节点或命令`
                : "输入关键词开始搜索"}
            </div>
          )}
        </div>

        <div className="wb-palette__foot">
          <span>
            <KBadge>↑</KBadge>
            <KBadge>↓</KBadge> 选择
          </span>
          <span>
            <KBadge>Enter</KBadge> 打开
          </span>
          <span>
            <KBadge>Esc</KBadge> 关闭
          </span>
          <span className="wb-palette__foot-right">
            {q ? `${totalMatches} 条结果` : "全局搜索 · 命令面板"}
          </span>
        </div>
      </div>
    </div>
  );
};

export default CommandPalette;
