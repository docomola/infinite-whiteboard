---
name: whiteboard-mindmap
description: 在「万象工坊」上生成、整理或增量补充思维导图/脑图（思维导图、思维脑图、逻辑图、组织架构图、知识拆解、大纲转脑图）时使用。支持 mindmap/logic/org 三种结构、Markdown 缩进大纲规范、合并到已有脑图指定分支，以及画后读取节点数核验。
---

# 万象工坊 · 思维脑图技能（whiteboard-mindmap）

把杂乱的信息、主题或文档结构转化为万象工坊脑图模式（MindMap）中的结构化思维导图。脑图与图形、笔记存在同一个文档文件的不同页面里，通过三模式切换无缝联动。

## 前置条件与调用方式

确保万象工坊桥接服务正在运行（本机 dev `3001` / preview `4174` / 独立服务 `4180`）。三种调用方式任选：

1. **MCP 工具**：当前会话有 `wb_set_mindmap`、`wb_get_mindmap`、`wb_list_pages` 等 `wb_*` 工具时直接调用。
2. **`wb` CLI**：`node "<白板工程>/excalidraw/scripts/wb-cli.mjs" ... --json`。
   - 把参数 JSON 写入临时文件后用 `node wb-cli.mjs call wb_set_mindmap --file payload.json --json` 调用，避免引号转义错误。
   - 直接有大纲 Markdown 时更推荐：`node wb-cli.mjs mindmap --file outline.md --new-page "脑图标题" --structure mindmap --json`（`mindmap` 子命令读 `--outline` 或 `--file` 时**不调用大模型、不需要 API Key**，直接把大纲写进脑图！）。
3. **HTTP REST**：`POST <桥接地址>/api/ai/v1/mindmap`（对应 `wb_set_mindmap`）、`GET /api/ai/v1/mindmap?pageId=...`（对应 `wb_get_mindmap`），带 `Authorization: Bearer <token>`。

> **重要省成本原则**：你自己（正在执行本 Skill 的 Agent）就具备强大的总结和拆解能力——优先**自己写好 Markdown 大纲**，再用 `wb_set_mindmap` 传 `outline` 写入。只有当用户明确要求「让白板服务端配置的模型生成」或你拿不到模型上下文时，才用 `wb_generate({ kind: "mindmap", prompt })` 或 `wb mindmap --prompt "..."`。

## 标准工作流

### 1. 勘察现场

调用 `wb_list_pages` 确认：
- 当前有哪些页面，是否已经存在一张相关主题的脑图页。
- 当前脑图页的 `pageId`。

如果目标是往现有脑图补充，再调 `wb_get_mindmap`（参数 `{ pageId, format: "outline" }`）读出现有大纲，**在已有结构基础上续写或补充新分支**，保持逻辑连贯，不要产出与现有分支大量重复的节点。

### 2. 选择结构 `structure` 与放置位置 `mode`

**三种结构（`structure`）**：
- `mindmap`（默认）：中心主题向外发散的经典放射状思维导图，适合头脑风暴、知识框架、读书拆解、主题规划。
- `logic`：逻辑图（从左到右的树状逻辑展开，根在左侧，分支向右层层递进），适合汇报提纲、因果推导、方案拆解、复杂论证链。
- `org`：组织架构图（自上而下层级树），适合公司/团队部门汇报线、岗位编制、股权结构。

**放置位置（保护用户内容）**：
- 新主题脑图 / 当前页已有不相关内容：`mode: "new"` + `pageName: "清晰的脑图名称"`（新建页面写入并自动切到该页、切到脑图模式）。
- 更新用户指定的某张现有脑图（整体替换）：`mode: "current"` + `pageId: "<目标页id>"`（**仅在用户明确要求重做/替换这张图时使用**；漏传 `pageId` 会写到当前活跃页，务必小心核对）。
- 增量补充分支（不覆盖原有节点）：`merge: true` + `pageId: "<目标页id>"`（可选 `mode: "current"`）。如果想挂到现有某个具体节点下面，加 `parentText: "父节点文字"`。
  - **挂载与去壳规则**：当大纲的 `# 根标题` 与挂载父节点文字完全相同时，直接将其 `-` 子分支并入该父节点下（无多余外壳）；当不同时，`# 根标题` 会作为一个新的子分支整体挂到目标父节点下（不传 `parentText` 时挂到根节点下）。想往「流量治理」补子节点，大纲根标题就写 `# 流量治理`（详见 `references/outline-rules.md`）。

### 3. 编写合规大纲（`outline`）

格式核心规则（完整规范见 `references/outline-rules.md`）：

- 第一行是 `# 中心主题`（一级 Markdown 标题，作为脑图根节点，一句话 4~20 字为宜）。
- 下面全部用 Markdown 无序列表 `- ` 表达层级，**用缩进（推荐每层 2 个空格）表示父子关系**：
  - 一级分支：`- 分支一`（顶格无缩进，紧跟根标题）
  - 二级分支：`  - 子分支`（缩进 2 空格）
  - 三级分支：`    - 孙节点`（缩进 4 空格）
- **不要再用 `##`、`###` 当二级/三级分支**——解析器把标题视为根层级或合并项，多级分支统一用 `-` 列表缩进最稳、最可控！
- 分支层级建议 **2~4 层**（根 → 一级 → 二级 → 三级），不要深达七八层导致脑图太细长。
- 分支广度：每个父节点下挂 **2~6 个子节点**最清晰；超过 7 个时先归类合并出中间分组节点。
- 节点文案：短句或关键词（**4~16 个汉字最佳**），避免整段长句塞进节点（长解释放到后续生成的笔记里，或作为子节点拆分）。
- 一级分支会自动按 8 色主题色板依次着色（不同分支不同颜色），你不需要指定颜色。

### 4. 写入脑图

- MCP 调用示例：
  ```json
  {
    "outline": "# 产品季度规划\n- 市场增长\n  - 线上渠道投放\n  - 行业展会拓展\n- 产品迭代\n  - 核心链路性能优化\n  - 企业版权限体系\n- 团队建设\n  - 研发梯队招聘",
    "structure": "mindmap",
    "mode": "new",
    "pageName": "产品季度规划"
  }
  ```
- CLI 调用示例（写入临时 JSON 后执行）：
  ```bash
  node "<wb-cli.mjs路径>" call wb_set_mindmap --file mm-payload.json --json
  ```
  或直接 CLI 快捷命令（新建页）：
  ```bash
  node "<wb-cli.mjs路径>" mindmap --file outline.md --structure logic --new-page "汇报提纲" --json
  ```

写入成功返回 `{ ok: true, pageId, structure, nodeCount, merge }`。注意：目标页是当前活跃页且不在脑图模式时，系统会自动切换到脑图模式展示。

### 5. 核验结果

1. 读取返回的 `nodeCount`，核对是否符合你的大纲节点总数（例如 1 个根 + 3 个一级 + 8 个二级 = 12 个节点；`merge: true` 时返回的是合并后整棵树的节点总数）。
2. 调 `wb_get_mindmap`（`{ pageId, format: "outline" }`）抽查文字和父子层级是否与预期一致（尤其是 `merge` 后检查新分支确实挂在了正确的父节点下）。
3. 若挂错了位置或想撤销本次写入：在目标页可调用 `wb_undo`（撤销画布操作对纯脑图状态的撤销视当前原生栈而定，更稳妥的做法是用 `merge: false` 重新写入正确完整的大纲覆盖这张 AI 刚建的脑图页，或在整体覆盖前先保留原大纲文本以便恢复）。
   - **重要**：因为脑图是整棵结构树写入，做 `merge` 之前先用 `wb_get_mindmap` 把原大纲保存在上下文里——这样一旦合并结果不理想，你可以立刻用原始大纲恢复，做到无损修改！

## 安全红线

- 默认使用 `mode: "new"`（新页面）或 `merge: true`（增量合并），**绝不在未确认的情况下用 `mode: "current"` 覆盖用户已有的脑图页**。
- `parentText` 要取自刚通过 `wb_get_mindmap` 读到的真实节点文字（尽量选唯一的文字，避免「总结」「其他」这类可能重名的词；若有重名节点，会匹配第一个找到的节点）。

## 参考文件

- `references/outline-rules.md`：大纲解析器精确行为、缩进容错、多根合并规则、`parentText` 匹配机制与常见坏例子。
