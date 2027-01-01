---
name: whiteboard-draw
description: 在「无限白板」（Infinite Whiteboard，定制 Excalidraw）上绘制图形、流程图、架构图、时序图、状态图、ER 图、组织结构示意图或修改画布图形时使用。支持 MCP 工具（wb_*）、wb CLI、HTTP REST 三种调用方式，强调先勘察现场、新页放置、截图视觉自检与增量修正。
---

# 无限白板 · 图形绘制技能（whiteboard-draw）

把用户的自然语言需求变成无限白板画布上结构清晰、配色协调、连线绑定正确的图形，并通过截图自检保证质量。

## 前置条件与调用方式（按优先级选择）

无限白板桥接服务必须正在运行（本机通常是 `http://127.0.0.1:3001` dev 或 `http://127.0.0.1:4174` preview，或独立服务 `4180`）。

按当前环境具备的能力三选一：

1. **方式 A：MCP 工具（最顺手，推荐优先检查）**
   - 如果当前会话工具列表（或在 WorkBuddy 中通过工具搜索）存在 `wb_draw_shapes`、`wb_insert_mermaid`、`wb_export_view` 等 `wb_*` 工具，直接调用。
   - 下文工具名均指白板 MCP 工具（部分客户端带服务器前缀，按名称后缀匹配即可）。
2. **方式 B：`wb` CLI（零 MCP 配置，任何 Agent 都能用）**
   - 脚本路径：`<白板工程>/excalidraw/scripts/wb-cli.mjs`（Windows 示例：`E:/工程/无限白板项目/excalidraw/scripts/wb-cli.mjs`；找不到时先在常见工程目录定位 `scripts/wb-cli.mjs`）。
   - 本机运行自动发现端口并读取令牌；跨机器时加 `--url <桥接地址> --token <令牌>` 或设环境变量 `WB_BRIDGE_URL`、`WB_AI_TOKEN`。
   - **强烈建议所有命令都加 `--json`** 获取机器可读输出，并用 `python -c` 或 `node -e` 提取字段判断成败。
   - **传复杂 JSON 不要拼命令行字符串**：用写文件工具把参数写成临时 JSON 文件（如系统临时目录下 `wb-payload-<随机>.json`），再执行：
     ```bash
     node "<wb-cli.mjs路径>" call <工具名> --file "<临时json路径>" --json
     ```
     执行后删除临时文件。这样能彻底避开 Windows/ shell 引号转义问题。
   - Mermaid 代码直接写入临时 `.mmd` 文件后用 `--file` 传入，无需转义：
     ```bash
     node "<wb-cli.mjs路径>" mermaid --file "diagram.mmd" --new-page "流程图名称" --json
     ```
3. **方式 C：HTTP REST（适合脚本或远程 Agent）**
   - `POST <桥接地址>/api/ai/v1/<路径>`，Header `Authorization: Bearer <token>`、`Content-Type: application/json`。

## 标准工作流（五步闭环）

### 第 1 步：勘察现场（必做）

先调 `wb_status` 和 `wb_list_pages`（CLI 对应 `node wb-cli.mjs call wb_status` / `pages`）。

确认：
- 桥接是否在线、是否有实时浏览器客户端（`live: true`）。如果无在线浏览器，仍可用骨架 `wb_draw_shapes`、简单 `flowchart` Mermaid、脑图、笔记的**离线写入**，但 `wb_export_view` 截图不可用，复杂 Mermaid（时序图/ER图等）离线不可用。
- 当前文档名称、当前活跃页 `activePageId` 和页面上是否已有用户的图形。

### 第 2 步：决定放置位置（保护用户已有内容）

- **铁律：绝不擅自清空用户已有内容。** 除非用户明确要求「清空这一页/覆盖重画」，否则：
  - 当前活跃页已有非本次生成的图形 → 用 `mode: "newPage"` + `pageName: "有意义的名称"` 新建页面绘制（最推荐，干净清爽）。
  - 用户明确要求「接着画/补充到当前图旁边」→ 用 `mode: "append"`（系统会自动放在现有内容右侧 80px 空白处，不重叠）。
  - 只有用户明确说「替换/重画这一页」时才用 `mode: "replace"`。

### 第 3 步：选择绘制通道

根据图形类型选最合适的工具（细节见 `references/`）：

- **选 Mermaid（`wb_insert_mermaid` 或 `wb_draw_shapes` 传 `prompt` + `channel: "mermaid"`）**：
  - 标准流程图（含判断分支）、时序图、状态机、ER 关系图、类图、甘特图。
  - 如果你自己直接写 Mermaid 代码（不走服务端模型），用 `wb_insert_mermaid` 传 `code`，语法配方见 `references/mermaid-recipes.md`。
  - 如果让服务端模型生成，注意调用方环境需已配置模型（网页 AI 设置、服务端环境变量或 `llm` 参数，或本机 AI CLI `provider: "cli"`）。
- **选骨架 JSON（`wb_draw_shapes` 传 `elements`）**：
  - 自定义分区架构图、带泳道/背景框的示意图、卡片矩阵（四象限）、对比图、非标准拓扑、你想精确控制每个模块位置与颜色的场景。
  - 骨架字段、箭头绑定与颜色规范见 `references/element-schema.md`，排版与配色美学见 `references/layout-style.md`。
  - 骨架 `elements` **不需要 API Key** 即可直接转换落板——你（Agent 本身）就是写骨架的模型！优先自己产出骨架，又快又准且零模型费用。

### 第 4 步：写入并拿到返回结果

检查返回 JSON：
- 成功返回含 `ok: true`、`pageId`、`added`（新增元素数）等字段。记录这次新加的 `pageId`。
- 若返回 `isError: true`（MCP）或退出码非 0（CLI）：读取错误信息。常见原因：Mermaid 语法错误（修正语法后重试，或换骨架通道）、`confirm` 缺失（如误调 `wb_clear_page`）、找不到指定 `pageId`（重新 `wb_list_pages` 获取真实 id）。

### 第 5 步：截图视觉自检与修正（有实时浏览器时必做）

1. 调 `wb_export_view`（参数 `{ pageId: "<刚写入的pageId>", maxWidth: 1600 }`）。
   - MCP 下直接收到 `image` 图片块，**用眼睛看图**；若 MCP 图片块在当前模型不可见，CLI `export` 子命令可把 PNG 存到本地文件，再用你的读图工具查看：
     ```bash
     node "<wb-cli.mjs路径>" export --out "<临时目录>/wb-check.png" --page <pageId>
     ```
2. 逐项检查：
   - 有没有节点文字互相重叠或被截断？（容器宽不够就调大 `width`）
   - 有没有箭头穿过无关节点或指向错误方向？
   - 标题和分支间距是否舒展？整体是否偏出太多空白？
3. 需要微调时用 `wb_update_elements`（按 id 改 `x`/`y`/`width`/`height`/`text`）做增量修正，用 `wb_delete_elements` 删掉个别多余元素（**只删本次自己创建的元素 id**）。
4. 如果整批画得很乱需要重来，在目标页是本次新建页的前提下，可调 `wb_undo`（或明确征得同意后在新建页 `wb_clear_page` 带 `confirm: true`）再重画。

## 安全红线

- **不主动调用 `wb_clear_page`**；确需使用时必须用户明确要求并传 `confirm: true`。
- `wb_delete_elements` 仅删除你本次刚创建或有明确用户指令删除的元素 id；删之前先 `wb_get_canvas` 确认目标 id 类型与文字。
- 不臆造 `pageId` 或元素 `id`：页面 id 来自 `wb_list_pages`，画布元素 id 来自 `wb_get_canvas`（注意：`wb_draw_shapes` 骨架里的逻辑 `id` 仅用于本次箭头互相引用，落板后会被替换成新的真实 id，后续修改要用 `wb_get_canvas` 查到的真实 id）。
- 批量/大幅创作一律放在 `newPage` 新页面，不污染用户正在编辑的页面。

## 参考文件索引

- `references/element-schema.md`：骨架元素 6 种类型全部字段、箭头 `start/end` 绑定规则、防重叠间距与调色板代码。
- `references/mermaid-recipes.md`：流程图、时序图、状态图、ER 图、类图常用语法片段及在无限白板上的避坑点。
- `references/layout-style.md`：分层架构图、四象限矩阵、泳道图、卡片网格的坐标计算公式与深浅色配色模板。
