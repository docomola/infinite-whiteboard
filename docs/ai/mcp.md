# MCP 服务 · 对接其他 AI Agent

无限白板提供标准 Model Context Protocol（MCP）服务端，支持 **stdio（本地子进程）** 与 **Streamable HTTP（远程 HTTP）** 两种传输方式，无需安装 `@modelcontextprotocol/sdk`（协议处理器为零依赖原生实现）。

- 协议版本：默认 `2025-06-18`，自动兼容 `2025-03-26`、`2024-11-05`。
- 服务能力声明（Capabilities）：`tools`、`prompts`、`resources`（`listChanged: false`）。
- 服务标识：`serverInfo.name = "infinite-whiteboard"`，并内置 `instructions` 引导模型先勘察现场、画完截图自检。

## 方式一：stdio（推荐给 Claude Desktop、Cursor、WorkBuddy 等本地客户端）

入口脚本：`excalidraw/scripts/wb-mcp.mjs`。

特点：
- stdin 按换行分隔读取 JSON-RPC 消息（`Content-Length` 头格式不支持，主流新版客户端均使用换行 JSON）；stdout **只输出协议 JSON**，所有诊断日志输出到 stderr。
- `initialize`、`ping`、`tools/list`、`resources/list`、`prompts/list` 等请求在本地即时响应。
- `tools/call` 与 `resources/read` 自动发现并转发到本机正在运行的白板桥接服务（HTTP），因此**请先启动白板**（vite dev / vite preview / `wb-ai-server.mjs`）。
- 如果桥接服务临时未启动，stdio 进程不会崩溃退出：仍能正常响应 `initialize` 和 `tools/list`，调用具体工具时返回 `isError: true` 与「请先启动无限白板服务」的可读提示，方便 Agent 理解原因。若启动时连不上但运行中桥接恢复了，后续调用也会自动重连（失败后会重新解析连接地址并重试一次）。

### 客户端配置示例

脚本路径（按你的实际工程路径调整，推荐用绝对路径）：
`E:/工程/无限白板项目/excalidraw/scripts/wb-mcp.mjs`

Claude Desktop / Cursor / CodeBuddy / WorkBuddy 的 `mcp.json` 片段：

```json
{
  "mcpServers": {
    "infinite-whiteboard": {
      "command": "node",
      "args": ["E:/工程/无限白板项目/excalidraw/scripts/wb-mcp.mjs"],
      "env": {
        "WB_BRIDGE_URL": "http://127.0.0.1:3001"
      }
    }
  }
}
```

环境变量说明：
- `WB_BRIDGE_URL`：可选。指定白板桥接服务地址（如 `http://127.0.0.1:3001` 或远程独立服务 `http://192.168.1.20:4180`）。不设置时自动依次探测 `4174`、`3001`、`4180`、`4173`、`5173` 以及系统临时目录下的最近活跃指针文件 `infinite-whiteboard-bridge.json`。
- `WB_AI_TOKEN`：可选。Bearer 令牌。本机连接时默认自动从目标桥接 `/health` 返回的 `tokenFile` 路径读取令牌，无需手动填写；连接远程独立服务器时需要显式配置。

## 方式二：Streamable HTTP（推荐给远程 Agent 与插件平台）

端点：`POST http://127.0.0.1:3001/api/ai/mcp`（别名 `/api/ai/v1/mcp` 也可用）。

协议细节：
- 采用无状态（stateless）Streamable HTTP：请求头 `Content-Type: application/json`，建议带 `Accept: application/json, text/event-stream`。
- 服务端直接返回 `application/json` 响应（批量请求返回 JSON 数组；纯通知请求返回 HTTP 202 空响应）。
- 外部客户端必须携带 `Authorization: Bearer <TOKEN>`，否则返回 HTTP 401。白板网页内的同源请求在非严格模式下自动放行。

`mcp-remote` 或直接支持 Streamable HTTP 的客户端配置示例：

```json
{
  "mcpServers": {
    "infinite-whiteboard-http": {
      "type": "http",
      "url": "http://127.0.0.1:3001/api/ai/mcp",
      "headers": {
        "Authorization": "Bearer 这里替换成你的令牌"
      }
    }
  }
}
```

通过 curl 快速自测：

```bash
TOKEN=$(node -e "console.log(require('./_excalidraw_builds/cloud-local-r9-dev/.wb-ai-bridge.json').token)")
curl -X POST http://127.0.0.1:3001/api/ai/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## 19 个内置工具（MCP `tools/list` 与 OpenAPI、前端 SDK 同源）

所有工具均以 `wb_` 前缀命名，参数经过统一的 JSON Schema 校验（参数不合法时以 `isError: true` 返回中文校验错误，模型可据此自行修正重试）。

### 现场勘察与页面管理

- `wb_status`：查看当前是否有在线画布、文档 ID/名称、当前模式（`whiteboard`/`mindmap`/`notebook`）、活跃页面、元素数量、保存状态。只读。
- `wb_list_pages`：列出文档全部页面（`id`、`name`、图形数、是否有脑图/笔记）。可选参数 `fileName` / `docName` 查看指定文件。只读。
- `wb_create_page`：新建页面。参数 `name`、`activate`（默认 true）、`backgroundColor`。
- `wb_switch_page`：切换当前页。参数 `pageId` 或 `pageName`。
- `wb_rename_page`：重命名页面。参数 `pageId`（或 `pageName` 指定原页面）与 `name`。

### 白板图形绘制与编辑

- `wb_draw_shapes`：画骨架图形数组 `elements`，或直接传 `prompt` 让服务端模型生成。支持 `mode`（`append` 默认追加到右侧空白处 / `replace` 替换 / `newPage` 新建页）、`pageId`、`pageName`、`backgroundColor`、`channel`（`auto`/`mermaid`/`skeleton`）、`requestId`（幂等键）。
- `wb_insert_mermaid`：直接插入 Mermaid 代码 `code`（支持 `flowchart`、`sequenceDiagram`、`stateDiagram`、`erDiagram`、`classDiagram`、`gantt` 等官方转换器支持的全部类型），或传 `prompt` 让模型生成。支持 `mode` 等放置参数。
- `wb_get_canvas`：读取画布元素概要（类型、位置、尺寸、文字、绑定关系）。参数 `pageId`、`detail`（`summary` 默认 / `full` 返回完整字段）。自检前先调它。
- `wb_update_elements`：按 id 批量修改元素位置、大小、颜色或文字。参数 `patches: [{ id, x?, y?, width?, height?, strokeColor?, backgroundColor?, text?, opacity?, strokeWidth? }]`。容器改 `text` 会自动同步其绑定文字元素。
- `wb_delete_elements`：按 `ids: [...]` 删除指定元素（自动连带删除其绑定文字并清理箭头引用）。危险操作，仅删自己刚画错的对象，不要批量乱删用户内容。
- `wb_clear_page`：清空指定页面所有图形。必须显式传 `confirm: true`（否则直接报错拒绝执行），危险操作。
- `wb_undo`：执行一次画布原生撤销（等价 Ctrl+Z），用于撤销刚才画错的一批图形。

### 思维脑图

- `wb_get_mindmap`：读取目标页面脑图。`format` 为 `outline`（默认，Markdown 缩进大纲）或 `json`（完整脑图节点树）。返回 `nodeCount`、`structure`。
- `wb_set_mindmap`：写入思维脑图，支持三种方式：`outline`（Markdown 大纲，`#` 标题 + `-` 缩进列表）、`tree`（嵌套节点对象）或 `prompt`（模型生成）。参数：
  - `structure`：`mindmap`（中心放射，默认）/ `logic`（逻辑图）/ `org`（组织架构图）
  - `merge`：true 时合并到目标页已有脑图（不覆盖原有分支），配合 `parentText` 可挂到指定文字节点下
  - `mode`：`current`（当前页）/ `new`（新建页面写入，`pageName` 命名）

### 笔记本（Markdown 笔记）

- `wb_get_notebook`：读取笔记列表与分组结构，默认不含正文（节省 token）；传 `includeContent: true` 返回正文，传 `noteId` 精确取一篇（含所在 `folder`），传 `folderTitle` 按分组筛选。
- `wb_write_note`：写笔记。支持传 `markdown` 直接写入，或传 `prompt` 由模型生成/加工。参数：
  - `action`：`create`（新建，默认）/ `rewrite`（改写整篇）/ `polish`（润色）/ `summarize`（总结）/ `expand`（扩写）/ `todo`（整理为待办清单）
  - 非 `create` 动作时通过 `noteId` 指定目标笔记（不传则改当前活跃笔记），未找到目标时安全降级为新建，不会覆盖无关笔记
  - 可选 `title`、`folderTitle`（分组不存在自动创建）、`emoji`

### 截图自检与统一入口

- `wb_export_view`：把指定页面导出为 PNG 截图（需实时浏览器）。参数 `pageId`、`maxWidth`（默认 1600）、`backgroundColor`。
  - **MCP 下直接返回双内容块**：`{ type: "image", data: "<base64>", mimeType: "image/png" }` + `{ type: "text", ... }`，支持视觉的模型（Claude / GPT-4o 等）能直接「看见」画布效果，检查是否有重叠、错位、出界。
  - 注意：它返回的是 MCP 标准 `image` 块而非把巨大的 base64 字符串塞进 text，节省模型上下文。
- `wb_generate`：一句话统一生成入口。`kind`（`auto`/`shapes`/`mermaid`/`mindmap`/`note`）、`prompt`、`channel`、`structure`、`merge`、`action`、`title`、`folderTitle`、`mode`、`pageName`、`pageId`。MCP 下走服务端完整生成流水线（带 Mermaid 重试与自动降级），`apply` 默认 true。
- `wb_set_mode`：切换界面模式 `whiteboard` / `mindmap` / `notebook`（部分工具写入对应数据时会自动切到对应模式，一般无需手动调）。

## Prompts 提示词模板（MCP `prompts/list` / `prompts/get`）

- `draw_flowchart`：让 Agent 绘制一个结构清晰的流程图并截图自检。参数 `topic`（必填，流程主题）、`direction`（可选 `LR` 或 `TD`，默认 LR）。
- `architecture_from_code`：根据代码模块职责生成系统架构图。参数 `code_context`（必填，目录结构或模块职责说明）。
- `summarize_note_to_mindmap`：把白板笔记或文本整理为思维脑图。参数见 `prompts/get` 返回的 `arguments` 列表（`text` 或 `noteId` 等）。

## Resources 资源（MCP `resources/list` / `resources/read`）

- `whiteboard://document`：当前白板文档与页面概要 JSON（读取时实时调用 `wb_list_pages`）。
- `whiteboard://schema/elements`：骨架图形元素的完整 JSON Schema（`SKELETON_ELEMENT_SCHEMA`），模型可随时读取以确保生成合法骨架。

## 推荐工作流（写给 Agent 的使用策略）

1. **先看现场**：调 `wb_status` 和 `wb_list_pages` 确认当前打开的文档、页面和模式。如果当前页已有用户的图，**务必**新建页面（`mode: "newPage"` + `pageName`）而不是清空覆盖。
2. **选对工具**：
   - 标准流程图/时序图/状态图/ER 图：优先 `wb_insert_mermaid` 或 `wb_draw_shapes({ prompt, channel: "mermaid" })`。
   - 自定义布局、多区块架构图、矩阵图、卡片式示意图：`wb_draw_shapes` 传骨架 `elements`（颜色与排版技巧见 `schemas.md` 或 `whiteboard-draw` Skill）。
3. **视觉自检闭环**：画完调 `wb_export_view` 看 PNG 截图 → 发现文字重叠或连线交叉时，用 `wb_update_elements` 调整坐标尺寸，或 `wb_delete_elements` 删除局部重画。
4. **保护用户数据**：绝不在未经用户明确同意时调用 `wb_clear_page` 或 `wb_delete_elements` 删除非本次生成的元素。
