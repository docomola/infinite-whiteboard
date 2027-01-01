# 数据规范 · 图形骨架、脑图与笔记

本篇定义所有 AI 通道共用的输入输出数据格式，以及浏览器端开放 SDK `window.WBAI` 的接口规范。

## 一、骨架图形 JSON（Skeleton Elements）

骨架是一种简化的 JSON 图形描述，由官方 `convertToExcalidrawElements` 转换为正式 Excalidraw 元素（自带绑定文字、箭头连接关系与样式）。

### 外层包装

以下三种输入在内部规范化器 `normalizeSkeletonList` 中均可识别：

- 纯数组：`[ { "type": "rectangle", ... }, ... ]`
- 模型标准输出对象（推荐）：`{ "summary": "一句话说明", "elements": [ ... ] }`
- 兼容字段：`{ "shapes": [ ... ] }`

注意：通过工具 `wb_draw_shapes` 直接传结构化数据时，参数名固定为 **`elements`**（数组），例如 `{ "elements": [...], "mode": "newPage", "pageName": "架构图" }`。

### 支持的元素类型（`type`）

仅支持 6 种基础类型（`required: ["type"]`）：

- `rectangle`：矩形卡片、模块、步骤。
- `ellipse`：椭圆、起止节点。
- `diamond`：菱形判断条件。
- `text`：独立文字标题、注释标签（不需要 `width`/`height`，文字写 `text`）。
- `arrow`：连接箭头（默认带末端箭头 `endArrowhead: "arrow"`）。
- `line`：普通线条或分割线（用 `points` 描述相对点集，如 `[[0,0],[400,0]]`）。

### 通用字段说明

- `id`：自定义逻辑 id（如 `"n1"`、`"start"`），仅供同一次调用内箭头 `start`/`end` 引用；真正写入画布时会重新生成全局唯一 id（因此多次应用同一预览不会 id 冲突）。
- `x`、`y`：左上角坐标（数字，相对坐标即可）。如果当前页采用 `append` 模式，服务端会自动把整组图形平移到现有内容右侧空白处（间距 80px），页面为空时放到视口中心。
- `width`、`height`：宽高。建议矩形/椭圆 `180~240 × 64~90`，菱形 `200 × 110`（最小限制 20，最大 4000）。
- `strokeColor`：描边颜色（十六进制如 `#1971c2`，也支持 CSS 颜色名）。容器上的独立 `text` 文字颜色默认跟随容器描边色。
- `backgroundColor`：填充颜色（如 `#a5d8ff` 或 `"transparent"` 透明）。
- `fillStyle`：`solid`（实心，默认推荐）、`hachure`（斜线填充）、`cross-hatch`（交叉线填充）。
- `strokeWidth`：线宽，1~8（常用 1 或 2）。
- `strokeStyle`：`solid`（实线）、`dashed`（虚线）、`dotted`（点线）。
- `roughness`：手绘抖动程度 `0~2`。**整齐专业的架构图/流程图务必传 `0`**；默认不传时为 `1`（经典手绘风）。
- `opacity`：不透明度 `0~100`，默认 `100`。
- `group`：分组名字符串（自动清洗为非字母数字下划线连字符并截断到 40 字符，映射为 `groupIds`）。同一分组的元素在画布上点选一个即可整体移动。
- `roundness` 或 `sharp`：容器设 `"roundness": false` 或 `"sharp": true` 可画直角矩形（默认圆角）。

### 文字与标签写法

- **容器（rectangle / ellipse / diamond）文字**：用 `label`，三种写法等价或进阶：
  - 简写字符串：`"label": "用户服务"`
  - 简写 text 字段：`"text": "用户服务"`（容器上没有 `label` 时会自动当作 label 处理）
  - 完整对象：`"label": { "text": "用户服务", "fontSize": 18, "color": "#ffffff" }`（`fontSize` 范围 10~64，`color` 可选，不传时文字自动跟随描边色以适配深浅背景）。
  - 容器内文字建议控制在 **2~12 个汉字**，太长会溢出或换行难看。
- **箭头标签**：`"label": "是"` 或 `"label": { "text": "校验失败", "fontSize": 14 }`（箭头 label 字号默认 16，范围 10~48）。
- **独立标题文字**：`{ "type": "text", "text": "系统总体架构", "x": 0, "y": -100, "fontSize": 28, "strokeColor": "#ececf1" }`，支持 `textAlign`（`left`/`center`/`right`）与 `fontSize`（10~96，默认 20）。

### 箭头连接规则（重点）

骨架箭头支持 3 种端点写法（`start`/`end` 也兼容别名 `from`/`to`）：

1. **绑定逻辑 id（强烈推荐）**：`"start": { "id": "n1" }, "end": { "id": "n2" }`
   - 必须给被引用的容器设置 `id` 字段。
   - 支持**前向引用**：箭头写在目标节点前面也没关系，规范化器会二次扫描回填箭头起止坐标与 `points`。
   - 转换后箭头带官方 `startBinding` / `endBinding`，后续在画布上拖动节点，箭头会自动跟随！
   - 绑定后箭头自动从源节点中心指向目标节点中心（官方转换器会自动吸附到边缘连接点）。因此**给绑定 id 的箭头不要再传 `points`**，由系统按节点相对位置自动计算。
2. **坐标端点**：`"start": { "x": 180, "y": 50 }, "end": { "x": 280, "y": 50 }`（也支持数组简写 `[180, 50]`、`[280, 50]`）。适合跨空白区域自由连线。
3. **经典偏移写法**：传 `x, y, width, height` 而不传 `start/end`（作为起止偏移量计算）。

箭头箭头头部样式：`endArrowhead`（默认 `"arrow"`）与 `startArrowhead`，传 `null` 表示无箭头（画双向箭头时设 `"startArrowhead": "arrow"`）。

### 配色规范（按背景色自动匹配）

工具会先判断画布背景色是深是浅，选用对应配色板：

**深色背景（如默认 `#15151a` 或 `#1e1e24`）：深填充 + 亮描边 + 文字跟随亮描边**
- 蓝：stroke `#74c0fc` / fill `#1b3a5c`
- 绿：stroke `#63e6be` / fill `#124a3c`
- 橙：stroke `#ffa94d` / fill `#5c2f0e`
- 红：stroke `#faa2c1` / fill `#5c1833`
- 紫：stroke `#b197fc` / fill `#352066`
- 黄：stroke `#ffe066` / fill `#4d3b09`
- 标题文字色：`#ececf1`

**浅色背景（如 `#ffffff`）：浅填充 + 深描边**
- 蓝：stroke `#1971c2` / fill `#a5d8ff`
- 绿：stroke `#0ca678` / fill `#c3fae8`
- 橙：stroke `#e8590c` / fill `#ffd8a8`
- 红：stroke `#d6336c` / fill `#fcc2d7`
- 紫：stroke `#6741d9` / fill `#d0bfff`
- 黄：stroke `#e67700` / fill `#ffec99`
- 标题文字色：`#1e1e1e`

### 布局防重叠黄金法则

- 相邻矩形左边缘横向间距 **≥ 260px**（例如 `x` 取 `0, 280, 560, 840`），纵向相邻间距 **≥ 130px**（`y` 取 `0, 150, 300`）。
- 分支节点之间至少间隔 **140px**，主干放中间，分支向两侧对称展开。
- 大标题放在所有图形上方 `y = minY - 110` 左右，字号 `26~28`。
- 单次生成元素总数建议 **5~45 个**，最多不超过 120 个（规范化上限 300）。

### 放置模式 `mode` 与防叠放

`wb_draw_shapes` 和 `wb_insert_mermaid` 支持：

- `append`（默认）：自动计算当前页非删除元素的包围盒 `maxX`，把新图形整体平移到 `maxX + 80` 处（页面为空时放到当前视口中心）。不会压在原有图形上面。
- `replace`：替换目标页内容（只保留本次新元素）。谨慎使用。
- `newPage`：新建一个页面（名称取 `pageName`，默认「AI 生成图形」）并切换过去，把图形居中显示并适应视口缩放。这是最安全的推荐模式。

### 完整示例

```json
{
  "summary": "缓存读写流程",
  "elements": [
    { "type": "text", "text": "缓存读写流程", "x": 60, "y": -100, "fontSize": 26, "strokeColor": "#1e1e1e", "roughness": 0 },
    { "type": "rectangle", "id": "req", "x": 0, "y": 0, "width": 180, "height": 72, "label": "收到请求", "strokeColor": "#1971c2", "backgroundColor": "#a5d8ff", "roughness": 0 },
    { "type": "diamond", "id": "hit", "x": 270, "y": -20, "width": 200, "height": 112, "label": "缓存命中?", "strokeColor": "#e8590c", "backgroundColor": "#ffd8a8", "roughness": 0 },
    { "type": "ellipse", "id": "ret", "x": 560, "y": -80, "width": 180, "height": 72, "label": "直接返回", "strokeColor": "#0ca678", "backgroundColor": "#c3fae8", "roughness": 0 },
    { "type": "rectangle", "id": "db", "x": 560, "y": 80, "width": 180, "height": 72, "label": "查询数据库", "strokeColor": "#1971c2", "backgroundColor": "#a5d8ff", "roughness": 0 },
    { "type": "arrow", "start": { "id": "req" }, "end": { "id": "hit" }, "roughness": 0 },
    { "type": "arrow", "start": { "id": "hit" }, "end": { "id": "ret" }, "label": "命中", "roughness": 0 },
    { "type": "arrow", "start": { "id": "hit" }, "end": { "id": "db" }, "label": "未命中", "roughness": 0 },
    { "type": "arrow", "start": { "id": "db" }, "end": { "id": "ret" }, "roughness": 0 }
  ]
}
```

## 二、Mermaid 通道规范

- 支持 Mermaid 官方语法：流程图 `flowchart` / `graph`（TD/TB/LR/RL/BT）、时序图 `sequenceDiagram`、状态图 `stateDiagram-v2`、ER 图 `erDiagram`、类图 `classDiagram`、甘特图 `gantt` 等（底层为 `@excalidraw/mermaid-to-excalidraw`）。
- 可直接传完整 ` ```mermaid ... ``` ` 围栏，内部会自动剥离围栏与多余说明文字。
- **自动修复机制**：Mermaid 解析失败时，服务端把「上一次代码 + 解析器报错信息」回喂给模型要求修正，最多尝试 3 次；`channel=auto` 下 3 次仍失败会自动切换到骨架 JSON 通道重画，保证用户大概率能拿到结果。
- **离线模式限制**：没有浏览器在线时，无法加载浏览器里的 Mermaid 库，内置了轻量 `flowchart` / `graph` 解析器（支持 `A[文字]`、`B{判断}`、`((圆形))`、箭头 `-->`、`-->|文字|`、`-.->` 等常见写法的 BFS 分层布局）；复杂图类型离线会报错并提示「请先在浏览器打开白板」。

## 三、思维脑图大纲规范

`wb_set_mindmap` 的 `outline` 为 Markdown 文本，解析规则（`parseOutlineTree`）：

- **根节点**：第一行 `# 标题`（也支持 `##` 等更深层级标题，取第一个标题作为根）。若没有标题，取第一个非空文本行或回退默认根名。
- **分支与子分支**：使用 `- ` 或 `* ` 列表项，**缩进层级用空格表示**（2 个或 4 个空格为一级，按缩进栈解析父子关系，不要求固定空格数但父子必须缩进递增）。
- 解析时会自动跳过 ` ``` ` 代码块内容，去除行内多余格式。
- 如果有多个并列一级标题，会自动合并到一个总根节点下，保证脑图始终是**单根树**。

示例：

```markdown
# 产品季度规划
- 市场增长
  - 渠道拓展
    - 线上投放
    - 行业展会
  - 品牌建设
- 产品迭代
  - 核心体验优化
  - 企业版功能
- 团队建设
  - 招聘 3 名研发
  - 季度技术培训
```

三种结构 `structure`：

- `mindmap`：经典中心向四周放射的脑图（一级分支自动按 8 色主题色轮分配 `color`：`idx % 8`）。
- `logic`：逻辑图（从左向右树状展开）。
- `org`：组织架构图（自上而下的层级树）。

合并语义（`merge: true`）：深度克隆新脑图并重分配节点 id 后挂到目标节点下。目标父节点取 `parentText` 匹配到的现有节点（找不到或未传则取根节点 `rootId`）。挂载时若新大纲的 `#` 根标题文字与目标父节点文字**完全相同**（`sameRoot`），会去掉根外壳直接把子分支并入；否则把新根节点本身作为一个新分支挂入。

## 四、笔记（Notebook）规范

- 数据存储在页面的 `notebook` 字段（`version: 2`），包含 `folders`（分组 `{ id, title, emoji, collapsed }`）与 `notes`（笔记 `{ id, folderId, title, emoji, markdown }`，`folderId` 为 `null` 表示未分组）。
- 通过 `wb_write_note` 写入时：
  - `title` 未传时自动从 Markdown 第一个 `# 标题` 提取（没有标题则截正文首行）。
  - `folderTitle` 不存在时自动新建同名分组（默认 emoji 📒）。
  - 新建笔记插入到列表顶部并设为 `activeNoteId`；若目标页是当前活跃页且不在笔记模式，会自动切换到笔记模式让用户立即看到。
  - 非 `create` 动作找不到目标笔记时安全降级为新建，不会误改其他笔记。

## 五、浏览器端 SDK：`window.WBAI`

页面加载完成后，`window.WBAI` 与 `window.WBAI.v1`（同一版本对象的独立浅拷贝，无循环引用）自动挂载。

### 方法与属性

- `WBAI.version`：字符串版本号（如 `"1.0.0"`）。
- `WBAI.tools()`：返回全部可用工具元数据数组（19 个内置工具 + 通过 `register` 注册的自定义工具），每项含 `{ name, title, description, inputSchema, mutating, dangerous, source }`。
- `await WBAI.invoke(name, args = {})`：在当前页面本地直接执行工具（**不经过网络桥接**）。
  - 名称归一化兼容驼峰与点号：例如 `WBAI.invoke("drawShapes", ...)`、`wb.drawShapes` 都会归一化为 `wb_draw_shapes`；自定义工具名若不以 `wb_` 开头也会自动补上 `wb_`（建议自定义名显式带 `wb_` 或直接用自定义全名后调用时用全名）。
  - 自定义工具若声明了 `inputSchema`，执行前会先用 Schema 校验参数。
- `WBAI.register(def)`：注册自定义工具，返回一个「取消注册」函数 `() => void`。
  - `def` 格式：`{ name: "wb_my_export_svg", title: "导出SVG", description: "导出当前页面为 SVG 文本", inputSchema: { type: "object", properties: {} }, mutating: false, handler: async (args) => ({ ok: true, svg: "..." }) }`
  - 注册后会派发浏览器事件 `wb:ai-tools-changed`；自定义工具可通过 `WBAI.tools()`、`WBAI.invoke()` 以及桥接 `POST /api/ai/v1/tools/<name>` / `POST /api/ai/v1/invoke` 被外部 Agent 调用（外部调用时浏览器会收到 SSE 指令并在 `executeAiTool` 中命中你的自定义 `handler`）。
- `WBAI.on(eventName, callback)` / `WBAI.off(eventName, callback)`：订阅/取消画布与 AI 事件。返回取消订阅函数。
  - 事件名：
    - `canvas:changed`：画布元素发生变化（节流触发），payload 含当前页面与元素数量等摘要。
    - `page:switched`：切换活跃页面时触发。
    - `ai:applied`：AI 成功写入图形/脑图/笔记后触发，payload 含 `{ kind: "shapes" | "mindmap" | "note", pageId, ... }`。
- `WBAI.context()`：同步返回当前白板上下文摘要（文档名、页面列表、当前模式、当前活跃页等）。
- `await WBAI.generate(opts)`：调用服务端统一生成流水线 `/api/ai/v1/generate`。`opts` 与 HTTP `/generate` 请求体完全一致（如 `{ prompt: "画一个三角形构图", kind: "shapes", apply: false }` 拿预览，或 `apply: true` 直接落盘）。

### 控制台实操示例

```js
// 1. 查看工具
console.log(WBAI.tools().map(t => t.name));

// 2. 直接在当前页右侧画两个相连节点（无需 API Key）
await WBAI.invoke("wb_draw_shapes", {
  elements: [
    { type: "rectangle", id: "a", x: 0, y: 0, width: 180, height: 72, label: "客户端" },
    { type: "rectangle", id: "b", x: 280, y: 0, width: 180, height: 72, label: "服务端" },
    { type: "arrow", start: { id: "a" }, end: { id: "b" } }
  ]
});

// 3. 监听 AI 落盘事件
const unsubscribe = WBAI.on("ai:applied", (info) => console.log("AI 已写入：", info));
// 用完后取消订阅：unsubscribe()

// 4. 注册一个自定义工具并通过 HTTP 桥接远程调用它
window.__myCleanup = WBAI.register({
  name: "wb_count_shapes",
  description: "统计当前页面各类型图形数量",
  mutating: false,
  inputSchema: { type: "object", properties: {} },
  handler: async () => {
    const c = await WBAI.invoke("wb_get_canvas", { detail: "full" });
    const byType = {};
    for (const el of c.elements || []) byType[el.type] = (byType[el.type] || 0) + 1;
    return { pageId: c.pageId, byType };
  }
});
```

### `WBAI.invoke` 调用路径与画布底色自适应说明

- **双路径调用**：普通本地工具（如 `wb_draw_shapes` 传入 `elements` 骨架）直接在浏览器本地串行执行，延迟最低；带 `prompt` 的生成类调用（`wb_generate`、无 `elements` 的 `wb_draw_shapes`、无 `code` 的 `wb_insert_mermaid`、无 `outline`/`tree` 的 `wb_set_mindmap`、非字符串 `markdown` 的 `wb_write_note`）会自动请求桥接服务 `POST /api/ai/v1/invoke` 走模型生成流水线，并自动注入当前标签页的 `clientId`，确保画到当前画布。
- **有效画布背景色**：项目深色主题下若页面存储背景仍为默认纯白（`#ffffff`），画布实际渲染底色为 `#15151a`。`wb_status`、`wb_get_canvas` 与客户端心跳返回的 `viewBackgroundColor` / `backgroundColor` 均为该**有效底色**；`wb_get_canvas` 在读取活跃页时还会附带 `zoom` 与 `viewport`（`{ scrollX, scrollY, zoom }` 纯数字结构，可直接传给需要视口的参数）。
- **对比度自适应与防遮挡放置**：AI 新写入的图形会按有效画布底色自动校准描边、箭头与文字颜色（容器内文字优先按容器填充色计算 WCAG 对比度，已有画布元素不受影响）；放置位置会自动避开左侧工具栏、右侧 AI 面板与右侧属性栏所在的遮挡区域。
