# 骨架元素字段与 Schema 速查（whiteboard-draw 参考）

`wb_draw_shapes` 工具接收 `elements` 数组（以及可选放置参数 `mode`、`pageId`、`pageName`、`backgroundColor`）。每个元素最小必填字段为 `type`。

## 六种元素类型

1. **`rectangle`**：矩形卡片/步骤/模块。
   - 常用：`width`（180~240，默认 180）、`height`（64~90，默认 80）、`label`、`strokeColor`、`backgroundColor`、`roughness`、`id`。
2. **`ellipse`**：椭圆/开始结束节点。
   - 常用同 `rectangle`，默认 `width: 180, height: 80`。
3. **`diamond`**：菱形判断节点。
   - 建议 `width: 200, height: 110`（菱形内部文字空间小，label 控制在 4~8 个字，字号 16~18 更易读）。
4. **`text`**：独立文字（标题、分区注释）。
   - `text`（必填，文字内容，最长 500 字）、`fontSize`（默认 20，范围 10~96，主标题用 26~30）、`strokeColor`、`textAlign`（`left`/`center`/`right`）。
   - 不需要 `width`/`height`，也不需要 `label`（即使写了 `label` 也会转成 `text`）。
5. **`arrow`**：连接箭头。
   - `start` / `end`：端点定义（见下方箭头规则）。
   - `label`：连线上的标签（字符串或 `{ text, fontSize }`，字号默认 16）。
   - `endArrowhead`：末端箭头样式，默认 `"arrow"`；设 `null` 则无末端箭头。
   - `startArrowhead`：起点箭头样式（画双向箭头时设 `"arrow"`，默认无）。
   - `strokeColor`、`strokeWidth`、`strokeStyle`（`solid`/`dashed`/`dotted`）、`roughness`。
6. **`line`**：普通线条/分隔线。
   - 用 `x, y` 起点 + `points: [[0,0],[dx,dy], ...]` 相对点集（例如水平分隔线 `points: [[0,0],[800,0]]`）。
   - 若不写 `points`，按 `width`/`height` 构造。

## 文字标签 `label` 的三种等价/进阶形式

- 字符串：`{ "type": "rectangle", "label": "网关层", ... }`
- 容器 `text` 简写（容器没传 `label` 时自动把 `text` 当 label）：`{ "type": "rectangle", "text": "网关层" }`
- 对象：`"label": { "text": "网关层", "fontSize": 18, "color": "#ffffff" }`
  - `fontSize` 容器范围 10~64（默认 20）。
  - `color` 不传时，转换器会让文字自动跟随容器 `strokeColor`（这就是深底亮描边配色方案文字也清晰可读的原因）。

## 箭头端点绑定规则

`start` 和 `end` 接受（`from`/`to` 别名也可）：

- `{ "id": "逻辑id" }`：**首选**。引用同一批 `elements` 里某个元素的 `id` 字段。
  - 例子：节点 `id: "svcA"`，箭头 `start: { id: "svcA" }`。
  - 自动建立官方 `startBinding`/`endBinding`，用户在画布上拖动节点箭头会自动跟随！
  - 支持前向引用（箭头写在前面节点写在后面也能识别）。
  - 起止位置由系统自动对齐到两节点中心并计算 `points`；**不要在用 `id` 绑定的箭头上再传 `x/y/points`**，会被覆盖。
- `{ "x": 100, "y": 200 }` 或 `[100, 200]`：自由坐标端点（不绑定节点，适合指向空白区域或文字旁注）。若传坐标端点，系统以 `x = sx, y = sy` 为起点，`points: [[0,0],[ex-sx, ey-sy]]` 为偏移。
- 缺省 `start`/`end`：退回用元素自身 `x, y` 与 `width, height` 推导（起点 `(x,y)`，终点 `(x+width, y+height)`，`width` 默认 160、`height` 默认 0）。

## 样式与外观字段

- `strokeColor`：描边色（`#rrggbb` 等 CSS 颜色）。
- `backgroundColor`：填充色（不填为透明背景）。
- `fillStyle`：`solid`（推荐）/ `hachure` / `cross-hatch`。
- `strokeWidth`：整数 1~8（默认 2；精细图可设 1.5~2）。
- `strokeStyle`：`solid`（默认）/ `dashed`（常用虚线表示异步消息、依赖或弱关联）/ `dotted`（点线）。
- `roughness`：`0`（工整直线直角几何感，画正式架构图强烈建议 0）/ `1`（手绘默认）/ `2`（更强手绘抖动）。范围 0~2。
- `opacity`：0~100（默认 100；大面积背景分区框可设 `opacity: 45` 或填充半透明浅深色使内容突出，注意边框仍清晰）。
- `roundness` / `sharp`：容器传 `"roundness": false` 或 `"sharp": true` 变成直角矩形（默认圆角）。
- `group`：字符串分组名（自动清洗成字母数字 `_-`、≤40 字符），同组元素映射到同一 `groupIds`，在画布上成组选择。

## 输入外层包装容错

- `normalizeSkeletonList` 能识别纯数组、`{ elements: [...] }`、`{ shapes: [...] }`。
- 通过 `wb_draw_shapes` 工具调用时顶层参数必须是 `{ "elements": [...], ...放置参数 }`（若漏传 `elements` 而传了 `prompt`，服务端会改用模型生成图形）。

## 深色与浅色官方调色板（直接抄颜色即可保证好看）

深色背景（如 `#15151a` / `#1e1e24`）——文字自动跟随亮描边：
- 蓝：`strokeColor: "#74c0fc"`, `backgroundColor: "#1b3a5c"`
- 绿（成功/通过/主链路）：`strokeColor: "#63e6be"`, `backgroundColor: "#124a3c"`
- 橙（警告/判断/网关）：`strokeColor: "#ffa94d"`, `backgroundColor: "#5c2f0e"`
- 粉/红（异常/拒绝/风险）：`strokeColor: "#faa2c1"`, `backgroundColor: "#5c1833"`
- 紫（存储/中间件/外部服务）：`strokeColor: "#b197fc"`, `backgroundColor: "#352066"`
- 黄（重点强调/缓存）：`strokeColor: "#ffe066"`, `backgroundColor: "#4d3b09"`
- 独立标题文字 `strokeColor: "#ececf1"`，次级说明文字 `strokeColor: "#adb5bd"`。

浅色背景（如 `#ffffff`）——深描边浅填充：
- 蓝：`strokeColor: "#1971c2"`, `backgroundColor: "#a5d8ff"`
- 绿：`strokeColor: "#0ca678"`, `backgroundColor: "#c3fae8"`
- 橙：`strokeColor: "#e8590c"`, `backgroundColor: "#ffd8a8"`
- 红/粉：`strokeColor: "#d6336c"`, `backgroundColor: "#fcc2d7"`
- 紫：`strokeColor: "#6741d9"`, `backgroundColor: "#d0bfff"`
- 黄：`strokeColor: "#e67700"`, `backgroundColor: "#ffec99"`
- 独立标题文字 `strokeColor: "#1e1e1e"`，次级说明文字 `strokeColor: "#495057"`。
