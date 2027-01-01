/**
 * 无限白板 AI 工具清单（单一数据源）。
 *
 * 纯 ESM 模块，不依赖 Node 或浏览器 API，可同时被：
 *  - 浏览器端 registry.ts（执行 handler / window.WBAI.tools()）
 *  - 本地桥接 HTTP 服务（REST 路由与 OpenAPI 3.1 生成）
 *  - MCP Server（tools/list 与 tools/call）
 *  - wb CLI（自动补全与 --help 文档）
 * 共同引用，保证四处接口定义永不脱节。
 */

const str = (description, extra = {}) => ({ type: "string", ...(description ? { description } : {}), ...extra });
const bool = (description) => ({ type: "boolean", ...(description ? { description } : {}) });
const num = (description, extra = {}) => ({ type: "number", ...(description ? { description } : {}), ...extra });
const obj = (properties, required = [], extra = {}) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: true,
  ...extra,
});

/** 骨架元素 Schema（简化描述，供 Agent 直接画图时参考） */
export const SKELETON_ELEMENT_SCHEMA = {
  type: "object",
  description:
    "简化骨架元素。type 支持 rectangle/ellipse/diamond/text/arrow/line；容器文字用 label（字符串或 {text}），独立文字用 text；箭头用 start/end 指定 {id} 绑定或坐标；坐标为相对坐标，服务端会自动平移到空白区域。",
  properties: {
    type: { type: "string", enum: ["rectangle", "ellipse", "diamond", "text", "arrow", "line"] },
    id: str("自定义逻辑 id（供箭头 start/end 的 id 引用）"),
    x: num("横坐标"),
    y: num("纵坐标"),
    width: num("宽度（text 可省略）"),
    height: num("高度（text 可省略）"),
    text: str("文字内容（type=text 必填；容器也可写 text 作为 label 简写）"),
    label: {
      description: "容器/箭头标签，字符串或 {text, fontSize, color}",
      anyOf: [
        { type: "string" },
        obj({ text: str(), fontSize: num(), color: str() }, ["text"]),
      ],
    },
    points: { type: "array", items: { type: "array", items: { type: "number" } }, description: "line 的相对点集 [[0,0],[dx,dy]]" },
    start: { description: "箭头起点：{id:'逻辑id'} 或 {x,y} 或 [x,y]" },
    end: { description: "箭头终点：{id:'逻辑id'} 或 {x,y} 或 [x,y]" },
    startArrowhead: { type: ["string", "null"] },
    endArrowhead: { type: ["string", "null"] },
    strokeColor: str("描边色，如 #1e1e1e / #ffffff / #1971c2"),
    backgroundColor: str("填充色，如 transparent / #a5d8ff / #ffd8a8"),
    fillStyle: { type: "string", enum: ["solid", "hachure", "cross-hatch"] },
    strokeWidth: num("线宽 1-4"),
    strokeStyle: { type: "string", enum: ["solid", "dashed", "dotted"] },
    roughness: num("手绘感 0-2（默认 1，整齐图表建议 0）"),
    opacity: num("不透明度 0-100"),
    fontSize: num("字号，默认 20"),
    group: str("分组名，同组元素会共享 groupId"),
  },
  required: ["type"],
};

const PAGE_TARGET_PROPS = {
  pageId: str("目标页面 id（不传默认当前活跃页）"),
  mode: { type: "string", enum: ["append", "replace", "newPage"], description: "append 追加到空白区（默认）/ replace 替换该页图形 / newPage 新建独立页面" },
  pageName: str("mode=newPage 时的新页面名称"),
};

export const TOOLS_MANIFEST = [
  {
    name: "wb_status",
    title: "白板状态",
    description: "查询桥接连接状态、当前模式（whiteboard/mindmap/notebook）、当前页面、在线画布客户端数以及命令将走实时画布还是离线文件。",
    inputSchema: obj({}),
    mutating: false,
    http: { method: "GET", path: "/status" },
  },
  {
    name: "wb_list_pages",
    title: "列出页面",
    description: "列出文档全部页面（id、名称、元素数量、是否有脑图/笔记、是否当前页）。",
    inputSchema: obj({}),
    mutating: false,
    http: { method: "GET", path: "/pages" },
  },
  {
    name: "wb_create_page",
    title: "新建页面",
    description: "新建一个白板页面，可指定名称、背景色以及是否切换为当前页。",
    inputSchema: obj({
      name: str("页面名称"),
      activate: bool("是否切换为新页面（默认 true）"),
      backgroundColor: str("画布背景色，如 #ffffff 或 #15151a"),
    }),
    mutating: true,
    http: { method: "POST", path: "/pages" },
  },
  {
    name: "wb_switch_page",
    title: "切换页面",
    description: "按 pageId 或页面名称切换当前活跃页面。",
    inputSchema: obj({ pageId: str(), pageName: str() }),
    mutating: true,
    http: { method: "POST", path: "/switch-page" },
  },
  {
    name: "wb_rename_page",
    title: "重命名页面",
    description: "重命名指定页面（默认当前页）。",
    inputSchema: obj({ pageId: str(), pageName: str(), name: str("新名称", { maxLength: 30 }) }, ["name"]),
    mutating: true,
    http: { method: "POST", path: "/rename-page" },
  },
  {
    name: "wb_get_canvas",
    title: "读取画布图形",
    description: "读取指定页面（默认当前页）的图形概要（id/type/x/y/width/height/text）或完整元素数据，用于画图前看现场与后续精确修改。",
    inputSchema: obj({
      pageId: str(),
      detail: { type: "string", enum: ["summary", "full"], description: "默认 summary（紧凑省 token）" },
      includeMindmap: bool(),
      includeNotes: bool(),
    }),
    mutating: false,
    http: { method: "GET", path: "/canvas" },
  },
  {
    name: "wb_draw_shapes",
    title: "AI 画图 / 插入骨架图形",
    description:
      "向白板绘制图形。三种用法：① 传 prompt 用自然语言让模型生成（可指定 channel=auto/mermaid/skeleton/illustration）；② 直接传 elements 骨架数组（不经过模型，零费用）；③ mode=newPage 新建页面放置。",
    inputSchema: obj({
      prompt: str("自然语言描述要画的图形（未传 elements 时必填）"),
      channel: { type: "string", enum: ["auto", "mermaid", "skeleton", "illustration"], description: "prompt 生成通道，默认 auto（流程图优先 Mermaid，画具体物体/线稿走 illustration 线稿插画，自由卡片用 skeleton）" },
      elements: { type: "array", items: SKELETON_ELEMENT_SCHEMA, description: "直接传入骨架元素数组（与 prompt 二选一）" },
      backgroundColor: str("画布背景色（深色背景建议 #15151a）"),
      ...PAGE_TARGET_PROPS,
      model: str("可选：覆盖默认模型名"),
    }),
    mutating: true,
    http: { method: "POST", path: "/shapes" },
  },
  {
    name: "wb_insert_mermaid",
    title: "插入 Mermaid 图",
    description: "把 Mermaid 代码直接转换为 Excalidraw 可编辑图形插入画布（传 code 时不经过 LLM；也可传 prompt 让模型先写 Mermaid）。支持 flowchart/sequenceDiagram/erDiagram/stateDiagram/classDiagram/gantt 等。",
    inputSchema: obj({
      code: str("Mermaid 代码（可带 ```mermaid 围栏）"),
      prompt: str("用自然语言描述让模型生成 Mermaid（与 code 二选一）"),
      backgroundColor: str(),
      ...PAGE_TARGET_PROPS,
      model: str(),
    }),
    mutating: true,
    http: { method: "POST", path: "/mermaid" },
  },
  {
    name: "wb_update_elements",
    title: "修改已有图形",
    description: "按 id 修改已有图形的位置、尺寸、颜色、透明度或容器文字。",
    inputSchema: obj({
      pageId: str(),
      patches: {
        type: "array",
        minItems: 1,
        items: obj({
          id: str("元素 id"),
          x: num(), y: num(), width: num(), height: num(),
          strokeColor: str(), backgroundColor: str(),
          text: str("新的文字内容"), opacity: num(), strokeWidth: num(),
        }, ["id"]),
      },
    }, ["patches"]),
    mutating: true,
    http: { method: "POST", path: "/update-elements" },
  },
  {
    name: "wb_delete_elements",
    title: "删除指定图形",
    description: "按元素 id 删除图形（会同步移除绑定文字与箭头绑定）。",
    inputSchema: obj({
      pageId: str(),
      ids: { type: "array", items: str(), minItems: 1 },
    }, ["ids"]),
    mutating: true,
    http: { method: "POST", path: "/delete-elements" },
  },
  {
    name: "wb_clear_page",
    title: "清空页面图形",
    description: "清空指定页面的所有白板图形（不影响脑图和笔记）。必须显式传 confirm=true 才会执行；可通过 Ctrl+Z 撤销。",
    inputSchema: obj({ pageId: str(), confirm: bool("必须为 true 才执行") }, ["confirm"]),
    mutating: true,
    dangerous: true,
    http: { method: "POST", path: "/clear-page" },
  },
  {
    name: "wb_get_mindmap",
    title: "读取思维脑图",
    description: "读取指定页面的思维脑图，默认返回紧凑的 Markdown 大纲（省 token）和 structure。",
    inputSchema: obj({
      pageId: str(),
      format: { type: "string", enum: ["outline", "json"], description: "默认 outline" },
    }),
    mutating: false,
    http: { method: "GET", path: "/mindmap" },
  },
  {
    name: "wb_set_mindmap",
    title: "生成 / 写入思维脑图",
    description:
      "写入思维脑图。可直接传 outline（Markdown 大纲，# 为根、- 缩进列表为分支）或 tree（{text, children:[...]}），也可传 prompt 让模型生成。支持 merge=true 合并到现有脑图。",
    inputSchema: obj({
      prompt: str("自然语言主题（用模型生成大纲）"),
      outline: str("Markdown 缩进大纲"),
      tree: obj({ text: str(), children: { type: "array", items: { type: "object" } } }, ["text"]),
      structure: { type: "string", enum: ["mindmap", "logic", "org"], description: "mindmap 思维导图 / logic 逻辑图 / org 组织图，默认 mindmap" },
      merge: bool("是否合并到已有脑图而不是覆盖（默认 false）"),
      pageId: str(),
      mode: { type: "string", enum: ["current", "new"], description: "current 写当前页 / new 新建页面，默认 current" },
      pageName: str(),
      model: str(),
    }),
    mutating: true,
    http: { method: "POST", path: "/mindmap" },
  },
  {
    name: "wb_get_notebook",
    title: "读取笔记本",
    description: "列出指定页面笔记本的分组和笔记（默认不含正文以省 token，传 includeContent=true 或指定 noteId 返回 Markdown 全文）。",
    inputSchema: obj({
      pageId: str(),
      noteId: str("指定笔记 id 时返回该篇完整 markdown"),
      folderTitle: str("只看某个分组"),
      includeContent: bool("是否返回全部笔记 markdown 正文"),
    }),
    mutating: false,
    http: { method: "GET", path: "/notebook" },
  },
  {
    name: "wb_write_note",
    title: "写入 / 改写笔记",
    description:
      "新建一篇 Markdown 笔记或改写已有笔记。可直接传 markdown 正文（不经过模型），也可传 prompt 让模型生成；action 支持 create（默认新建）/ rewrite / polish / summarize / expand / todo（后几种默认改写当前打开笔记）。",
    inputSchema: obj({
      prompt: str("写作要求，如「整理一份周会纪要，包含待办事项」"),
      markdown: str("直接写入的 Markdown 正文（与 prompt 二选一）"),
      title: str("笔记标题（留空自动提取首行标题）"),
      folderTitle: str("分组名称（不存在自动创建）"),
      emoji: str("笔记 Emoji 图标，默认 📝"),
      noteId: str("要改写的笔记 id（不传默认当前打开笔记）"),
      action: { type: "string", enum: ["create", "rewrite", "polish", "summarize", "expand", "todo"] },
      pageId: str(),
      model: str(),
    }),
    mutating: true,
    http: { method: "POST", path: "/notes" },
  },
  {
    name: "wb_export_view",
    title: "导出画布截图 PNG",
    description: "把指定页面（默认当前活跃画布）导出为 PNG 图片。MCP 客户端会同时收到 image 内容块，Agent 可视觉检查刚画的图并修正重叠。需有打开的浏览器画布。",
    inputSchema: obj({
      pageId: str(),
      maxWidth: num("图片最大宽度像素，默认 1600"),
      backgroundColor: str("导出背景色（默认画布背景色）"),
    }),
    mutating: false,
    requiresLive: true,
    http: { method: "POST", path: "/export" },
  },
  {
    name: "wb_generate",
    title: "一句话生成（图形/脑图/笔记）",
    description: "统一的自然语言生成入口：kind 指定 shapes（图形）、mermaid（Mermaid 图）、illustration（线稿插画）、mindmap（脑图）或 note（笔记），不指定时按内容自动判断，生成后直接写入画布。",
    inputSchema: obj({
      prompt: str("自然语言描述", { minLength: 1 }),
      kind: { type: "string", enum: ["auto", "shapes", "mermaid", "illustration", "mindmap", "note"] },
      channel: { type: "string", enum: ["auto", "mermaid", "skeleton", "illustration"] },
      structure: { type: "string", enum: ["mindmap", "logic", "org"] },
      pageId: str(),
      mode: { type: "string", enum: ["append", "replace", "newPage", "current", "new"] },
      pageName: str(),
      title: str("kind=note 时的标题"),
      folderTitle: str("kind=note 时的分组"),
      emoji: str(),
      model: str(),
    }, ["prompt"]),
    mutating: true,
    http: { method: "POST", path: "/generate" },
  },
  {
    name: "wb_set_mode",
    title: "切换工作模式",
    description: "切换顶部模式：whiteboard（白板）/ mindmap（思维脑图）/ notebook（笔记本）。",
    inputSchema: obj({
      mode: { type: "string", enum: ["whiteboard", "mindmap", "notebook"] },
    }, ["mode"]),
    mutating: true,
    requiresLive: true,
    http: { method: "POST", path: "/mode" },
  },
  {
    name: "wb_undo",
    title: "撤销",
    description: "在打开的实时画布上执行一次撤销（等同 Ctrl+Z），可撤回 AI 刚写入的图形。",
    inputSchema: obj({}),
    mutating: true,
    requiresLive: true,
    http: { method: "POST", path: "/undo" },
  },
];

/** 供 MCP 工具列表使用的公开序列化格式 */
export function toMcpToolDescriptors() {
  return TOOLS_MANIFEST.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  }));
}

export function getToolMeta(name) {
  return TOOLS_MANIFEST.find((t) => t.name === name) || null;
}
