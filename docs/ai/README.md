# 无限白板 AI · 总览与快速开始

无限白板内置四大 AI 开放能力：**自然语言画图形/流程图/架构图**、**MCP 服务对接外部 AI Agent**、**CLI 与本机 AI 命令行协同远程生成**、**开放 SDK / 接口文档 / Agent Skills**。

所有能力共用同一套工具清单（19 个内置工具）和同一条生成流水线，前端面板、HTTP REST、MCP、`wb` CLI 的行为保持一致。

## 四大能力一览

- **AI 菜单栏与自然语言画图**
  - 顶部菜单栏「AI」入口，内置三页签「AI 助手」面板：图形 / 脑图 / 笔记。
  - 双生成通道：Mermaid 官方转换通道（流程图、时序图、状态图、ER 图、类图等）+ 骨架 JSON 通道（自由布局、架构图、矩阵、示意图）。
  - `auto` 自动通道下流程/架构/时序类需求优先尝试 Mermaid，失败自动把错误回喂模型修正（最多 3 次），仍失败自动降级骨架 JSON。
  - 支持「生成预览（SVG 缩略图 + 源码/大纲）→ 应用 / 重新生成 / 丢弃」和「自动应用」两种模式，写入后支持 Ctrl+Z 或面板「撤销」单步回退。

- **MCP 服务（Model Context Protocol）**
  - stdio 模式：`scripts/wb-mcp.mjs`，一行一个 JSON-RPC 消息，适合 Claude Desktop、Cursor、CodeBuddy 等本地 Agent。
  - Streamable HTTP 模式：`POST /api/ai/mcp`（无状态 JSON 响应，兼容 SSE Accept 头），适合远程 Agent 与插件平台。
  - 19 个 `wb_*` 工具 + 3 个内置 Prompt 模板（`draw_flowchart`、`architecture_from_code`、`summarize_note_to_mindmap`），`wb_export_view` 直接返回 MCP `image` 内容块供模型视觉自检。

- **CLI、本机 AI 软件与独立远程服务**
  - `wb` 命令行：`scripts/wb-cli.mjs`，覆盖 `doctor`、`tools`、`call`、`pages`、`switch`、`canvas`、`draw`、`mermaid`、`mindmap`、`note`、`export`。
  - 本机 AI CLI 作为模型后端：直接调用已登录的 `claude`、`codex`、`gemini`、`ollama` 命令行，**无需填写 API Key**；也支持自定义 `cliCommand` 模板。
  - 管道组合：其他 AI 软件输出 Mermaid / Markdown 大纲 / Markdown 正文，通过管道传给 `wb mermaid --stdin`、`wb mindmap --stdin`、`wb note --stdin` 直接落板。
  - 独立服务器脚本：`scripts/wb-ai-server.mjs`（零第三方依赖，原生 `node:http`），单进程托管静态页面 + 云端文件接口 + AI REST/SSE + MCP HTTP，可部署到局域网或服务器供远程 Agent 调用。

- **开放接口、SDK 与 Agent Skills**
  - 浏览器全局 SDK：`window.WBAI`（`invoke`、`tools`、`register`、`on`、`off`、`context`、`generate`、`version`，同时挂载 `window.WBAI.v1`）。
  - 自定义工具注册：通过 `WBAI.register({ name, description, inputSchema, handler })` 注册的工具，浏览器端可直接调用，外部也可通过桥接 `POST /api/ai/v1/tools/<name>` 或 `/invoke` 触发。
  - OpenAPI 规范：`GET /api/ai/v1/openapi.json`（默认 OpenAPI 3.0.3，兼容 Dify / Coze 扣子 / GPTs / n8n 直接导入；加 `?spec=3.1` 获取 3.1.0）。
  - 3 套标准 Agent Skills：`excalidraw/skills/` 下的 `whiteboard-draw`、`whiteboard-mindmap`、`whiteboard-notes`。

## 架构与工作原理（简版）

外部世界（Agent / CLI / 面板）与画布之间通过本地桥接服务连接，桥接服务内嵌在 Vite dev、Vite preview 或 `wb-ai-server.mjs` 中：

1. **实时模式（浏览器在线）**：浏览器通过 `GET /api/ai/v1/events`（SSE）长连接接收 `command` 事件，在浏览器内串行执行工具（使用官方 `convertToExcalidrawElements` 与 `parseMermaidToExcalidraw`），完成后 `POST /api/ai/v1/results` 回执给桥接器，桥接器再返回给调用方。
2. **离线模式（无浏览器在线）**：对非 `requiresLive` 工具（如 `wb_draw_shapes` 骨架模式、`wb_insert_mermaid` 简单流程图、`wb_set_mindmap`、`wb_write_note`、`wb_create_page` 等），桥接器直接读写 `WB_CLOUD_DIR` 下的 `.json` 文档文件（格式与云端同步完全一致），下次在浏览器打开该文件即可看到结果。
3. **防覆盖保护**：如果目标文件正被某个在线浏览器客户端打开，桥接器强制把命令路由给该客户端实时执行，绝不直接改磁盘文件（避免浏览器 30 秒自动保存把外部写入覆盖掉）。
4. **幂等保护**：同一个 `requestId` 在 10 分钟内重复提交（包括并发重试）只会真正执行一次，超时重试不会把图形画两遍。
5. **多客户端路由**：在线浏览器每 8 秒心跳上报 `docId / docName / activePageId / mode / focused`（不上报 API Key）。未指定目标时优先发给「聚焦且最近活跃」的客户端；指定了 `fileName / docName / docId` 时优先发给正打开该文档的客户端。也可用 `clientId` 精确指定标签页。

## 五分钟快速开始

### 1. 在网页里直接用（零配置）

1. 启动开发服务或生产预览（在 `excalidraw/excalidraw-app` 目录）：
   ```bash
   # 开发模式（端口 3001）
   VITE_APP_ENABLE_ESLINT=false node node_modules/vite/bin/vite.js --port 3001 --host 127.0.0.1 --strictPort
   ```
2. 浏览器打开 `http://127.0.0.1:3001/`，点击顶部菜单 **AI → 模型与 API 设置…**：
   - 选择预设（DeepSeek / 通义千问 / Kimi / 智谱 / OpenAI / Ollama HTTP 等），填入 Base URL、模型名和 API Key，点「测试连接」后保存。
   - 或者：如果你电脑已安装并登录 `claude` CLI，直接选「本机 CLI · Claude Code」，无需任何 API Key。
   - API Key 默认**只保存在当前页面内存中**（刷新即失效）；只有勾选「记住 Key（保存在本机浏览器）」才会写入 `localStorage`。
3. 点击 **AI → AI 助手面板**，输入「画一个用户登录流程图，包含账号密码校验分支」，点击「生成预览」，确认缩略图无误后点「应用到画布」。

### 2. 命令行 30 秒体验

在 `excalidraw/` 目录执行（本机运行时 CLI 会自动探测端口并读取令牌文件）：

```bash
# 体检：查看桥接服务、在线客户端、本机已安装的 AI CLI
node scripts/wb-cli.mjs doctor

# 用服务端模型配置画一张流程图到新页面
node scripts/wb-cli.mjs draw --prompt "画一个订单支付流程图" --channel mermaid --new-page "支付流程"

# 不经过大模型，直接插入 Mermaid 或 Markdown 大纲
node scripts/wb-cli.mjs mermaid --code "flowchart LR; A[开始] --> B{条件}; B -->|是| C[通过]; B -->|否| D[重试]" --new-page "Mermaid直插"
node scripts/wb-cli.mjs mindmap --outline "# 产品规划\n- 目标\n  - 提升留存\n- 里程碑\n  - Q1 发布" --new-page "产品脑图"
```

### 3. 接入 Claude Desktop / Cursor（MCP stdio）

在 MCP 配置中加入：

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

配置好后在 Agent 里说：「用 infinite-whiteboard 工具在我的白板上画一个微服务架构图，画完截图检查一下布局」。详见 [MCP 服务文档](./mcp.md)。

## 文档索引

- `README.md`（本篇）：总览、原理与快速开始
- `http-api.md`：REST API、SSE 事件、OpenAPI 导入、离线与防覆盖规则
- `mcp.md`：MCP stdio / Streamable HTTP 配置、工具与 Prompts、客户端配置示例
- `cli.md`：`wb` CLI 全部子命令、本机 AI CLI 后端、管道玩法、`wb-ai-server.mjs` 远程部署
- `schemas.md`：骨架元素 JSON 规范、Mermaid 支持范围、脑图大纲、笔记规范、`window.WBAI` SDK
- `security.md`：令牌机制、API Key 存储策略、本机子进程安全、公网部署建议

## Agent Skills 目录

3 套开箱即用的技能包位于 `excalidraw/skills/`：

- `whiteboard-draw/SKILL.md`：画图形、流程图、架构图的标准工作流（先勘察现场 → 选通道 → 画图 → `wb_export_view` 截图视觉自检 → 微调修正）。
- `whiteboard-mindmap/SKILL.md`：思维脑图生成与增量合并规范（三种结构 `mindmap` / `logic` / `org`）。
- `whiteboard-notes/SKILL.md`：笔记生成、润色、扩写、总结与待办提取规范。

安装方式：把对应技能目录复制到 `~/.workbuddy/skills/`（WorkBuddy）或项目的 `.claude/skills/`（Claude Code）即可。
