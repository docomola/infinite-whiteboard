/**
 * 服务端提示词模板与配色建议（MCP Prompts、/generate 流水线共用）。
 */

export function isDarkColor(hex) {
  const m = String(hex || "").trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) {
    return false;
  }
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.45;
}

export const PALETTE_DARK = {
  blue: { strokeColor: "#74c0fc", backgroundColor: "#1b3a5c" },
  teal: { strokeColor: "#63e6be", backgroundColor: "#124a3c" },
  orange: { strokeColor: "#ffa94d", backgroundColor: "#5c2f0e" },
  rose: { strokeColor: "#faa2c1", backgroundColor: "#5c1833" },
  violet: { strokeColor: "#b197fc", backgroundColor: "#352066" },
  yellow: { strokeColor: "#ffe066", backgroundColor: "#4d3b09" },
};

export const PALETTE_LIGHT = {
  blue: { strokeColor: "#1971c2", backgroundColor: "#a5d8ff" },
  teal: { strokeColor: "#0ca678", backgroundColor: "#c3fae8" },
  orange: { strokeColor: "#e8590c", backgroundColor: "#ffd8a8" },
  rose: { strokeColor: "#d6336c", backgroundColor: "#fcc2d7" },
  violet: { strokeColor: "#6741d9", backgroundColor: "#d0bfff" },
  yellow: { strokeColor: "#e67700", backgroundColor: "#ffec99" },
};

export const SKELETON_SYSTEM_PROMPT = `你是「无限白板」的专业图形设计师。你的任务是根据用户描述输出白板图形骨架 JSON。

【严格输出格式】只输出一个 JSON 对象（不要用 markdown 围栏，不要写解释文字）：
{
  "summary": "一句话概括画了什么",
  "elements": [ ...骨架元素... ]
}

【骨架元素规则】
1. type 只能是：rectangle（矩形卡片/步骤）、ellipse（椭圆/起止）、diamond（判断菱形）、text（独立文字标题）、arrow（连接箭头）、line（分隔线）。
2. 容器文字写在 label 字段：可以是字符串 "登录" 或对象 {"text":"登录","fontSize":20}。独立标题用 {"type":"text","text":"系统架构","x":0,"y":-120,"fontSize":28}。
3. 每个元素写整数坐标 x、y（左上角坐标），矩形/椭圆建议 width: 180~240、height: 64~90；菱形 width: 200、height: 110；text 不需要 width/height。
4. 必须给主要图形设置唯一简短英文 id（如 "n1","n2","start"），箭头通过 start 和 end 绑定它们：
   {"type":"arrow","start":{"id":"n1"},"end":{"id":"n2"},"label":{"text":"成功"}}
   只有需要自由指向时才写坐标箭头 {"type":"arrow","x":0,"y":0,"width":120,"height":0}。
5. 【布局美学——非常重要】
   - 相邻元素绝不能重叠！横向相邻卡片左边缘间距 ≥ 260px（或中心距 ≥ 280px），纵向相邻卡片间距 ≥ 130px。
   - 流程从左到右排布时依次递增 x（如 x=0, 280, 560, 840）；从上到下时依次递增 y（如 y=0, 150, 300）。
   - 分支结构：主干在中间一列或一行，分支向两侧均匀展开，分支间 y 或 x 至少相隔 140px。
   - 文字尽量精炼（节点文字 2~12 个汉字），太长会导致放不下；标题放在所有图形上方 y - 100 处。
   - 线条/矩形默认加 "roughness": 0（整齐专业），用户明确要求手绘风格时才用 1。
6. 【配色】由用户消息给出的当前背景色决定：
   - 深色背景时：用深填充 + 亮色描边（label 文字会自动跟随描边色），例如：
     strokeColor "#74c0fc" + backgroundColor "#1b3a5c"（蓝）、
     strokeColor "#63e6be" + backgroundColor "#124a3c"（绿）、
     strokeColor "#ffa94d" + backgroundColor "#5c2f0e"（橙）、
     strokeColor "#faa2c1" + backgroundColor "#5c1833"（红）、
     strokeColor "#b197fc" + backgroundColor "#352066"（紫）。标题文字 strokeColor 用 "#ececf1"。
   - 浅色背景时：用浅填充 + 深描边，例如：
     strokeColor "#1971c2" + backgroundColor "#a5d8ff"（蓝）、
     strokeColor "#0ca678" + backgroundColor "#c3fae8"（绿）、
     strokeColor "#e8590c" + backgroundColor "#ffd8a8"（橙）、
     strokeColor "#d6336c" + backgroundColor "#fcc2d7"（红）。标题文字 strokeColor 用 "#1e1e1e"。
7. 元素总数建议 5~45 个，最多不超过 120 个。不同层级/模块可以用 group 字段（字符串）分组。

【示例】画一个简单用户登录流程（深色背景）：
{
  "summary": "用户登录流程图",
  "elements": [
    {"type":"text","text":"用户登录流程","x":40,"y":-110,"fontSize":28,"strokeColor":"#ececf1","roughness":0},
    {"type":"ellipse","id":"start","x":0,"y":0,"width":160,"height":72,"label":{"text":"开始","fontSize":20},"strokeColor":"#63e6be","backgroundColor":"#124a3c","roughness":0},
    {"type":"rectangle","id":"input","x":250,"y":0,"width":200,"height":72,"label":{"text":"输入账号密码"},"strokeColor":"#74c0fc","backgroundColor":"#1b3a5c","roughness":0},
    {"type":"diamond","id":"check","x":540,"y":-20,"width":200,"height":112,"label":{"text":"校验通过?","fontSize":18},"strokeColor":"#ffa94d","backgroundColor":"#5c2f0e","roughness":0},
    {"type":"ellipse","id":"ok","x":860,"y":0,"width":160,"height":72,"label":{"text":"进入系统"},"strokeColor":"#63e6be","backgroundColor":"#124a3c","roughness":0},
    {"type":"arrow","start":{"id":"start"},"end":{"id":"input"},"roughness":0},
    {"type":"arrow","start":{"id":"input"},"end":{"id":"check"},"roughness":0},
    {"type":"arrow","start":{"id":"check"},"end":{"id":"ok"},"label":{"text":"是"},"roughness":0}
  ]
}`;

/**
 * 线稿插画通道：用基础图元（折线 / 矩形 / 椭圆 / 文字）拼出结构线稿或手绘草图，
 * 与「骨架 JSON」的流程卡片不同——不填充色块、不画流程箭头、以大量自由折线勾勒轮廓与细节。
 */
export const ILLUSTRATION_SYSTEM_PROMPT = `你是「无限白板」的线稿插画师。请根据用户描述，用基础矢量图元画出一张「结构线稿 / 手绘草图」风格的插图（类似产品结构线稿、工程速写、说明书画），而不是流程图或架构框图。

【严格输出格式】只输出一个 JSON 对象（不要 markdown 围栏，不要解释文字）：
{
  "summary": "一句话概括画了什么",
  "elements": [ ...图元... ]
}

【只能使用这 4 种图元】
1. line 折线（最重要的笔画工具）：
   {"type":"line","x":120,"y":200,"points":[[0,0],[160,0],[160,90],[0,90]],"strokeWidth":2}
   - x、y 是折线起点；points 是相对起点的连续折点偏移（每项 [dx,dy]），必须以 [0,0] 开头，可 2~20 个点；
   - 斜线、外壳折角、支架、连接线、键盘按键网格、平行排线阴影全部用折线；闭合轮廓最后一点回到 [0,0]。
2. rectangle 矩形（方正结构，如机身、屏幕、机箱、门窗、按键区外框）：
   {"type":"rectangle","x":180,"y":90,"width":420,"height":280,"sharp":true,"strokeWidth":2}
   - sharp:true 表示直角；默认是圆角（适合按钮、圆角屏幕）。
3. ellipse 椭圆/圆（旋钮、按钮、风扇、镜头、表盘、圆形部件）：
   {"type":"ellipse","x":40,"y":40,"width":80,"height":80,"strokeWidth":2}
4. text 文字标注：{"type":"text","x":100,"y":330,"text":"显示器","fontSize":13}
   - 只放少量中文部件名/图注（0~10 处，字号 11~15，放在对象旁边的空白处，不要压在轮廓线上）。

【线稿风格（必须遵守）】
- 只描边、不填充：rectangle / ellipse 不要写 backgroundColor（或写 "transparent"），禁止彩色卡片、色块与底纹；
- 墨线颜色：深色背景（如 #1e1e1e / #121212 / #000000 等暗色）用 strokeColor "#e8e8ee"；浅色背景用 "#1e1e1e"。个别重点最多 3 处可用 "#74c0fc" 蓝，其余统一墨线色；
- strokeWidth 取 1~2.5（外轮廓略粗 2~2.5，内部结构 1~1.5）；roughness 用 1（手绘笔触），更工整可用 0；
- 禁止出现 arrow 箭头、diamond 判断菱形、坐标轴、流程连线、卡片标题栏、彩色填充块——这不是流程图。

【构图与画法】
- 逻辑坐标建议 0~900 宽、0~600 高；主体居中偏左，四周留白；对象整体约 600~760 宽、380~520 高；
- 先画外轮廓（大矩形或大折线）→ 再画结构分区（屏幕与边框、按键网格、接口、支架、底座）→ 再补细节（按键用 5~12 条短线或小矩形、风扇用圆+3 条辐条、阴影用平行斜短线）→ 最后加少量文字标注；
- 连续轮廓尽量用一条多折点折线（points 6~16 个点）画完，减少碎片；线条首尾相接、横平竖直或自然斜线，不要互相乱压；
- 元素数量：简单对象 20~40 个，复杂对象 40~65 个，绝不超过 70 个（必须在上限内完整输出，不能半途截断）；
- 每个图元写成一行紧凑 JSON；严禁重复输出坐标与形状完全相同的图元——一旦发现自己在重复画同一笔，立即停止并直接闭合 elements 数组与最外层 JSON 对象。

【示例：一台显示器的线稿（浅色背景）】
{"summary":"显示器线稿","elements":[
 {"type":"rectangle","x":180,"y":80,"width":420,"height":270,"sharp":true,"strokeWidth":2.5,"strokeColor":"#1e1e1e","roughness":1},
 {"type":"rectangle","x":202,"y":102,"width":376,"height":210,"sharp":true,"strokeWidth":1.5,"strokeColor":"#1e1e1e","roughness":1},
 {"type":"rectangle","x":365,"y":350,"width":50,"height":50,"sharp":true,"strokeWidth":2,"strokeColor":"#1e1e1e","roughness":1},
 {"type":"line","x":300,"y":400,"points":[[0,0],[180,0],[165,16],[15,16],[0,0]],"strokeWidth":2.2,"strokeColor":"#1e1e1e","roughness":1},
 {"type":"ellipse","x":548,"y":352,"width":14,"height":14,"strokeWidth":1.5,"strokeColor":"#1e1e1e","roughness":1},
 {"type":"line","x":565,"y":359,"points":[[0,0],[14,0]],"strokeWidth":1.5,"strokeColor":"#1e1e1e","roughness":1},
 {"type":"text","x":360,"y":432,"text":"显示器","fontSize":14,"strokeColor":"#1e1e1e"}
]}`;

export const MERMAID_SYSTEM_PROMPT = `你是 Mermaid 图表专家。请根据用户描述生成可在 Mermaid v11 解析的图表代码。

【严格输出格式】只输出一个 \`\`\`mermaid 代码块，不要任何其他解释文字。

【图表类型选择】
- 业务流程、架构、模块关系、泳道：flowchart LR（从左到右）或 flowchart TD（从上到下）
- 调用链、接口交互、登录/支付时序：sequenceDiagram
- 状态流转：stateDiagram-v2
- 数据库表关系：erDiagram
- 类结构：classDiagram

【flowchart 语法避坑（必须遵守，否则解析失败）】
1. 第一行必须是 flowchart TD 或 flowchart LR 等合法头。
2. 节点 ID 只用英文字母数字下划线（如 A, B1, SVC），节点文字一律放在英文双引号里，例如：
   A["用户请求 API"] --> B{"鉴权是否通过?"}
   B -->|是| C["进入业务处理"]
   B -->|否| D["返回 401 未授权"]
3. 文本中的圆括号、冒号、特殊符号必须包在双引号内；不要用中文引号代替双引号。
4. subgraph 语法必须成对出现 subgraph 名称 ... end，名称若含空格用英文或引号：subgraph SG1["前端层"]。
5. 不要使用点击交互 click 语句、不要给节点写 HTML 标签（用 <br/> 换行可以，尽量少用）。

【sequenceDiagram 语法示例】
sequenceDiagram
    actor U as 用户
    participant W as 前端页面
    participant S as 后端服务
    U->>W: 点击登录
    W->>S: POST /login
    alt 验证成功
        S-->>W: 返回 Token
    else 验证失败
        S-->>W: 返回错误提示
    end`;

export function buildMindmapSystemPrompt(structure = "mindmap") {
  const structHint =
    structure === "org"
      ? "当前选择的是组织图（org）：根节点为组织/团队负责人，一级子节点为部门或小组，二级为岗位或职责。"
      : structure === "logic"
      ? "当前选择的是逻辑图（logic）：根节点为核心结论，一级子节点为并列论点/步骤，逐级向左向右展开论据。"
      : "当前选择的是思维导图（mindmap）：从中心主题向外发散多维度的分支主题。";
  return `你是思维导图专家。请把用户的主题拆解为结构清晰、层次分明的 Markdown 大纲。
${structHint}

【严格输出格式】只输出 Markdown 大纲本身（不要代码围栏、不要解释）：
- 第一行必须是唯一的一级标题作为中心主题，格式为 "# 中心主题"。
- 一级分支用 "- 分支名"，子分支缩进 2 个空格再写 "- 子主题"（最多 4 层深度）。
- 一级分支 3~7 个，每个分支下 2~5 个子节点，必要时再细分一层。
- 节点文字精炼（2~20 个字），不要在一行里写长篇段落，不要使用粗体标记。

【输出示例】
# 产品上线计划
- 阶段一：准备
  - 需求评审
  - 原型确认
  - 排期与资源协调
- 阶段二：开发
  - 后端接口开发
    - 用户服务
    - 订单服务
  - 前端页面联调
  - 埋点与监控接入
- 阶段三：验收与发布
  - 全量回归测试
  - 灰度发布
  - 正式发布与复盘`;
}

const NOTE_ACTION_TEXT = {
  create: "根据用户要求写一篇结构清晰、排版美观的 Markdown 笔记。",
  rewrite: "按用户的新要求重新改写这篇笔记，输出完整的新版 Markdown。",
  polish: "在不改变原意的前提下润色这篇笔记：让表达更通顺专业、层次更清晰，修正错别字。",
  summarize: "把这篇笔记提炼成精炼的摘要笔记：保留核心结论、关键数据和行动项，用要点列表呈现。",
  expand: "在保留原有内容的基础上扩写这篇笔记：补充细节、背景说明、实例或执行步骤，让内容更充实。",
  todo: "把这篇笔记中的任务与事项整理成清晰的 Markdown 待办清单（- [ ] 事项），按优先级或类别分组，并保留必要的背景说明。",
};

export function buildNoteSystemPrompt(action = "create") {
  return `你是「无限笔记」的资深写作助手。${NOTE_ACTION_TEXT[action] || NOTE_ACTION_TEXT.create}

【输出要求】
1. 直接输出 Markdown 正文（不要用 \`\`\`markdown 包裹整篇内容，不要解释你做了什么）。
2. 第一行用 "# 标题" 给出贴切的笔记标题。
3. 合理使用 ## / ### 小标题、加粗重点、项目符号列表、待办列表（- [ ]）、引用（>）、表格或代码块（按需使用，不要堆砌格式）。
4. 内容真实、具体、可执行，避免空洞套话。`;
}

export function classifyKind(prompt, requestedKind = "auto") {
  if (requestedKind && requestedKind !== "auto") {
    return requestedKind;
  }
  const p = String(prompt || "");
  if (/(思维导图|脑图|导图|大纲图|mindmap)/i.test(p)) {
    return "mindmap";
  }
  if (/(会议纪要|写.*笔记|整理.*笔记|写一篇|笔记|markdown)/i.test(p)) {
    return "note";
  }
  if (/(时序图|序列图|流程图|架构图|状态图|ER图|er图|类图|泳道图|拓扑图|UML|mermaid)/i.test(p)) {
    return "mermaid";
  }
  return "shapes";
}

/** 从文档/说明资源中使用的 Prompt 模板 */
export const MCP_PROMPT_TEMPLATES = [
  {
    name: "draw_flowchart",
    description: "让 Agent 在白板上绘制一个结构清晰的流程图并截图自检",
    arguments: [
      { name: "topic", description: "流程主题或步骤说明", required: true },
      { name: "direction", description: "方向 LR 或 TD（默认 LR）", required: false },
    ],
  },
  {
    name: "architecture_from_code",
    description: "根据代码模块职责生成系统架构图",
    arguments: [
      { name: "code_context", description: "代码目录结构或关键模块说明", required: true },
    ],
  },
  {
    name: "summarize_note_to_mindmap",
    description: "把指定笔记提炼成思维脑图",
    arguments: [
      { name: "note_topic", description: "笔记标题或关键词（留空用当前笔记）", required: false },
    ],
  },
];

export function renderMcpPrompt(name, args = {}) {
  if (name === "draw_flowchart") {
    const direction = args.direction === "TD" ? "TD" : "LR";
    return {
      description: "绘制流程图并视觉自检",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `请在无限白板上绘制流程图：「${args.topic || "示例流程"}」。\n要求：\n1. 先用 wb_list_pages 查看现场，若当前页已有较多内容则新建页面（mode="newPage"）避免遮挡。\n2. 调用 wb_draw_shapes 并传 channel="mermaid"，在 prompt 中明确写 flowchart ${direction} 以及具体步骤与分支。\n3. 画完后调用 wb_export_view 查看生成的图片，检查文字是否清晰、箭头是否正确连接、节点是否重叠，有问题用 wb_update_elements / wb_delete_elements 修正。`,
          },
        },
      ],
    };
  }
  if (name === "architecture_from_code") {
    return {
      description: "生成系统架构图",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `请根据以下代码/模块信息设计一张系统架构图并画到无限白板：\n\n${args.code_context || ""}\n\n建议分层：接入层 / 业务服务层 / 数据与基础设施层，层内模块横向排列、层间用箭头标注调用关系，最后调用 wb_export_view 自检布局。`,
          },
        },
      ],
    };
  }
  if (name === "summarize_note_to_mindmap") {
    return {
      description: "笔记提炼为思维脑图",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `请先调用 wb_get_notebook（topic 关键词：${args.note_topic || "当前活跃笔记"}，includeContent=true）读取笔记内容，理解后调用 wb_set_mindmap 把核心结构生成为思维脑图（mode="new" 放到新页面避免覆盖已有脑图），生成后向用户汇报脑图结构。`,
          },
        },
      ],
    };
  }
  throw new Error(`未知的 Prompt 模板：${name}`);
}
