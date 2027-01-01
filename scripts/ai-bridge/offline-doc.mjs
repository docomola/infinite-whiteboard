/**
 * 离线文件模式：当浏览器没有打开白板页面时，直接读写 WB_CLOUD_DIR 中的标准 .json 文件。
 * 安全约束：已被在线浏览器客户端打开的文档（doc.id 命中活跃客户端）禁止离线直写，
 * 以防浏览器 30 秒自动保存把离线写入覆盖掉。
 */

import fs from "node:fs";
import path from "node:path";

import {
  adaptElementsForBackground,
  countMindMapNodes,
  emptyNotebook,
  findMindMapNodeByText,
  mergeMindMaps,
  mindMapDataToOutline,
  outlineToMindMapData,
  treeToMindMapData,
  upsertNote,
} from "./transforms.mjs";
import { buildElementsFromSkeletonOffline, parseSimpleFlowchartOffline } from "./skeleton-node.mjs";

const WB_FORMAT = "infinite-whiteboard";
const WB_VERSION = 1;
const ID_RE = /^[a-z0-9]{6,16}$/i;

export function sanitizeDocName(raw) {
  let name = String(raw ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) {
    name = "未命名白板";
  }
  return name.length > 60 ? name.slice(0, 60) : name;
}

export function buildRemoteFileName(name, id) {
  return `${encodeURIComponent(sanitizeDocName(name))}.${id}.json`;
}

export function parseRemoteFileName(fileName) {
  if (!fileName || !fileName.toLowerCase().endsWith(".json") || fileName.startsWith(".")) {
    return null;
  }
  const base = fileName.slice(0, -5);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) {
    return null;
  }
  const encodedName = base.slice(0, dot);
  const id = base.slice(dot + 1);
  if (!ID_RE.test(id)) {
    return null;
  }
  let name = encodedName;
  try {
    name = decodeURIComponent(encodedName);
  } catch {
    // keep raw
  }
  return { name, id };
}

export function randomId(len = 8) {
  let out = "";
  while (out.length < len) {
    out += Math.random().toString(36).slice(2);
  }
  return out.slice(0, len);
}

export function serializeDoc(doc) {
  return {
    format: WB_FORMAT,
    version: doc.version ?? WB_VERSION,
    id: doc.id,
    name: doc.name,
    activePageId: doc.activePageId,
    createdAt: doc.createdAt ?? Date.now(),
    updatedAt: doc.updatedAt ?? Date.now(),
    pages: (doc.pages || []).map((p) => ({
      id: p.id,
      name: p.name,
      elements: p.elements || [],
      files: p.files || {},
      appState: {
        viewBackgroundColor: p.appState?.viewBackgroundColor ?? "#ffffff",
      },
      viewport: {
        scrollX: p.viewport?.scrollX ?? 0,
        scrollY: p.viewport?.scrollY ?? 0,
        zoom: { value: p.viewport?.zoom?.value ?? 1 },
      },
      ...(p.mindmap ? { mindmap: p.mindmap } : {}),
      ...(p.notebook ? { notebook: p.notebook } : {}),
    })),
  };
}

export function createPageObject(name, partial = {}) {
  return {
    id: partial.id || `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name: String(name || "页面 1").slice(0, 30),
    elements: partial.elements || [],
    files: partial.files || {},
    appState: { viewBackgroundColor: partial.backgroundColor || partial.appState?.viewBackgroundColor || "#ffffff" },
    viewport: partial.viewport || { scrollX: 0, scrollY: 0, zoom: { value: 1 } },
    ...(partial.mindmap ? { mindmap: partial.mindmap } : {}),
    ...(partial.notebook ? { notebook: partial.notebook } : {}),
  };
}

export function createEmptyDocObject(name = "未命名白板") {
  const now = Date.now();
  const page = createPageObject("页面 1");
  return {
    format: WB_FORMAT,
    version: WB_VERSION,
    id: randomId(8),
    name: sanitizeDocName(name),
    activePageId: page.id,
    createdAt: now,
    updatedAt: now,
    pages: [page],
  };
}

function normalizeLoadedDoc(raw, fallbackName) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.pages)) {
    return null;
  }
  const pages = raw.pages.map((p, i) => createPageObject(p?.name || `页面 ${i + 1}`, p));
  if (!pages.length) {
    pages.push(createPageObject("页面 1"));
  }
  const activePageId = pages.some((p) => p.id === raw.activePageId)
    ? raw.activePageId
    : pages[0].id;
  return {
    format: WB_FORMAT,
    version: WB_VERSION,
    id: typeof raw.id === "string" && raw.id ? raw.id : randomId(8),
    name: typeof raw.name === "string" && raw.name ? raw.name : fallbackName,
    activePageId,
    createdAt: raw.createdAt || Date.now(),
    updatedAt: raw.updatedAt || Date.now(),
    pages,
  };
}

export class OfflineDocStore {
  constructor(cloudDir) {
    this.cloudDir = cloudDir;
  }

  ensureDir() {
    fs.mkdirSync(this.cloudDir, { recursive: true });
  }

  listEntries() {
    this.ensureDir();
    const out = [];
    for (const fileName of fs.readdirSync(this.cloudDir)) {
      const parsed = parseRemoteFileName(fileName);
      if (!parsed) {
        continue;
      }
      const full = path.join(this.cloudDir, fileName);
      try {
        const st = fs.statSync(full);
        if (!st.isFile()) {
          continue;
        }
        out.push({ fileName, ...parsed, size: st.size, mtimeMs: st.mtimeMs });
      } catch {
        // ignore
      }
    }
    out.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return out;
  }

  readByFileName(fileName) {
    if (!parseRemoteFileName(fileName) || fileName.includes("/") || fileName.includes("\\")) {
      throw new Error(`非法的白板文件名：${fileName}`);
    }
    const full = path.join(this.cloudDir, fileName);
    const raw = JSON.parse(fs.readFileSync(full, "utf-8"));
    const parsed = parseRemoteFileName(fileName);
    const doc = normalizeLoadedDoc(raw, parsed.name);
    if (!doc) {
      throw new Error(`文件内容不是有效的万象工坊文档：${fileName}`);
    }
    return { fileName, fullPath: full, doc };
  }

  /**
   * 定位目标文件：ref 可为文件名、文件 id、文档名称。
   * 不指定 ref 时取最近修改的文件。
   */
  resolveTarget({ fileName, docName, docId } = {}) {
    const entries = this.listEntries();
    if (fileName) {
      const exact = entries.find((e) => e.fileName === fileName);
      if (exact) {
        return this.readByFileName(exact.fileName);
      }
    }
    if (docId) {
      for (const e of entries) {
        if (e.id === docId) {
          return this.readByFileName(e.fileName);
        }
      }
    }
    if (docName) {
      const clean = String(docName).trim();
      const byParsedName = entries.find((e) => e.name === clean);
      if (byParsedName) {
        return this.readByFileName(byParsedName.fileName);
      }
      for (const e of entries) {
        const { doc } = this.readByFileName(e.fileName);
        if (doc.name === clean) {
          return { fileName: e.fileName, fullPath: path.join(this.cloudDir, e.fileName), doc };
        }
      }
      // 新建命名文件
      const id = randomId(8);
      const fn = buildRemoteFileName(clean, id);
      const doc = createEmptyDocObject(clean);
      doc.id = id;
      return { fileName: fn, fullPath: path.join(this.cloudDir, fn), doc, isNew: true };
    }
    if (entries.length) {
      return this.readByFileName(entries[0].fileName);
    }
    // 目录为空：创建默认文件
    const id = randomId(8);
    const fn = buildRemoteFileName("AI 生成白板", id);
    const doc = createEmptyDocObject("AI 生成白板");
    doc.id = id;
    return { fileName: fn, fullPath: path.join(this.cloudDir, fn), doc, isNew: true };
  }

  saveTarget(target, doc) {
    this.ensureDir();
    const cleanDoc = { ...doc, updatedAt: Date.now() };
    let newFileName = buildRemoteFileName(cleanDoc.name, cleanDoc.id);
    const existing = parseRemoteFileName(target.fileName);
    if (existing && existing.id === cleanDoc.id) {
      // 同名覆盖或同 id 改名时维持规范文件名
      newFileName = buildRemoteFileName(cleanDoc.name, cleanDoc.id);
    }
    let full = path.join(this.cloudDir, newFileName);
    // 若新文件名被别的 id 占用则退回原文件名，避免覆盖其他文件
    if (newFileName !== target.fileName && fs.existsSync(full)) {
      newFileName = target.fileName;
      full = path.join(this.cloudDir, newFileName);
    }
    const tmp = `${full}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 7)}`;
    fs.writeFileSync(tmp, JSON.stringify(serializeDoc(cleanDoc)), "utf-8");
    fs.renameSync(tmp, full);
    if (newFileName !== target.fileName && fs.existsSync(target.fullPath)) {
      try {
        fs.unlinkSync(target.fullPath);
      } catch {
        // ignore
      }
    }
    return { fileName: newFileName, fullPath: full, doc: cleanDoc };
  }

  findPage(doc, args = {}) {
    if (args.pageId) {
      const byId = doc.pages.find((p) => p.id === args.pageId);
      if (byId) {
        return byId;
      }
      const byNameForId = doc.pages.find((p) => p.name === args.pageId);
      if (byNameForId) {
        return byNameForId;
      }
      throw new Error(`找不到页面 pageId=${args.pageId}`);
    }
    if (args.pageName) {
      const byName = doc.pages.find((p) => p.name === args.pageName);
      if (!byName) {
        throw new Error(`找不到名称为「${args.pageName}」的页面`);
      }
      return byName;
    }
    return doc.pages.find((p) => p.id === doc.activePageId) || doc.pages[0];
  }
}

function pageSummary(p, activePageId) {
  return {
    id: p.id,
    name: p.name,
    elements: (p.elements || []).filter((e) => !e.isDeleted).length,
    hasMindmap: !!(p.mindmap && p.mindmap.rootId && p.mindmap.nodes?.[p.mindmap.rootId]),
    hasNotebook: !!(p.notebook && Array.isArray(p.notebook.notes) && p.notebook.notes.length),
    isActive: p.id === activePageId,
  };
}

function replacePageInDoc(doc, pageId, nextPage) {
  return {
    ...doc,
    pages: doc.pages.map((p) => (p.id === pageId ? { ...p, ...nextPage } : p)),
    updatedAt: Date.now(),
  };
}

function applyElementsPlacement(existingElements, newElements, mode) {
  const aliveExisting = (existingElements || []).filter((e) => !e.isDeleted);
  if (mode === "replace") {
    return newElements;
  }
  let minX = Infinity;
  let minY = Infinity;
  for (const el of newElements) {
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
  }
  let dx = -minX;
  let dy = -minY;
  if (aliveExisting.length) {
    let maxX = -Infinity;
    let baseY = Infinity;
    for (const el of aliveExisting) {
      maxX = Math.max(maxX, el.x + (el.width || 0));
      baseY = Math.min(baseY, el.y);
    }
    dx = maxX + 80 - minX;
    dy = baseY - minY;
  }
  const moved = newElements.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy }));
  return [...aliveExisting, ...moved];
}

/**
 * 在离线文档上执行工具（要求参数已是结构化结果，LLM 编排由上层完成后再调用）。
 * 返回 { result, nextDoc, dirty }（dirty=false 表示只读无需写盘）。
 */
export function executeOfflineToolOnDoc(store, target, toolName, args = {}) {
  const doc = target.doc;
  const touch = (nextDoc, result) => ({ dirty: true, nextDoc, result });

  switch (toolName) {
    case "wb_status":
      return {
        dirty: false,
        result: {
          ok: true,
          live: false,
          mode: "offline-file",
          cloudDir: store.cloudDir,
          fileName: target.fileName,
          docId: doc.id,
          name: doc.name,
          activePageId: doc.activePageId,
          pageCount: doc.pages.length,
        },
      };
    case "wb_list_pages":
      return {
        dirty: false,
        result: {
          fileName: target.fileName,
          docId: doc.id,
          name: doc.name,
          activePageId: doc.activePageId,
          pages: doc.pages.map((p) => pageSummary(p, doc.activePageId)),
          live: false,
        },
      };
    case "wb_get_canvas": {
      const page = store.findPage(doc, args);
      const alive = (page.elements || []).filter((e) => !e.isDeleted);
      const summary = alive.map((e) => {
        const boundTexts = (e.boundElements || [])
          .filter((b) => b.type === "text")
          .map((b) => alive.find((t) => t.id === b.id)?.text)
          .filter(Boolean);
        const txt = e.type === "text" ? e.text : boundTexts.join(" ") || undefined;
        const base = {
          id: e.id,
          type: e.type,
          x: Math.round(e.x),
          y: Math.round(e.y),
          width: Math.round(e.width || 0),
          height: Math.round(e.height || 0),
        };
        if (txt) {
          base.text = txt;
        }
        return args.detail === "full" ? { ...base, element: e } : base;
      });
      return {
        dirty: false,
        result: {
          pageId: page.id,
          pageName: page.name,
          count: alive.length,
          elements: summary,
          live: false,
        },
      };
    }
    case "wb_create_page": {
      const name = String(args.name || `页面 ${doc.pages.length + 1}`).slice(0, 30);
      const page = createPageObject(name, { backgroundColor: args.backgroundColor || "#ffffff" });
      const activate = args.activate !== false;
      const nextDoc = {
        ...doc,
        pages: [...doc.pages, page],
        activePageId: activate ? page.id : doc.activePageId,
        updatedAt: Date.now(),
      };
      return touch(nextDoc, { ok: true, pageId: page.id, name, activePageId: nextDoc.activePageId, live: false });
    }
    case "wb_switch_page": {
      const targetPage = store.findPage(doc, { pageId: args.pageId, pageName: args.pageName });
      return touch(
        { ...doc, activePageId: targetPage.id, updatedAt: Date.now() },
        { ok: true, activePageId: targetPage.id, name: targetPage.name, live: false },
      );
    }
    case "wb_rename_page": {
      const p = store.findPage(doc, args);
      const newName = String(args.name || "").trim().slice(0, 30);
      if (!newName) {
        throw new Error("页面名称不能为空");
      }
      return touch(
        replacePageInDoc(doc, p.id, { name: newName }),
        { ok: true, pageId: p.id, name: newName, live: false },
      );
    }
    case "wb_draw_shapes":
    case "wb_insert_mermaid": {
      let mode = args.mode || "append";
      let targetPageId = args.pageId || doc.activePageId;
      let workingDoc = doc;
      let createdPage = null;
      if (mode === "newPage") {
        createdPage = createPageObject(args.pageName || args.name || "AI 生成图形", {
          backgroundColor: args.backgroundColor || "#ffffff",
        });
        workingDoc = { ...doc, pages: [...doc.pages, createdPage], activePageId: createdPage.id };
        targetPageId = createdPage.id;
        mode = "append";
      }
      const page = workingDoc.pages.find((p) => p.id === targetPageId) || workingDoc.pages[0];
      targetPageId = page.id;

      let built;
      if (Array.isArray(args.convertedElements) && args.convertedElements.length) {
        built = { elements: args.convertedElements, files: args.files || {} };
      } else if (toolName === "wb_insert_mermaid" || args.mermaid) {
        const code = args.code || args.mermaid;
        built = parseSimpleFlowchartOffline(code);
      } else {
        built = buildElementsFromSkeletonOffline(args.elements);
      }
      const bg = args.backgroundColor || page.appState?.viewBackgroundColor || "#ffffff";
      const adaptedBuiltElements = adaptElementsForBackground(built.elements, bg);
      const finalElements = applyElementsPlacement(page.elements, adaptedBuiltElements, mode);
      const files = { ...(page.files || {}), ...(built.files || {}) };
      let nextDoc = replacePageInDoc(workingDoc, targetPageId, {
        elements: finalElements,
        files,
        appState: { ...(page.appState || {}), viewBackgroundColor: bg },
      });
      if (createdPage) {
        nextDoc = { ...nextDoc, activePageId: createdPage.id };
      }
      return touch(nextDoc, {
        ok: true,
        pageId: targetPageId,
        added: finalElements.length - (mode === "append" ? (page.elements || []).filter((e) => !e.isDeleted).length : 0),
        totalElements: finalElements.length,
        mode: args.mode || "append",
        live: false,
      });
    }
    case "wb_update_elements": {
      const page = store.findPage(doc, args);
      const patches = new Map((args.patches || []).map((p) => [p.id, p]));
      const nextElements = (page.elements || []).map((el) => {
        const patch = patches.get(el.id);
        if (!patch) {
          return el;
        }
        const next = { ...el };
        for (const k of ["x", "y", "width", "height", "opacity", "strokeWidth"]) {
          if (typeof patch[k] === "number") {
            next[k] = patch[k];
          }
        }
        for (const k of ["strokeColor", "backgroundColor"]) {
          if (typeof patch[k] === "string") {
            next[k] = patch[k];
          }
        }
        next.version = (next.version || 1) + 1;
        next.versionNonce = Math.floor(Math.random() * 2_000_000_000) + 1;
        next.updated = Date.now();
        if (typeof patch.text === "string") {
          if (next.type === "text") {
            next.text = patch.text;
            next.originalText = patch.text;
          } else {
            const boundId = (next.boundElements || []).find((b) => b.type === "text")?.id;
            if (boundId) {
              next.__textUpdate = { boundId, text: patch.text };
            }
          }
        }
        return next;
      });
      const textUpdates = new Map(nextElements.filter((e) => e.__textUpdate).map((e) => [e.__textUpdate.boundId, e.__textUpdate.text]));
      const cleaned = nextElements.map((el) => {
        if (el.__textUpdate) {
          const copy = { ...el };
          delete copy.__textUpdate;
          return copy;
        }
        if (textUpdates.has(el.id) && el.type === "text") {
          return { ...el, text: textUpdates.get(el.id), originalText: textUpdates.get(el.id) };
        }
        return el;
      });
      return touch(
        replacePageInDoc(doc, page.id, { elements: cleaned }),
        { ok: true, pageId: page.id, updated: (args.patches || []).length, live: false },
      );
    }
    case "wb_delete_elements": {
      const page = store.findPage(doc, args);
      const removeIds = new Set(args.ids || []);
      // 一并删除绑定在目标元素上的 label 文本
      for (const el of page.elements || []) {
        if (removeIds.has(el.id)) {
          for (const b of el.boundElements || []) {
            if (b.type === "text") {
              removeIds.add(b.id);
            }
          }
        }
      }
      const remaining = (page.elements || [])
        .filter((e) => !removeIds.has(e.id))
        .map((el) =>
          Array.isArray(el.boundElements)
            ? { ...el, boundElements: el.boundElements.filter((b) => !removeIds.has(b.id)) }
            : el,
        );
      return touch(
        replacePageInDoc(doc, page.id, { elements: remaining }),
        { ok: true, deleted: (page.elements || []).length - remaining.length, remaining: remaining.length, live: false },
      );
    }
    case "wb_clear_page": {
      if (args.confirm !== true) {
        throw new Error("清空页面属于危险操作，必须显式传 confirm=true");
      }
      const page = store.findPage(doc, args);
      return touch(
        replacePageInDoc(doc, page.id, { elements: [] }),
        { ok: true, pageId: page.id, cleared: (page.elements || []).length, live: false },
      );
    }
    case "wb_get_mindmap": {
      const page = store.findPage(doc, args);
      const mm = page.mindmap || null;
      return {
        dirty: false,
        result: {
          pageId: page.id,
          pageName: page.name,
          structure: mm?.structure || "mindmap",
          nodeCount: mm ? countMindMapNodes(mm) : 0,
          ...(args.format === "json" ? { mindmap: mm } : { outline: mm ? mindMapDataToOutline(mm) : "" }),
          live: false,
        },
      };
    }
    case "wb_set_mindmap": {
      let workingDoc = doc;
      let page;
      if (args.mode === "new" || args.pageMode === "new") {
        page = createPageObject(args.pageName || "AI 思维脑图");
        workingDoc = { ...doc, pages: [...doc.pages, page], activePageId: page.id };
      } else {
        page = store.findPage(doc, args);
      }
      const structure = args.structure || "mindmap";
      let mm = args.tree
        ? treeToMindMapData(args.tree, structure)
        : outlineToMindMapData(args.outline || "", structure, args.rootText);
      if (args.merge && page.mindmap && page.mindmap.nodes) {
        const parentId = args.parentText ? findMindMapNodeByText(page.mindmap, args.parentText) : null;
        mm = mergeMindMaps({ structure, ...page.mindmap }, mm, parentId);
      }
      return touch(
        replacePageInDoc(workingDoc, page.id, { mindmap: mm }),
        { ok: true, pageId: page.id, nodeCount: countMindMapNodes(mm), structure: mm.structure, merge: !!args.merge, live: false },
      );
    }
    case "wb_get_notebook": {
      const page = store.findPage(doc, args);
      const nb = page.notebook || emptyNotebook();
      let list = nb.notes || [];
      if (args.folderTitle) {
        const fids = new Set(nb.folders.filter((f) => f.title === args.folderTitle).map((f) => f.id));
        list = list.filter((n) => fids.has(n.folderId));
      }
      if (args.noteId) {
        const n = nb.notes.find((x) => x.id === args.noteId);
        if (!n) {
          throw new Error(`找不到笔记 noteId=${args.noteId}`);
        }
        return {
          dirty: false,
          result: { pageId: page.id, note: n, folder: nb.folders.find((f) => f.id === n.folderId) || null, live: false },
        };
      }
      return {
        dirty: false,
        result: {
          pageId: page.id,
          activeNoteId: nb.activeNoteId,
          folders: nb.folders || [],
          notes: list.map((n) => ({
            id: n.id,
            title: n.title,
            emoji: n.emoji,
            folderId: n.folderId,
            chars: (n.markdown || "").length,
            ...(args.includeContent ? { markdown: n.markdown } : {}),
          })),
          live: false,
        },
      };
    }
    case "wb_write_note": {
      const page = store.findPage(doc, args);
      const res = upsertNote(page.notebook || null, {
        markdown: args.markdown || "",
        title: args.title,
        folderTitle: args.folderTitle,
        emoji: args.emoji,
        noteId: args.noteId,
        action: args.action || (args.noteId ? "rewrite" : "create"),
      });
      return touch(
        replacePageInDoc(doc, page.id, { notebook: res.notebook }),
        { ok: true, pageId: page.id, noteId: res.noteId, title: res.title, action: res.action, live: false },
      );
    }
    default:
      throw new Error(`离线模式不支持该工具：${toolName}`);
  }
}
