# HTTP API · REST、SSE 与 OpenAPI

桥接服务同时内嵌在 Vite dev（默认 `http://127.0.0.1:3001`）、Vite preview（默认 `http://127.0.0.1:4174`）以及独立服务脚本 `scripts/wb-ai-server.mjs`（默认 `http://127.0.0.1:4180`）中。所有接口统一前缀为 `/api/ai/v1`（MCP HTTP 端点为 `/api/ai/mcp`）。

## 鉴权方式

除 `GET /api/ai/v1/health` 外，外部程序调用接口需要携带 Bearer Token：

```bash
curl -H "Authorization: Bearer <TOKEN>" http://127.0.0.1:3001/api/ai/v1/status
```

令牌获取方式（按推荐顺序）：

1. **本机自动读取（CLI/MCP 脚本默认行为）**：请求 `<服务地址>/api/ai/v1/health`（无需鉴权），返回 JSON 中的 `tokenFile` 字段指向 `<WB_CLOUD_DIR>/.wb-ai-bridge.json`，读取其中 `token` 字段即可。CLI 和 MCP stdio 脚本已内置这一逻辑，本机零配置。
2. **浏览器同源请求免令牌**：从白板网页自身发起的同源请求（`Origin` 与 `Host` 一致且 `Sec-Fetch-Site` 不是 `cross-site`）在非 `strictAuth` 模式下自动放行，因此前端面板和 EventSource 不需要配置 token。
3. **手动指定**：查看 `<WB_CLOUD_DIR>/.wb-ai-bridge.json`，或临时设置环境变量 `WB_AI_TOKEN`。
4. 独立服务绑定非回环地址（如 `--host 0.0.0.0`）时自动开启 `strictAuth`，**所有**接口（包括 `/token` 与同源浏览器请求）都要求有效 Bearer Token。详见 `security.md`。

## 通用响应与错误格式

- 成功：HTTP 200，返回工具或生成器结果 JSON 对象。
- 参数不合法：HTTP 400，返回 `{ "error": "中文错误说明" }`。
- 未授权：HTTP 401，返回 `{ "error": "未授权：请携带 Authorization: Bearer <token>..." }`。
- 工具未知：HTTP 404（仅 `/tools/<未知工具>` 或 `/invoke` 时）。
- 需要实时浏览器但未连接：HTTP 409（`NO_LIVE_CANVAS` 场景，错误信息中含 `NO_LIVE_CANVAS` 提示）。
- 内部工具保护：以 `__` 开头的内部工具（如 `__wb_convert`）不允许通过 `/tools/*` 外部调用（返回 403）。

## 核心端点

### 健康检查与状态

- `GET /api/ai/v1/health`：无需鉴权。返回 `{ ok, service: "infinite-whiteboard-ai", version, clients, connectedClients, cloudDir, strictAuth, tokenFile, scriptsDir, mcpStdioPath, cliPath, endpoints }`。
- `GET /api/ai/v1/status`（工具 `wb_status`）：返回当前实时画布状态（`live`、`booted`、`mode`、`docId`、`name`、`activePageId`、`activePageName`、`pageCount`、`viewBackgroundColor`、`elementCount`、`saving`、`dirty`）。
- `GET /api/ai/v1/clients`：列出当前已注册（含最近心跳）的浏览器客户端，用于多标签页场景查看 `clientId`、`docId`、`docName`、`focused`、`connected`。

### 工具调用三种等价写法

以 `wb_draw_shapes` 为例，以下三种方式等价：

```bash
# 方式 A：REST 便捷路径（推荐，路径与 OpenAPI 一一对应）
curl -X POST http://127.0.0.1:3001/api/ai/v1/shapes \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"elements":[{"type":"rectangle","x":100,"y":100,"width":180,"height":70,"label":{"text":"开始"}}],"mode":"newPage","pageName":"API 画图"}'

# 方式 B：通用工具路径（支持自定义注册的扩展工具）
curl -X POST http://127.0.0.1:3001/api/ai/v1/tools/wb_draw_shapes \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"prompt":"画一个三步审批流程图","mode":"newPage","pageName":"审批流"}'

# 方式 C：统一 invoke 入口（body 里用 tool + args）
curl -X POST http://127.0.0.1:3001/api/ai/v1/invoke \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"tool":"wb_draw_shapes","args":{"prompt":"画一个三步审批流程图"},"timeoutMs":120000}'
```

### 全部工具 REST 路径映射

以下均为 `/api/ai/v1` 前缀下的路径：

- `GET /status` → `wb_status`（实时）
- `GET /pages` → `wb_list_pages`（参数 `fileName` / `docName` / `docId` 可指定文件）
- `POST /pages` → `wb_create_page`（body: `{ name, activate?, backgroundColor? }`）
- `POST /switch-page` → `wb_switch_page`（body: `{ pageId }` 或 `{ pageName }`）
- `POST /rename-page` → `wb_rename_page`（body: `{ pageId | pageName, name }`）
- `GET /canvas` → `wb_get_canvas`（query: `pageId`、`detail=summary|full`）
- `POST /shapes` → `wb_draw_shapes`（body: `elements` 骨架数组或 `convertedElements` 正式元素数组或 `prompt`；可选 `mode: append|replace|newPage`、`pageId`、`pageName`、`backgroundColor`、`requestId`、`fileName`）
- `POST /mermaid` → `wb_insert_mermaid`（body: `{ code }` 或 `{ mermaid }` 或 `{ prompt }`；可选 `mode`、`pageId`、`pageName`、`fileName`）
- `POST /update-elements` → `wb_update_elements`（body: `{ patches: [{ id, x?, y?, width?, height?, strokeColor?, backgroundColor?, text?, opacity?, strokeWidth? }], pageId? }`）
- `POST /delete-elements` → `wb_delete_elements`（body: `{ ids: [...], pageId? }`，会自动清理绑定文字）
- `POST /clear-page` → `wb_clear_page`（危险操作，必须显式传 `{ "confirm": true }`，支持 `pageId`）
- `GET /mindmap` → `wb_get_mindmap`（query: `pageId`、`format=outline|json`）
- `POST /mindmap` → `wb_set_mindmap`（body: `{ outline }` 或 `{ tree }` 或 `{ prompt }`，可选 `structure: mindmap|logic|org`、`merge: true`、`parentText`、`mode: current|new`、`pageId`、`pageName`）
- `GET /notebook` → `wb_get_notebook`（query: `pageId`、`noteId`、`folderTitle`、`includeContent=true`）
- `POST /notes` → `wb_write_note`（body: `{ markdown }` 或 `{ prompt }`，可选 `title`、`folderTitle`、`emoji`、`noteId`、`action: create|rewrite|polish|summarize|expand|todo`）
- `POST /export` → `wb_export_view`（body: `{ pageId?, backgroundColor?, maxWidth? }`，返回 `{ ok, mimeType: "image/png", bytes, pngBase64 }`；需实时浏览器）
- `POST /mode` → `wb_set_mode`（body: `{ mode: "whiteboard" | "mindmap" | "notebook" }`）
- `POST /undo` → `wb_undo`（触发画布原生撤销，需实时浏览器）
- `POST /generate` → 统一自然语言生成流水线（见下节）

### 统一生成接口 `POST /api/ai/v1/generate`

该接口直接走服务端生成器（预览、REST、CLI `draw`/`mindmap`/`note`、MCP 提示词模板共用），无需经过 `/invoke` 转发。

请求体字段：

- `prompt`：自然语言描述（必填，除非传了 `mermaidCode`）。
- `kind`：`auto`（默认）| `shapes` | `mermaid` | `mindmap` | `note`。
- `channel`：仅图形有效，`auto`（默认）| `mermaid` | `skeleton`。
- `apply`：布尔值，**默认 true**（生成后直接落盘）；传 `false` 只返回预览包不改动画布。
- `mode`：写入位置。图形支持 `append`（默认，放在现有内容右侧并自动滚动视野过去）| `replace`（清空当前页替换）| `newPage`（新建页）| `current`；脑图支持 `current` | `new`。
- `pageId` / `pageName` / `pageName`（`newPage`/`new` 模式下作为新页面名称）。
- `fileName` / `docName`：指定目标文档文件（未指定则在当前活跃文档上操作；若文件正被浏览器打开，自动路由到对应客户端）。
- `backgroundColor`：画布背景色提示（影响深浅色配色方案选择）。
- `structure`：脑图结构 `mindmap`（放射脑图）| `logic`（逻辑图）| `org`（组织架构图）。
- `merge`：脑图专用，true 表示合并到已有脑图而非覆盖。
- `parentText`：`merge=true` 时指定挂载到哪个现有节点文字下。
- `action`：笔记动作 `create` | `rewrite` | `polish` | `summarize` | `expand` | `todo`。
- `currentMarkdown`：笔记改写/润色时的原文（也可由工具内部自动读取当前笔记）。
- `title` / `folderTitle` / `emoji`：笔记元信息。
- `includePreview`：`apply=true` 时传 true 可同时返回完整 `preview` 包。
- `llm`：本次请求模型覆盖（不影响其他用户与全局配置）：
  ```json
  {
    "provider": "openai",
    "baseUrl": "https://api.deepseek.com/v1",
    "model": "deepseek-chat",
    "apiKey": "sk-...",
    "preset": "deepseek"
  }
  ```
  本机 CLI 后端写法：
  ```json
  { "provider": "cli", "cliTool": "claude", "model": "" }
  ```
  也支持自定义命令模板（字符串或 argv 数组，`{prompt}` 占位符可选；不传占位符则通过 stdin 传入完整提示词）：
  ```json
  { "provider": "cli", "cliCommand": ["node", "my-fake-llm.mjs"], "timeoutMs": 60000 }
  ```
  若请求不带 `llm`：依次使用请求 `apiKey` → 环境变量 `WB_AI_API_KEY` → 服务端配置文件 `<cloudDir>/.wb-ai-provider.json` → 在线客户端心跳上报的默认 `baseUrl/model/provider`（注意：**API Key 绝不会通过浏览器心跳上传**，所以纯服务端离线生成需通过环境变量/配置文件或本次请求传 Key，或使用本机 CLI）。

预览包结构（`apply=false` 时返回）：

- 图形：`{ kind: "shapes", sourceType: "mermaid" | "skeleton", summary, mermaid?, elements: [...正式Excalidraw元素], files: {}, count }`
- 脑图：`{ kind: "mindmap", outline: "# 根节点\n- 分支一\n  - 子节点", structure: "mindmap", chars }`
- 笔记：`{ kind: "note", title, markdown, emoji?, folderTitle?, chars }`

`apply=true` 时返回 `{ ok: true, kind, ..., applied: { ...工具写入结果, live 或 offline, pageId, ... } }`。

### 模型网关与状态接口

- `GET /api/ai/v1/llm/status`：返回服务端是否配置了 API Key（`hasServerKey`，绝不返回明文 Key）及环境默认模型信息。
- `POST /api/ai/v1/llm/chat`：直接对话代理（不走白板工具），body `{ provider, baseUrl, model, apiKey?, messages: [{role, content}], temperature?, responseFormat?, cliTool?, cliCommand? }`。
- `GET /api/ai/v1/cli/detect`：探测本机 PATH 中的 `claude` / `codex` / `gemini` / `ollama` 可执行文件路径（缓存 30 秒）。

### 文档与 Skills 列表接口

- `GET /api/ai/v1/docs`：返回 `{ docsDir, docs: [{ slug, file, title, chars }], skillsDir, skills: [{ name, dir, description }] }`。
- `GET /api/ai/v1/docs/<slug>`：读取单篇 Markdown 文档正文（如 `/api/ai/v1/docs/http-api`），返回 `{ slug, file, content }`。slug 仅允许字母数字和连字符。

## OpenAPI 导入第三方平台

- 地址：`GET http://127.0.0.1:3001/api/ai/v1/openapi.json`（默认 **OpenAPI 3.0.3**，自动将 `type: ["string","null"]` 等联合类型转换为 `nullable: true`，兼容 Dify、Coze 扣子、ChatGPT GPTs Actions、n8n）。
- OpenAPI 3.1 版本：`GET http://127.0.0.1:3001/api/ai/v1/openapi.json?spec=3.1`。
- 导入后在平台鉴权配置中选择「Bearer Token」，填入本机令牌。若平台在远端云端运行（如 Dify 云版 / 扣子云端），`127.0.0.1` 无法访问你的电脑，需要把 `wb-ai-server.mjs` 部署到公网可达地址（配合 HTTPS 反向代理与强令牌）并修改 OpenAPI 的 `servers[0].url`。

## SSE 实时事件与浏览器桥接协议（供二次开发参考）

一般情况下外部调用方只需要 `POST /tools/*`，无需关心内部通道；如果你想实现自己的桥接客户端，机制如下：

1. **订阅事件流**：`GET /api/ai/v1/events?clientId=<自定义ID>`（同源浏览器免 token，外部可用 `?token=<TOKEN>` 或 Bearer 头）。服务端返回 `Content-Type: text/event-stream`，每 20 秒发送 `: keep-alive` 注释行，并发送 `retry: 3000`。
2. **命令事件**：收到 `event: command`（或默认 `data:`  JSON）时数据格式为：
   ```json
   { "requestId": "req_xxx", "tool": "wb_draw_shapes", "args": { "elements": [] }, "internal": false }
   ```
3. **执行并回执**：客户端执行工具后 `POST /api/ai/v1/results`：
   ```json
   { "requestId": "req_xxx", "clientId": "你的clientId", "ok": true, "result": { "ok": true, "added": 12 } }
   ```
   失败时传 `{ "requestId": "req_xxx", "ok": false, "error": "错误信息" }`。
4. **心跳**：客户端每 8 秒 `POST /api/ai/v1/clients/heartbeat`：
   ```json
   { "clientId": "...", "docId": "a1m3irdr", "docName": "工作", "activePageId": "p...", "mode": "whiteboard", "focused": true, "llmDefaults": { "provider": "openai", "baseUrl": "...", "model": "..." } }
   ```
   桥接器超过一定时间未收到心跳或 SSE 断开，会将该客户端标记为离线。

## 离线与实时行为说明

- **实时路径**：浏览器在线时，图形用 Excalidraw 官方 `convertToExcalidrawElements` 和 `@excalidraw/mermaid-to-excalidraw` 转换，保留箭头绑定、文字居中与主题配色，并支持 `Ctrl+Z` 单步撤销整批 AI 操作。
- **离线写入路径**：无在线客户端（且目标文件未被任何浏览器打开）时，桥接器直接把结果写入 `WB_CLOUD_DIR` 下的文档 `.json` 文件（临时文件 + 原子重命名）。离线图形使用内置骨架构造器生成标准 Excalidraw 元素；离线 Mermaid 支持常见 `flowchart` / `graph` 语法的自动分层布局，复杂图（时序图/ER 图等）离线会报错并提示打开浏览器。
- **防覆盖保证**：只要目标文件（`fileName`/`docName`/`docId` 匹配到的文件，或当前活跃文件）的 `docId` 出现在任一在线客户端心跳中，命令一定发给浏览器执行；若浏览器尚未完成启动，宁可报错也不会离线直写磁盘文件。
- **幂等重试**：给写操作带上固定 `requestId`（如 `req_20261227_001`），网络超时后用同一个 `requestId` 重试不会重复插入图形。返回结果中若命中缓存会带 `deduplicated: true`（注意：幂等缓存有效期为 10 分钟，自动化测试每轮请生成新的 `requestId`）。
- **有效画布底色与对比度**：`wb_status`、`wb_get_canvas` 及客户端心跳中的 `backgroundColor` 返回主题修正后的实际画布底色（深色主题且存储背景为纯白时为 `#15151a`）。AI 新增图形会按该底色自动做描边/箭头/文字对比度适配，并将新图放置在未被 AI 面板与右侧属性栏遮挡的可视区域中心。
- **多标签页精准路由**：本机同时打开多个白板标签页时，传 `clientId`（来自 `/api/ai/v1/clients` 列表，或在工具 `args.clientId` 中指定）可把命令精确发给指定标签页；不传时桥接器按「窗口聚焦优先、最近活跃优先」挑选在线标签页。应用内 AI 面板会自动携带本标签页的 `clientId` 与 `pageId`，保证点哪页生成到哪页。
