---
name: whiteboard-notes
description: 在「无限白板」的笔记本模式（Notebook）中撰写、生成、整理、改写、润色、总结、扩写 Markdown 笔记或提取待办事项时使用。支持分组归档、新建/更新指定笔记、AI 加工当前笔记、模板化写作与保存后读回核验。
---

# 无限白板 · 笔记写作技能（whiteboard-notes）

无限白板的「笔记本模式」与「白板」「脑图」共用同一个文件（同一页面可同时拥有手绘图形、思维脑图与 Markdown 笔记，也可按页分开管理）。本技能帮助 Agent 高质量地写入和组织 Markdown 笔记。

## 前置条件与调用方式

白板桥接服务需在运行（dev `3001` / preview `4174` / 独立服务 `4180`）。三种方式任选：

1. **MCP 工具**：直接调用 `wb_get_notebook`、`wb_write_note`。
2. **`wb` CLI**：`node "<白板工程>/excalidraw/scripts/wb-cli.mjs" ... --json`。
   - **已有现成 Markdown（不经模型、零 API Key、即时写入）**：
     ```bash
     # 写入临时文件（或直接 --file 你的 .md 文件）
     node wb-cli.mjs note --file meeting.md --title "产品周会纪要" --folder "会议纪要" --emoji "📋" --json
     # 或 stdin 管道
     cat meeting.md | node wb-cli.mjs note --stdin --title "周会纪要" --json
     ```
   - **万能 JSON 参数调用（支持全部 action、noteId 等字段，推荐）**：把参数写到临时 `note-payload.json`，执行：
     ```bash
     node wb-cli.mjs call wb_write_note --file note-payload.json --json
     ```
   - 调 AI 让服务端模型写/改：`node wb-cli.mjs note --prompt "写一篇..." --title "..." --json` 或加 `--action polish --update`。
3. **HTTP REST**：`POST <桥接地址>/api/ai/v1/notes`（带 `Authorization: Bearer <token>`）写入，`GET /api/ai/v1/notebook` 读取。

> **最省成本做法**：你自己就是擅长写作的模型——优先**直接产出高质量 Markdown 正文**，通过 `markdown` 字段传给 `wb_write_note` 写入（无需任何 API Key、零额外模型调用、写作风格完全可控）。只有当你想委托服务端配置的模型（或本机 `claude`/`ollama` CLI）去写时才传 `prompt`。

## 数据模型简述

- 笔记存在页面的 `notebook` 对象中（`version: 2`）：
  - `folders`：分组列表 `{ id, title, emoji, collapsed }`。
  - `notes`：笔记列表 `{ id, folderId, title, emoji, markdown }`；`folderId: null` 表示未分组（顶层笔记）。
  - `activeNoteId`：当前笔记模式右侧正在显示的笔记 id。
- **每个页面有自己的一本笔记本**。默认情况下不传 `pageId` 时操作**当前活跃页面**的笔记本；如果你想写到别的页面（例如与某张脑图配套的分组页），用 `wb_list_pages` 查到目标 `pageId` 后显式传入。

## 标准工作流

### 1. 查看现场（尤其是「修改/润色/总结当前笔记」时必做）

调用 `wb_get_notebook`：

- 看结构（省 token）：`{ "pageId": "<可选，默认当前页>" }`
  - 返回 `folders`、`activeNoteId` 以及精简 `notes` 列表（每项含 `id, title, emoji, folderId, chars`）。
- 按分组过滤：加 `folderTitle: "读书笔记"`，只列该分组的笔记。
- 读单篇正文：加 `noteId: "<笔记id>"`，返回完整 `{ note, folder }`（含 `markdown`）。
- 一次拿全部正文：加 `includeContent: true`（笔记很多时慎用，费上下文；优先用 `noteId` 精准取单篇）。

### 2. 判断动作 `action`（6 种）

`wb_write_note` 的 `action` 参数决定是新建还是更新已有笔记：

- **`create`（默认，不传 action 时的默认值）**：新建一篇笔记并插入列表顶部，设为当前激活笔记。
  - 适用：写新文档、新增会议纪要、整理新主题笔记。
  - 显式传 `action: "create"` 即使同时传了 `noteId` 也更新对应笔记（内部逻辑 `noteId` 会定位目标），日常新建**不要传 `noteId`**。
- **`rewrite`（整篇改写）**：用你给的最终完整 `markdown` 替换目标笔记正文，保留原笔记标题（除非显式传了新 `title`）。
- **`polish`（润色）**：在保留原意和核心信息前提下优化表达、修正语病、理顺结构。
  - **如果你直接传 `markdown`**：意味着你已经自己润色好了，把**润色后的完整全文**放进 `markdown` 传入！
  - **如果传 `prompt` 而不传 `markdown`**：桥接器会自动读取目标笔记当前正文作为 `currentMarkdown` 发给服务端模型做对应加工。
- **`summarize`（总结提炼）**：压缩篇幅、提炼核心要点/结论/行动项。同样区分「自己写好总结结果传 `markdown`」与「传 `prompt` 让服务端模型总结」。
- **`expand`（扩写补充）**：丰富细节、补充案例、补充背景说明或技术原理。
- **`todo`（整理为待办清单）**：把会议纪要、计划或散乱想法转化为 Markdown 任务列表（`- [ ] 事项`），按负责人/优先级分组。

**非 `create` 动作的目标定位规则**：
- 传了 `noteId` → 更新该 `noteId` 的笔记；找不到这个 `noteId` 时安全降级为**新建一篇**（不会报错更不会乱改其他笔记）。
- 没传 `noteId` → 更新**当前活跃笔记 `activeNoteId`**；若目标页只有一篇笔记也会匹配它。
- 因此：**修改用户已有的笔记前，先用 `wb_get_notebook` 确认目标笔记的 `id` 和当前正文**，能传 `noteId` 就显式传 `noteId`，最稳妥。

### 3. 设置元信息（标题、分组、图标）

- `title`：笔记标题。不传时自动从 Markdown 第一个 `# 标题` 提取（没有 `#` 标题则取正文首行摘要）。**建议显式传一个简洁的标题**（≤30 字），同时 Markdown 正文里再带一个匹配的 `# 一级标题`。
- `folderTitle`：分组名称（如 `"团队周报"`、`"技术调研"`、`"会议纪要"`）。分组名**不区分大小写匹配已有分组**，不存在时自动新建分组（默认图标 📒）。不传时新建笔记默认归入 `"记事板"` 分组（若已有其他分组且未指定 `folderTitle` 则不归入特定分组，维持未分组/原逻辑，更新已有笔记且不传 `folderTitle` 时保留笔记原有分组不变）。
- `emoji`：笔记图标（1~2 个 emoji 字符即可，如 `"📝"`、`"📋"`、`"💡"`、`"📚"`、`"✅"`），不传默认 `📝`。合适的 emoji 会让侧边笔记列表更好认。

### 4. 撰写或组织 Markdown 正文规范

- 采用标准 GitHub Flavored Markdown 子集（与白板笔记渲染器兼容最好）：
  - 标题 `#`（笔记主题）、`##`（章节）、`###`（小节），层级不超过 4 级。
  - 无序列表 `- `（支持 `- [ ]` / `- [x]` 任务列表）、有序列表 `1. `（列表行首不要塞进表格语法，笔记模式不支持复杂 GFM 表格解析——**用列表对比代替 Markdown 表格**）。
  - 加粗 `**重点**`、行内代码 `` `code` ``、引用块 `> 引用`、代码围栏 ` ```lang `。
- 结构建议（模板见 `references/templates.md`）：
  - 开篇一句话 TL;DR 或核心结论（引用块 `>` 或加粗段落），让读者 3 秒抓住重点。
  - 主体分 3~5 个 `##` 小节，每节下用 `-` 列表展开要点，避免大段密集文字墙。
  - 结尾给出「下一步行动 / 待办清单」（`- [ ] ...`）。
- 长度控制：单篇笔记 **400~2500 汉字**阅读体验最佳；特别长的报告拆成多篇放同一个分组里，并可用一篇「索引笔记」串联各篇标题。

### 5. 写入后核验

- 检查返回 `{ ok: true, noteId, title, action }`（`action` 为 `"created"` 表示新建，`"updated"` 表示更新已有）。
- 写入活跃页时，若当前不在笔记模式，系统会自动调用 `WB.setMode("notebook")` 切到笔记模式展示给用户。
- 调 `wb_get_notebook`（带 `noteId` 返回的 `noteId`）读回正文，确认长度、标题、分组正确无误。
- 若需切换回白板或脑图模式：调用 `wb_set_mode`（`{ mode: "whiteboard" }` 或 `"mindmap"`）。

## 安全红线（保护用户笔记）

- **未经用户明确要求，绝不用 `rewrite` 或 `create` 动作覆盖用户已有笔记的正文**。想写新内容默认用 `action: "create"` 新建笔记。
- 更新用户笔记（`polish` / `rewrite` / `expand` / `summarize`）前：
  1. 先用 `wb_get_notebook` 读出原文并保存在当前上下文里（便于出错时恢复）。
  2. 显式传 `noteId` 锁定目标笔记，防止改错当前碰巧激活的另一篇笔记。
  3. 传 `markdown` 时确保传的是**完整的最终全文**（因为更新是直接整体替换 `targetNote.markdown`，不是补丁追加！如果只想在原文末尾追加一节，先把原文读出来 + 拼接新章节后一起传完整 `markdown`）。
- `append` 需求实现方式：读 `note.markdown` → 拼接 `note.markdown + "\n\n---\n\n" + 新内容` → `wb_write_note({ noteId, action: "rewrite", markdown: 拼接后的完整文本 })`。

## 参考文件

- `references/templates.md`：6 类高频笔记模板（会议纪要、周报复盘、技术方案调研、读书笔记、头脑风暴整理、待办清单）及对应的 JSON 参数示例。
