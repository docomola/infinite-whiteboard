# CLI 与本机 AI · wb 命令行与独立服务

无限白板提供三个命令行脚本，全部位于 `excalidraw/scripts/`，均为 **Node.js ≥ 20 零第三方依赖**（内置 fetch / http / child_process）的可执行 `.mjs` 文件：

- `scripts/wb-cli.mjs`：面向用户和其他 AI 程序的统一命令行客户端（下文简称 `wb`）。
- `scripts/wb-mcp.mjs`：MCP stdio 桥接进程（配置方法见 `mcp.md`）。
- `scripts/wb-ai-server.mjs`：独立远程 / 局域网服务器，单进程提供网页托管 + 文件存储 + AI REST/SSE + MCP HTTP。

为方便书写，下文用 `node scripts/wb-cli.mjs` 表示命令（在 `excalidraw/` 目录下执行；也可写绝对路径如 `node E:/工程/无限白板项目/excalidraw/scripts/wb-cli.mjs`）。

## 连接与鉴权（本机零配置）

`wb` 启动时按以下顺序定位桥接服务：

1. `--url <地址>` 参数，或环境变量 `WB_BRIDGE_URL`。
2. 系统临时目录的全局指针文件 `infinite-whiteboard-bridge.json`（桥接启动/收到请求时自动更新）。
3. 依次探测本机端口 `4174`（preview）、`3001`（dev）、`4180`（独立服务）、`4173`、`5173` 的 `/api/ai/v1/health`。

找到服务后，自动从该服务 `/health` 返回的 `tokenFile` 读取令牌；也可用 `--token <令牌>` 或环境变量 `WB_AI_TOKEN` 显式指定。

**通用参数**（所有子命令通用）：

- `--url <地址>`：桥接服务地址。
- `--token <令牌>`：Bearer Token。
- `--json`：stdout 只输出纯 JSON（供其他 AI 程序或脚本解析，不带中文人类提示）。成功输出接口原始返回对象，失败输出 `{ "ok": false, "error": "..." }`。
- `--timeout <秒>`：HTTP 请求超时秒数，默认 `180`（大模型生成较慢时建议加大到 `300`）。

**退出码**：`0` 成功；`1` 参数错误或业务执行失败；`2` 桥接连接失败或鉴权失败（HTTP 401/403）。

## 子命令详解

### `doctor`：环境体检

```bash
node scripts/wb-cli.mjs doctor
```

输出：桥接服务地址与令牌是否自动获取、在线画布客户端数量与 SSE 连接数、云端目录、当前文档名、MCP 脚本绝对路径、OpenAPI 地址、本机 AI CLI（`claude`/`codex`/`gemini`/`ollama`）安装检测结果。排查问题第一步永远先跑它。

### `tools` / `call`：查看与万能调用

```bash
# 列出全部工具名与说明（--json 输出 { "tools": [...] }，每项含完整 inputSchema）
node scripts/wb-cli.mjs tools --json

# 调用任意工具（--args 传 JSON 字符串，或 --file 从 JSON 文件读取参数）
node scripts/wb-cli.mjs call wb_list_pages
node scripts/wb-cli.mjs call wb_draw_shapes --args '{"prompt":"画一个三步退货流程图","mode":"newPage","pageName":"退货流程"}'

# --args 之外还可以直接跟 --key value 附加简单字段（如 --page、--mode、--confirm）
node scripts/wb-cli.mjs call wb_switch_page --page "支付流程"
```

### `pages` / `switch` / `canvas`：页面与画布读取

```bash
node scripts/wb-cli.mjs pages                      # 列出所有页面
node scripts/wb-cli.mjs pages --create "新页面名"    # 新建页面
node scripts/wb-cli.mjs switch --page "支付流程"     # 按名称或 pageId 切换页面
node scripts/wb-cli.mjs canvas --page <pageId>      # 读取页面元素概要（--full 输出完整元素字段）
```

### `draw`：自然语言画图形

```bash
# 自然语言生成（默认 channel=auto：流程/架构/时序类优先 Mermaid，失败自动重试与降级骨架）
node scripts/wb-cli.mjs draw --prompt "画一个前后端分离的电商系统架构图" --new-page "电商架构"

# 指定通道与放置位置
node scripts/wb-cli.mjs draw --prompt "用户登录鉴权时序图" --channel mermaid --new-page "登录时序"
node scripts/wb-cli.mjs draw --prompt "在现有图下方补充异常处理分支" --mode append

# 只生成预览不写入画布（模型成本验证、AI 预审）
node scripts/wb-cli.mjs draw --prompt "画一个四象限优先级矩阵" --dry-run --json

# 不调用大模型，直接传入骨架 JSON 落板（其他 AI 程序最常这么用）
node scripts/wb-cli.mjs draw --elements '[{"type":"rectangle","x":0,"y":0,"width":200,"height":70,"label":{"text":"入口"}},{"type":"diamond","x":300,"y":-10,"width":160,"height":110,"label":{"text":"鉴权"}}]' --new-page "骨架直插"
```

常用选项：
- `--channel auto|mermaid|skeleton`：生成通道，默认 `auto`。
- `--mode append|replace|newPage`：追加（默认，放现有内容右侧）/ 替换当前页 / 新建页面。
- `--new-page "页面名"`：等价于 `--mode newPage --page-name "页面名"`。
- `--page <pageId>`：指定目标页面。
- `--dry-run`：只预览不落盘（输出预览 JSON）。
- `--elements '<JSON数组>'`：跳过模型，直接插入骨架元素。

### `mermaid`：直接插入 Mermaid（不走模型）

```bash
node scripts/wb-cli.mjs mermaid --code "flowchart TD; A[开始]-->B[结束]" --new-page "简单流程"

# 从文件读取
node scripts/wb-cli.mjs mermaid --file ./order.mmd --new-page "订单流程"

# 从 stdin 管道读取（配合任何本地 AI 命令行）
claude -p "写一个电商下单流程的 mermaid 代码，只输出 mermaid 代码块" | node scripts/wb-cli.mjs mermaid --stdin --new-page "下单流程"
```

CLI 会自动剥离 ` ```mermaid ` 代码围栏，提取纯正 Mermaid 定义。

### `mindmap`：生成或写入思维脑图

```bash
# 方式 1：传主题让模型生成（可指定三种结构）
node scripts/wb-cli.mjs mindmap --prompt "帮我拆解大模型应用工程师技能树" --structure mindmap --new-page "技能树"
node scripts/wb-cli.mjs mindmap --prompt "公司组织架构" --structure org --new-page "组织架构"
node scripts/wb-cli.mjs mindmap --prompt "2026 产品路线图逻辑梳理" --structure logic --new-page "路线图"

# 方式 2：直接传 Markdown 大纲 / 文件 / stdin（不调用模型）
node scripts/wb-cli.mjs mindmap --outline "# 季度目标\n- 营收增长\n  - 企业客户拓展\n- 产品优化\n  - 性能提升" --new-page "季度目标"

# 合并分支到已有脑图（不覆盖原内容），可指定挂载父节点文字
node scripts/wb-cli.mjs mindmap --outline "# 新增市场计划\n- 海外市场" --merge --page "季度目标"

# 从文件合并
node scripts/wb-cli.mjs mindmap --file ./extra-outline.md --merge
```

- `--structure`：`mindmap`（放射脑图，默认）/ `logic`（逻辑图）/ `org`（组织架构图）。
- `--merge`：合并模式，默认覆盖目标页脑图。

### `note`：生成或写入 Markdown 笔记

```bash
# AI 写新笔记
node scripts/wb-cli.mjs note --prompt "写一份本周迭代复盘笔记，包含问题与改进措施" --title "第52周复盘" --folder "团队周报" --emoji "📋"

# 直接写入现成 Markdown（不调用模型）
node scripts/wb-cli.mjs note --file ./meeting.md --title "产品例会纪要" --folder "会议纪要"

# AI 加工当前已打开的笔记（改写 / 润色 / 总结 / 扩写 / 提取待办）
node scripts/wb-cli.mjs note --update --action polish
node scripts/wb-cli.mjs note --action summarize --prompt "总结成 5 条要点"
node scripts/wb-cli.mjs note --action todo --note-id <笔记ID>

# 管道：其他 AI 输出 Markdown 直接变成白板笔记
claude -p "把《分布式共识》写一篇 800 字入门笔记" | node scripts/wb-cli.mjs note --stdin --title "分布式共识入门" --folder "读书笔记"
```

`--action` 可选值：`create`（新建，默认）、`rewrite`（改写，`--update` 或 `--note-id` 的简写行为）、`polish`、`summarize`、`expand`、`todo`。

### `export`：导出 PNG 截图

```bash
node scripts/wb-cli.mjs export --out ./shots/board.png --max-width 1600
node scripts/wb-cli.mjs export --out ./page2.png --page <pageId>
```

需要实时浏览器在线（导出依赖浏览器 Canvas 渲染管线）。

## 三种模型来源（任选其一）

### 来源 A：在线大模型 HTTP API（OpenAI 兼容 / Anthropic / Gemini / Ollama）

在网页「AI → 模型与 API 设置」配好后：
- 浏览器在线时，面板内生成直接使用浏览器里的模型配置；
- CLI / MCP / REST 调用 `/generate` 时，可显式传 `--provider`、`--base-url`、`--model`、`--api-key`，或设置服务端环境变量：

```bash
export WB_AI_PROVIDER=openai
export WB_AI_BASE_URL=https://api.deepseek.com/v1
export WB_AI_MODEL=deepseek-chat
export WB_AI_API_KEY=sk-xxxxxxxx
node scripts/wb-cli.mjs draw --prompt "画一个缓存穿透防护示意图" --new-page "缓存防护"
```

也可以把默认模型配置写到 `<WB_CLOUD_DIR>/.wb-ai-provider.json`（供无浏览器在线时的服务端生成读取）：

```json
{
  "provider": "openai",
  "baseUrl": "https://api.deepseek.com/v1",
  "model": "deepseek-chat",
  "apiKey": "sk-xxxxxxxx"
}
```

CLI 单次覆盖优先级最高：`--provider` / `--base-url` / `--model` / `--api-key` 只影响本次请求，不会写盘或改动网页设置。

### 来源 B：本机已安装的 AI CLI（免 API Key，复用已登录账号）

服务端 `llm-server.mjs` 支持把本机命令行 AI 作为模型后端，统一通过 **stdin 传入完整 Prompt**（避免 Windows 命令行 8191 字符长度限制和引号转义问题，使用 `shell: false` 防注入）：

- **Claude Code（`claude`）**：执行 `claude -p --output-format text`（传了模型名则附加 `--model <model>`）。
- **Codex CLI（`codex`）**：执行 `codex exec --skip-git-repo-check -`（模型名通过 `-m <model>` 传递）。
- **Gemini CLI（`gemini`）**：执行 `gemini`（模型名通过 `-m <model>` 传递）。
- **Ollama（`ollama`）**：执行 `ollama run <model>`（不传 model 时默认 `llama3.2` 或以本机安装情况为准）。

通过 REST `/generate` 或 `/llm/chat` 指定：

```json
{
  "kind": "shapes",
  "prompt": "画一个缓存雪崩解决方案流程图",
  "llm": { "provider": "cli", "cliTool": "claude", "model": "" }
}
```

高级自定义命令（任意本地 AI 软件或包装脚本）：

- `llm.cliCommand` 支持数组 `["node", "scripts/my-agent.mjs"]` 或字符串 `"my-ai --json --prompt {prompt}"`。
- 若含 `{prompt}` 占位符：替换为完整提示词（通过 stdin 也会同时输入，视命令实现而定）；不含占位符时，提示词一律写入子进程 **stdin**。
- 并发与超时保护：同一桥接进程内最多同时运行 2 个 CLI 子进程；默认超时 180 秒（可用 `llm.timeoutMs` 调整），超时自动 kill 整个进程树并返回明确超时错误。

### 来源 C：纯管道模式（wb 本身不碰模型）

如果你已经在用 Claude Code / Codex 等 Agent，让 Agent 直接产出 Mermaid 或 Markdown，再用 `wb` 落板，完全不需要配置任何 API Key：

```bash
claude -p "只输出一个订单状态机的 mermaid stateDiagram-v2 代码" | node scripts/wb-cli.mjs mermaid --stdin --new-page "订单状态机"
codex exec --skip-git-repo-check "输出一份产品规划 Markdown 缩进大纲，# 为根节点，- 为分支，不要多余解释" | node scripts/wb-cli.mjs mindmap --stdin --new-page "产品规划"
```

配合 `excalidraw/skills/` 下的 3 套 `SKILL.md`，Agent 会自动按骨架 JSON / 大纲 / 笔记模板生成并通过 `wb` 或 MCP 写入。

## 独立远程 / 局域网服务器 `scripts/wb-ai-server.mjs`

当你希望 Agent、CLI 或同事从**另一台机器**访问白板（或把白板服务常驻在服务器上）时，使用独立服务器脚本，无需 Vite 开发环境，也无需 `node_modules`（纯 Node 内置模块实现，但托管生产网页需先 build 出静态产物）。

### 启动命令

```bash
# 本机模式（自动寻找最新 _excalidraw_builds/buildNN 或 excalidraw-app/dist 作为静态目录）
node scripts/wb-ai-server.mjs --port 4180

# 局域网 / 服务器模式（非回环绑定自动强制全接口 Bearer Token 鉴权）
node scripts/wb-ai-server.mjs \
  --host 0.0.0.0 \
  --port 4180 \
  --cloud-dir /data/whiteboard/cloud \
  --static /data/whiteboard/dist \
  --token "设置一个强随机令牌"
```

参数列表：

- `--port`：监听端口，默认 `4180`（或环境变量 `WB_PORT`）。
- `--host`：监听地址，默认 `127.0.0.1`（或 `WB_HOST`）。绑定非回环地址（非 `127.0.0.1`/`localhost`/`::1`）时自动启用 `strictAuth: true`。
- `--cloud-dir`：文档存储目录，默认读 `WB_CLOUD_DIR` 或 `excalidraw-app/.wb-cloud`。
- `--static`：前端生产构建目录（含 `index.html`），默认依次找 `excalidraw-app/dist`、`excalidraw/dist`、`_excalidraw_builds/` 下编号最大的 `buildNN`（也可设 `WB_STATIC_DIR`）。
- `--token`：固定令牌，默认读 `WB_AI_TOKEN` 或自动生成随机令牌写入 `<cloud-dir>/.wb-ai-bridge.json`。**绑定非回环地址且显式传了空 `--token ""` 会直接拒绝启动**（防止裸奔）。
- `--docs-dir`：AI 文档目录，默认 `excalidraw/docs/ai`。

### 远程客户端如何连接

远程机器上的 Agent / CLI 只需指定地址和令牌：

```bash
export WB_BRIDGE_URL=http://<服务器IP>:4180
export WB_AI_TOKEN=<服务器令牌>

# 在远程电脑上把图形画进服务器的共享文档（若服务器上有浏览器开着该文档则实时显示，否则离线写入文档文件）
node wb-cli.mjs draw --prompt "画一个跨机房容灾架构图" --new-page "容灾架构" --url http://<服务器IP>:4180 --token <服务器令牌>
```

MCP stdio 接入远程服务器时，在客户端 `mcp.json` 的 `env` 里设置上述 `WB_BRIDGE_URL` 与 `WB_AI_TOKEN` 即可；或者远程客户端直接配置 Streamable HTTP 类型 MCP 指向 `http://<服务器IP>:4180/api/ai/mcp`。

### 生产部署建议

- 部署到公网时**务必**在前面套一层 Nginx / Caddy 开启 HTTPS，并把 `/api/files/` 和静态页面与 AI 接口一起反向代理到 `wb-ai-server.mjs`（这样浏览器打开同一个域名，云端文件保存与 AI 桥接同源无跨域问题）。
- 注意服务器安全组只需放行 80/443，不要直接把 `4180` 端口暴露到公网。
- 安全细节与令牌轮换请阅读 `security.md`。
