# 安全说明 · 令牌、密钥与防覆盖

万象工坊的 AI 能力可以操作你的画布文件、调用大模型 API、启动本机命令行子进程。本篇说明默认安全边界、鉴权规则以及公网/团队部署时的注意事项。

## 一、Bearer Token 令牌机制

### 令牌的生成与存储

- 每次桥接器启动时（Vite dev / Vite preview / `wb-ai-server.mjs`），若未通过 `WB_AI_TOKEN` 环境变量或 `--token` 参数显式指定令牌，会自动生成高强度随机令牌（加密随机字节）。
- 令牌持久化保存在 `<WB_CLOUD_DIR>/.wb-ai-bridge.json`，内容包含 `{ url, token, cloudDir, pid, updatedAt }`。只要目录不变，重启服务沿用同一个令牌，外部 Agent 配置不会因为重启就失效。
- 同时会在系统临时目录写入全局指针文件（如 `os.tmpdir()/infinite-whiteboard-bridge.json`）指向最近活跃的桥接器，方便本机 CLI 自动发现。因此**同一台机器上多用户共用系统临时目录时请注意权限隔离**（Linux 服务器建议每个用户设置独立的 `TMPDIR` 或使用独立 `cloudDir`）。

### 鉴权判断规则（`strictAuth` 模式）

桥接器有两种鉴权模式：

1. **本机标准模式（`strictAuth: false`，默认）**
   - 适用：本机 vite dev、vite preview、绑定 `127.0.0.1` 的 `wb-ai-server.mjs`。
   - **同源浏览器请求免令牌**：当请求带有 `Origin` 头且其 host 与请求 `Host` 完全一致，且 `Sec-Fetch-Site` 不是 `cross-site`（或为 `same-origin`/`none`）时，自动放行。这样白板网页内的 fetch 和 `EventSource`（SSE 无法自定义 Header）开箱即用。
   - **外部非浏览器请求必须带令牌**：命令行 curl、Node `fetch`、Python 脚本、MCP HTTP 客户端等发出的请求（不带 `Origin` 或 `Sec-Fetch-Site` 非白名单）一律检查 `Authorization: Bearer <token>`，不匹配返回 HTTP 401。
   - 令牌比对使用 `crypto.timingSafeEqual`（先比长度防长度差异异常），防时序侧信道攻击。
   - 支持三种携带方式：`Authorization: Bearer <token>`、`?token=<token>` URL 参数（主要方便 EventSource 外部订阅）。注意 URL 参数可能在代理日志里留痕，优先用 Header。

2. **严格模式（`strictAuth: true`）**
   - 适用：`wb-ai-server.mjs` 绑定非回环地址（如 `--host 0.0.0.0` 或局域网 IP）时**自动强制开启**，无需手动设置；在 Vite dev/preview 中也可通过环境变量 `WB_AI_STRICT_AUTH=1` 手动开启。
   - 此模式下**所有 `/api/ai/*` 请求（包括 `/token`、`/docs` 以外的所有接口与同源浏览器请求）都必须携带有效 Bearer Token**。浏览器端前端面板如何携带？同源非严格模式下才免 token——所以在 `strictAuth: true` 下打开网页使用 AI 面板时，需要在 URL 或同源请求中携带令牌（同源页面可读 `GET /api/ai/v1/token` 仅限非 strictAuth 或已通过鉴权/同源验证的请求；严格模式下推荐在反向代理层做统一身份认证，或把面板请求带上 token）。独立服务远程使用时，主要面向携带 Token 的 Agent/CLI/REST 调用方。

### 令牌泄露后的处理

直接删除 `<WB_CLOUD_DIR>/.wb-ai-bridge.json` 并重启桥接服务（或重启时设置新的 `WB_AI_TOKEN` 环境变量），旧令牌立即失效。

## 二、大模型 API Key 的存储边界

为了防止网页里的 API Key 被其他接口、Agent 或心跳广播偷走，我们做了严格隔离：

- **默认只存内存**：在「模型与 API 设置」里输入的 API Key 默认仅保存在当前页面 JS 模块内存变量（`sessionApiKey`）中，**关闭标签页或刷新页面即消失**。
- **可选持久化**：只有用户主动勾选「记住 Key（保存在本机浏览器）」后，Key 才会写入 `localStorage` 键 `infinite-whiteboard:ai-key`；取消勾选保存会清除该键。
- **绝不走心跳**：浏览器向桥接器上报的心跳 `llmDefaults` 只包含 `provider`、`baseUrl`、`model`、`preset` 等非敏感默认参数，**绝不包含 `apiKey`**。
- **服务端二次兜底**：服务端生成器合并 LLM 配置时，明确忽略心跳 fallback 里的 `apiKey`（即使有人伪造心跳塞入 Key 也不会被采用），只接受本次 HTTP 请求体 `llm.apiKey`、服务端环境变量 `WB_AI_API_KEY` 或服务端本地配置文件 `<cloudDir>/.wb-ai-provider.json` 中的 Key。
- **状态查询不泄露**：`GET /api/ai/v1/llm/status` 只返回布尔值 `hasServerKey` 和非敏感模型名，绝不返回 Key 明文或片段。
- **日志不落 Key**：桥接器与 CLI 正常日志不会打印请求头 `Authorization` 或 `llm.apiKey`。

如果你的模型服务商支持设置额度上限或 IP 白名单，建议给白板单独建一个子 API Key 并设置月度消费上限。

## 三、本机 AI CLI 子进程安全

当模型来源设为 `provider: "cli"`（调用本机 `claude`/`codex`/`gemini`/`ollama`）时：

- **不使用 shell 解释执行**：通过 `child_process.spawn(command, args, { shell: false })` 启动（Windows 下 `.cmd`/`.bat` 包装器仅在必要时经系统 `ComSpec` 显式调用，参数作为独立 argv 元素传递），避免用户 prompt 中的 `; rm -rf`、反引号或 `$(...)` 被 shell 执行造成**命令注入**。
- **Prompt 走 stdin**：完整提示词通过子进程标准输入写入，不拼进命令行参数。这样既避免了 Windows 命令行约 8191 字符的长度上限报错，也消除了命令行转义注入风险。
- **并发与超时约束**：同一桥接进程内最多同时运行 **2 个** AI CLI 子进程（超出排队）；默认 180 秒超时（可通过 `llm.timeoutMs` 调整），超时自动强制终止子进程及其派生的进程树，防止僵尸进程耗尽内存/CPU。
- **自定义 `cliCommand` 的信任级别**：`llm.cliCommand` 允许执行任意本地命令，因此它**等价于远程代码执行能力**。请务必保证桥接端口只对可信调用方开放（强 Token + `strictAuth` + 防火墙），不要把 `/generate` 或 `/llm/chat` 匿名暴露到公网！
- **工作目录隔离**：子进程默认以桥接服务所在目录为 cwd，且继承了桥接器的运行权限。`claude` / `codex` 等 Agent CLI 本身具有读写本地文件和执行命令的能力（如 `codex` 我们传了 `--skip-git-repo-check`），请确认你已理解本机 AI CLI 自身的权限配置（建议在已登录的受限用户账户下运行，或事先阅读对应 CLI 的沙箱文档）。

## 四、画布数据安全：防误清空与防离线覆盖

### 防误清空（工具层硬保护）

- `wb_clear_page` 的 `inputSchema` 和浏览器/离线执行逻辑**双重强制要求 `confirm: true`**，漏传直接报错拒绝执行，避免模型幻觉一句话把整页清空。
- 所有 AI 写入活跃页的操作（`wb_draw_shapes`、`wb_delete_elements`、`wb_update_elements`、`wb_clear_page` 等）都通过 `CaptureUpdateAction.IMMEDIATELY` 记录进 Excalidraw 撤销栈，用户可以按 **Ctrl+Z**（或面板「撤销」按钮、`wb_undo` 工具）单步回退整批 AI 修改。
- 内置 Skill 文档强制规定：目标页已有用户内容时，优先用 `mode: "newPage"` 新建页面或 `merge: true` 合并脑图，不得擅自清空覆盖。

### 防离线覆盖（文件层强保护）

白板浏览器端每 30 秒会把内存中的文档自动保存到 `WB_CLOUD_DIR`（云端文件接口 `/api/files/`）。如果外部工具绕过浏览器直接改磁盘 `.json` 文件，浏览器下一次自动保存就会用旧内存把外部修改**冲掉**。为此桥接器执行了以下铁律：

1. 目标文件解析后若发现其 `doc.id` 存在于任意在线浏览器客户端的心跳列表中，强制把命令通过 SSE 路由给**打开该文件的那个客户端**执行，由浏览器统一修改内存并触发保存。
2. 离线分支再次检查目标文件 `doc.id` 是否在打开集合中，若属于「浏览器打开但实时通道尚未就绪」状态，宁可返回错误也不写盘。
3. 离线写盘采用「写临时文件 → 原子 rename」方式，杜绝进程崩溃留下半截 JSON 损坏云端文档。
4. 幂等键 `requestId`（10 分钟缓存 + inflight 并发合并）保证网络超时重试不会重复插入同一批图形。

## 五、网络安全与公网部署清单

把白板暴露给团队或公网 Agent 使用前，请逐项核对：

- [ ] **绑定地址与鉴权**：用 `scripts/wb-ai-server.mjs --host 0.0.0.0 --port 4180` 启动时已自动开启 `strictAuth`；如果自己在其他框架里 `createAiBridge(...)` 并准备对外服务，显式传 `strictAuth: true`。
- [ ] **强令牌**：用密码管理器生成 32 位以上随机字符串作为 `WB_AI_TOKEN`，不要用 `123456`、`test` 之类弱口令。修改后所有 MCP / CLI 客户端同步更新。
- [ ] **HTTPS 加密**：公网传输 HTTP 明文会泄露 Bearer Token 和画布内容。用 Caddy（自动 Let's Encrypt 证书）或 Nginx 做 TLS 终止，只对外暴露 443。
- [ ] **最小端口暴露**：防火墙/安全组只放行 443（与必要的 SSH 端口），不要把后端原始端口（如 4180）直接对公网开放。
- [ ] **CORS 与跨站请求**：本服务默认不发送 `Access-Control-Allow-Origin: *` 头，第三方网站脚本无法跨域读取你的接口响应；同时非浏览器伪造的跨站 `Origin` 不会被 `isSameOriginBrowser` 判定为同源。
- [ ] **文件接口权限**：独立服务器的 `/api/files/` 读写的是同一个 `cloudDir`，公网部署时务必确保文件接口也处于你的认证保护之下（如需对文件接口也加一层网关鉴权，可在 Nginx 层配置 auth_request 或 Basic Auth 保护整个站点，让浏览器登录一次后正常使用）。
- [ ] **自定义工具与脚本审查**：`WBAI.register` 注册的自定义工具若操作敏感接口，请在 handler 内自行做权限校验；不要把含敏感数据的自定义工具名告诉不可信 Agent。

## 六、隐私说明

- 使用在线 HTTP 模型（如 DeepSeek、OpenAI）时，提示词、当前画布背景色、（可选的）已有图形概要和笔记正文会通过请求发送至你配置的模型服务商接口；请阅读对应服务商的数据隐私政策。
- 使用本机 CLI（`ollama` 本地模型）或内网模型网关时，提示词只在本地/内网流转，不会外发。
- 桥接服务本身不接入任何第三方统计或遥测（打包预览环境索引页里 Excalidraw 上游自带的 Simple Analytics 脚本与本 AI 桥接无关，可通过构建变量关闭）。
