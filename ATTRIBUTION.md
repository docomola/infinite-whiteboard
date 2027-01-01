# 署名与改动说明（ATTRIBUTION）

本文件用于满足上游许可证的署名要求，并让任何人都能查清「这个仓库相对原项目到底改了什么」。

## 一、上游项目

| 项目 | 信息 |
|---|---|
| 名称 | Excalidraw |
| 仓库 | <https://github.com/excalidraw/excalidraw> |
| 主页 | <https://excalidraw.com> |
| 作者 | Excalidraw 团队及全部贡献者，© 2020 Excalidraw |
| 许可证 | MIT License |
| 本项目基于的提交 | `02fbf77ded170d9405ca7c4b94f30c4652d8278a`（2026-12-09，`fix(editor): fix arrow label hitboxes over overlapping elements and related selection issues (#12957)`） |

MIT 许可证允许修改、再分发与商业使用，条件是**在软件的所有副本中保留原始版权声明与许可声明**。本仓库的 [LICENSE](LICENSE) 文件与上游逐字一致，未作任何删改；本文件的目的是在这条最低要求之外，把来源关系写清楚。

本仓库的 git 历史被重新初始化（单个初始提交），因此不包含上游的提交历史。这不是为了抹掉痕迹——上游历史始终可在 [原仓库](https://github.com/excalidraw/excalidraw) 完整查到，且上表中锚定的提交号可以精确还原基线：

```bash
git remote add upstream https://github.com/excalidraw/excalidraw.git
git fetch upstream 02fbf77ded170d9405ca7c4b94f30c4652d8278a
git diff 02fbf77ded170d9405ca7c4b94f30c4652d8278a HEAD
```

### 功能参考项目

| 项目 | 信息 |
|---|---|
| 名称 | infinite-canvas（无限画布） |
| 仓库 | <https://github.com/basketikun/infinite-canvas> |
| 主页 | <https://canvas.best> |
| 作者 | basketikun，© 2026 basketikun |
| 许可证 | MIT License |
| 参考时的仓库状态 | 默认分支 `main`，`pushed_at` 2026-12-25T06:20:43Z（`pushed_at` 取自 GitHub API） |

本项目的第四种模式「AI 画板」在**核心能力与交互设计**上参考了 `basketikun/infinite-canvas`：无限画布、生图节点、参考图编辑、节点连线、小地图、撤销重做、导入导出、提示词库与画布助手。该项目以 MIT 许可发布；本项目**没有复制、粘贴或打包它的任何源代码与资源文件**，而是在本项目自己的数据结构（`page.aicanvas`）与界面组件里用原生方式重新实现（未使用 iframe 嵌入），并融入本项目的四模式文档、云端保存、30 秒自动保存、30 个历史快照与备份链路。按 MIT 许可要求，在此保留该项目的版权与许可声明原文：

```text
MIT License

Copyright (c) 2026 basketikun

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 二、修改声明

本分支的修改部分：© 2026 docomola，同样以 MIT 授权发布。

改动共涉及 **40 余个文件 + 3 个新增目录**（`packages/excalidraw/fonts/HarmonyOS/` 字体目录、`excalidraw-app/whiteboard/` 白板模块、`excalidraw-app/whiteboard/ai/` AI 前端模块），清单如下（路径相对仓库根）。

### 主题与配色

| 文件 | 改动 |
|---|---|
| `packages/common/src/colors.ts` | 新增开关 `DARK_MODE_INVERT_CANVAS_COLORS = false`，`applyDarkModeFilter` 变为直通（深色模式不再反转画布颜色）；`ColorTuple` 放宽为可变长、色板槽位 5→6、描边色板首位加 `transparent`；画布背景色板改为 白/深灰/脑图深色(#15151a)/黑/羊皮纸/咖啡 |
| `packages/excalidraw/css/theme.scss` | 亮色主色 `#1971c2`（蓝）、暗色主色 `#51cf66`（绿）；`--theme-filter` 置 `none`；选中态变量（`--color-surface-primary-container` / `--color-on-primary-container` / `--color-brand-hover` / `--color-brand-active` / `--color-surface-high` / `--color-slider-track`）由紫色改为「白色反色」（深色主题白底深色字，浅色主题深底白字） |
| `packages/excalidraw/components/EyeDropper.tsx` | 吸管取色同步走上述开关，避免深色模式下取到反色值 |
| `packages/element/src/renderElement.ts` | `shouldInvertImage` 同步走开关（SVG 图片不再反色） |
| `packages/excalidraw/renderer/staticSvgScene.ts` | SVG 导出的 filter 同步走开关 |
| `packages/excalidraw/renderer/helpers.ts` | 深色模式默认画布底色改为 `#15151a`（与思维脑图 / 笔记本模式的深色背景统一）；`DEFAULT_SELECTION_COLOR` 改为蓝 |
| `packages/excalidraw/renderer/staticScene.ts` | 深色网格线改用浅色常量并设 `globalAlpha = 0.16`，亮色保持 1；`strokeGrid` 支持 `gridType`（`lines` 线条 / `dots` 网点）：网点模式在网格交点批量画圆点（深色 `#adb5bd` 22.5% 透明度、浅色 `#868e96` 27.5% 透明度，较初版 45%/55% 降低一半），网格吸附逻辑不变 |
| `packages/excalidraw/components/Minimap/minimap-controller.chunk.ts` | 小地图视口框颜色跟随新的选区颜色 |

### 界面与交互

| 文件 | 改动 |
|---|---|
| `packages/excalidraw/components/App.tsx` | 每工具独立样式：`toolStyleCache` / `defaultToolStyle` / `captureToolStyle` / `restoreToolStyle`；`setActiveTool` 切换时保存与恢复；新建图形注入锁定比例；`syncToolStyleCache` 让同一工具新建图形继承上一个图形的样式；**描边默认色跟随主题**：构造 / `resetScene` / 恢复场景时按主题取默认描边（深色白、浅色黑），`syncThemeStrokeDefault` 在主题切换时把仍为自动黑白描边的工具（含各工具样式缓存）同步为新主题默认色，自选色不覆盖 |
| `packages/excalidraw/components/App.selectionTool.ts` | 锁定比例后拖角点缩放走 `shouldMaintainAspectRatio` |
| `packages/excalidraw/components/Actions.tsx` | 矩形面板挂载圆角弧度与尺寸比例控件；描边 / 背景两个颜色字段合并为常驻颜色面板（`changeColorPanel`）；描边宽度 / 边框样式 / 线条风格 / 边角四组字段移入一行下拉选择器（`ShapeStyleRow`），保持单个属性面板；颜色区 `fieldset` 去掉「颜色」legend、头部改为描边/背景页签 + 独立「取色盘」按钮（`wb-color-wheel-btn`），取色盘默认收起并通过 portal 弹出独立 `ColorWheelPanel`（吸附顶栏下方、紧贴右侧停靠面板左侧） |
| `packages/excalidraw/components/ShapeStyleRow.tsx` | **新增**：属性面板的样式快捷下拉行（`.wb-style-row`）——描边宽度 / 边框样式 / 线条风格 / 边角四组选项用 Radix Popover 做成同一行的四个下拉按钮（图标显示当前值 + 下拉箭头，带 `title` / `aria-haspopup` / `aria-expanded`），菜单含标题、选项图标与文字、当前项高亮与对勾，同一时间只开一个菜单；多选值不同时显示「混合」并淡化图标，选择后经 `changeStrokeWidth` / `changeStrokeStyle` / `changeSloppiness` / `changeRoundness` 生效；按下拉不抢走文字编辑焦点，`Esc` 只关菜单不取消选中；每个下拉按钮下方带 `.wb-style-dd__label` 中文名称标签 |
| `packages/excalidraw/actions/actionProperties.tsx` | 新增 `AspectRatioField` 组件与 `actionChangeRoundnessValue` / `actionChangeAspectRatio`；选中图形时按比例实时调用 `resizeMultipleElements`；新增 `ColorTabField` + `actionChangeColorPanel`（顶部 tab 切换描边 / 背景，**默认打开「描边」页签**，描边在前；选中页签为白色反色 UI（`wb-color-tab`），去掉「颜色」标题，内嵌取色器顶部为「当前取色色块 `wb-color-current-swatch` + 十六进制输入」） |
| `packages/excalidraw/actions/types.ts` | `ActionName` 联合类型补充新增动作名 |
| `packages/excalidraw/appState.ts`、`packages/excalidraw/types.ts` | 新增 `currentItemRoundnessValue`、`currentItemAspectRatioW/H`、`currentItemLockAspectRatio` 等状态；导出 `getThemeDefaultStrokeColor`（深色 `#ffffff` / 浅色 `#1e1e1e`）与 `isAutoThemeStrokeColor` 供主题联动默认描边使用；**所有工具默认属性统一**：`currentItemStrokeWidthKey` 默认 `medium`（描边中）、`currentItemStrokeStyle` 默认 `solid`（实线）、`currentItemRoughness` 默认 `ROUGHNESS.architect`（朴素，0）、`currentItemRoundness` 默认 `"sharp"`（尖锐，不再区分测试 / 运行环境）；默认 `gridSize` 改为 `DEFAULT_GRID_SIZE / 2`（20 → 10，网格与网点间隔缩小一半），存储配置与 `StaticCanvasAppState` 增加 `gridType` |
| `packages/excalidraw/components/ColorPicker/*` | 颜色面板支持内嵌常驻（`ColorPickerInline`）、去掉色块快捷键字母、明暗档位只保留 ⇧、无颜色色块棋盘 + 斜线；内嵌模式通过 `Picker` 的 `leading` / `hideColorsHeading` 在色板上方渲染「当前取色色块 + 十六进制输入」（去掉「十六进制值」「颜色」标题，`showTitle={false}`）；`ColorWheel.tsx` / `ColorWheel.scss`：色相环 + 明度 / 饱和度三角形（Canvas 绘制，色环与三角形可点击/拖动，外部色板 / 十六进制 / 吸管双向同步），新增 `showHeader` 开关；新增 `ColorWheelPanel.tsx` 独立取色盘面板（色环 + 自带色块十六进制行 + 关闭按钮，附吸顶栏样式）；`ColorInput.tsx` 新增 `disableAutoFocus`（避免内嵌输入与取色盘输入同时挂载时通过 `activeColorPickerSectionAtom` 互相抢焦点导致输入回退） |
| `packages/excalidraw/components/Toolbar.tsx` | 工具栏网格按钮改为**三态循环**（网格显示 `lines` → 网点显示 `dots` → 关闭 `off` → `lines`），`checked` 在两种开启态均高亮，图标在 `gridIcon` / `gridDotsIcon` 间切换，`title` 显示当前态与下一态，带 `data-grid-mode` 属性，选择时写入 `localStorage` `infinite-whiteboard:grid-type`；新增 `extraItems` 扩展位（用于在工具栏末尾挂载素材库入口）；新增 `twoColumn` 模式：拆成「靠边列（锁定 / 套索 / 画框 / 插入图像 / 油漆桶 / 手绘转形状 / 便签 / 网格 / 素材库 / 更多）」与「内侧列（抓手 / 选择 / 矩形 / 菱形 / 椭圆 / 箭头 / 直线 / 画笔 / 文字 / 橡皮擦）」两竖列，不插入占位分隔线、两列图标逐行左右对齐，「更多」按钮排在工具栏最后一行；`promotedTools` 让「更多」下拉不再重复已经被提到工具栏上的工具（套索 / 画框 / 插入图像 / 油漆桶 / 手绘转形状） |
| `packages/excalidraw/components/IconButton.tsx`、`icons.tsx`、`App.tsx`、`components/canvases/StaticCanvas.tsx`、`packages/element/src/types.ts` | `IconButton` 支持 `data-grid-mode` 透传；`icons.tsx` 新增 `gridDotsIcon`（3×3 圆点图标）；`ElementsState` 新增可选 `gridType`（`"lines" \| "dots"`）、`StaticCanvasRenderConfig` 新增可选 `gridType`，`App.tsx` 将 `gridType` 传入 `StaticCanvas` 的 `renderConfig`（其 `areEqual` 已浅比较 `renderConfig`），`StaticCanvas` 相关属性集合同步包含 `gridType` |
| `packages/excalidraw/components/LayerUI.tsx` | 桌面端布局调整：属性面板移入右侧停靠区（`.wb-right-dock`），工具栏移出顶部中央改为**左侧竖向排列**（`.wb-left-toolbar`）并开启 `twoColumn` 两竖列拆分，素材库触发按钮从右上角移入工具栏靠边列（不再用占位分隔线，保证两列逐行对齐）；移除右下角 `editorItem("help")` 的 `HelpButton`（原「?」按钮对应的 `actionShortcuts` 弹窗已由顶部菜单「帮助 → 键盘快捷键」承载） |
| `packages/excalidraw/components/Tools.tsx` | 工具按钮带中文名称的 hover 提示；导出 `FrameToolButton` / `ImageToolButton` / `BucketFillToolButton` / `AutoShapeToolButton`（手绘转形状）供两列工具栏把工具直接提到靠边列 |
| `packages/excalidraw/data/restore.ts` | 一次性迁移标记（首次运行默认：网格开 / 工具栏提示关 / 中点吸附关），之后尊重用户设置；`gridSize` 兜底改为 `defaultAppState.gridSize`（减半后的 10px）；恢复 `localStorage` `infinite-whiteboard:grid-type` 使线条/网点样式跨刷新保持（白板草稿启动 `localAppState` 为 `null`） |
| `excalidraw-app/components/AppWelcomeScreen.tsx` | 整个重写为空渲染，移除首次进入的欢迎块与角落提示 |
| `excalidraw-app/components/AppMainMenu.tsx` | 已不再挂载（原汉堡菜单内容整合进顶部菜单栏，由 `WhiteboardMenuBridge` 提供原生能力）；保留文件未删除 |
| `excalidraw-app/App.tsx` | 移除 `ExcalidrawPlusPromoBanner` 与右上角「分享」按钮（并入顶部菜单）；挂载白板顶栏、`WhiteboardMenuBridge` 主菜单桥，启动时从本地草稿 / 云端恢复文档，`onChange` 同步当前页面；挂载思维脑图全屏层 `MindMapLayer`（仅在脑图模式下渲染）、笔记本全屏层 `NotebookLayer`（仅在笔记本模式下渲染）与 AI 画板全屏层 `AiCanvasLayer`（仅在 AI 画板模式下渲染） |
| `excalidraw-app/whiteboard/` | **新增**：单一工作区四模式共存文档模型（内部保留 `doc.pages` 数组与 `activePageId` 兼容旧文件与外部 AI 接口）、单行顶部菜单栏（品牌 + **文件 / 编辑 / 视图 / 设置 / 帮助** 5 个菜单（原「AI」菜单已并入「设置」右侧 AI 栏，顶栏移除「云端文件」直达按钮，云端文件走「文件 → 打开云端文件…」）+ 右侧依次为放大镜搜索 `wb-quick-search`、常驻「AI 生成」按钮（`wb-ai-gen-btn`，位于搜索与模式切换器之间，按当前模式适配） + 文件名就地编辑 + 「白板 / 脑图 / 笔记 / AI 画板」切换器与保存状态，**已彻底移除多页面标签栏、「页面」菜单、标签内联重命名与点击标签自动切模式逻辑**，AI 助手面板也移除「新建独立页面」与「新建页面」入口）、设置菜单外观与首选项直接内联（无子菜单），右侧新增 AI 栏（「AI 设置…（模型与 API Key）」「MCP / CLI 接入…」「文档与 Skills」三个入口，`data-testid="wb-settings-ai"`）、右侧停靠区桥接（`MenuBridge.tsx` `native.ts`：接入编辑器原生 action、主题、语言、画布背景与首选项；**编辑菜单**接入撤销 / 重做（订阅 `history.onHistoryChangedEmitter` 实时更新可用态）、剪切 / 复制 / 粘贴（先聚焦画布容器再把指针位置移到画布中心，绕开粘贴守卫）/ 复制一份 / 全选 / 清除所选 / 清除画布）、打开 / 另存为 / 重命名 / 确认对话框、云端读写与本地草稿（`types.ts` `cloud.ts` `store.ts` `WhiteboardChrome.tsx` `whiteboard.scss`）；顶栏选中态（含当前模式切换按钮）使用白色反色；顶栏品牌标记为无边框「万象工坊」Logo（深色主题白色 / 浅色主题黑色）；**30 秒自动保存**（`store.ts`：`AUTOSAVE_INTERVAL_MS` / `autoSaveTick`，有未保存改动时静默保存到云端）；**云端备份**（新增 `backup.ts`：WebDAV Basic Auth + PROPFIND / PUT、OneDrive OAuth2 + PKCE 写 AppFolder、Google Drive OAuth2 + PKCE 最小权限 `drive.file`、refresh_token 续期；`WhiteboardChrome.tsx` / `whiteboard.scss`：文件菜单「备份与同步…」、顶栏备份状态按钮、备份对话框与状态提示）；**四模式切换与脑图 / 笔记本 / AI 画板持久化**（`store.ts`：`mode` 状态与 `localStorage` 记忆 `infinite-whiteboard:mode`、`setMode` / `setPageMindmap` / `setPageNotebook` / `setPageAiCanvas`，页面数据的 `mindmap`、`notebook` 与 `aicanvas` 随 `normalizeDoc` / 本地草稿 / 另存为 / 备份一起走，`computeDocSignature` 把 `aicanvas` 计入整文件指纹，保存快照前经 `ai-canvas-assets.ts` 的 `stripDocSnapshotAssets` 把生图 dataURL 移入 IndexedDB 资源库、恢复快照后 `hydrateAiCanvas` 还原；`cloud.ts`：`serializeDoc` 输出 `page.mindmap`、`page.notebook` 与 `page.aicanvas`；`types.ts`：`WhiteboardMode = "whiteboard" | "mindmap" | "notebook" | "ai-canvas"` 与 `WhiteboardPage.mindmap` / `notebook` / `aicanvas`；`WhiteboardChrome.tsx`：顶栏四按钮模式切换 `wb-mode-switch`（`wb-mode-whiteboard` / `wb-mode-mindmap` / `wb-mode-notebook` / `wb-mode-aicanvas`，白板 / 脑图 / 笔记 / AI 画板），**品牌名随模式同步**为「万象工坊 / 万象脑图 / 万象笔记 / 万象 AI 画板」（同步 `document.title`），使用说明新增「思维脑图模式」「笔记本模式」「AI 画板模式」「笔记 AI 写作（文生笔记）」「四种模式（同一文件共存）」章节）；**顶栏第一排插槽**（`TopbarSlot.tsx`：`setTopbarExtraSlot` 挂载 `.wb-topbar__extra`，`TopbarExtra` 用 Portal 把脑图结构按钮与笔记本视图按钮渲染进顶栏菜单行）；**版本历史**（`history.ts` + `store.ts` + `WhiteboardChrome.tsx`：每次成功保存记录快照、去重、最多 30 个，文件菜单「历史快照…」中可查看白板图元数 / 脑图节点数 / 笔记篇数字数、展开预览该快照的白板文字·脑图大纲·笔记内容并与当前版本对比增减、一键恢复）；**统一搜索 / 命令面板**（`CommandPalette.tsx`：`Ctrl+K` 打开，聚合命令、白板文字、脑图节点、笔记正文按行定位与云端文件，支持键盘上下选择与回车执行）；**自动保存免触发**（`store.ts`：`computeDocSignature` 整文件指纹 + `lastSavedSignature`，30 秒周期内文件无改动时不发保存请求、不新增快照）；**跨模式定位事件**（`focus.ts`：`requestMindmapFocus` / `requestNotebookFocus` / `requestMindmapExport` / `requestNotebookAction`，切换模式后把视图或操作交给目标层执行） |
| `excalidraw-app/whiteboard/TopbarSlot.tsx` | **新增**：顶栏（第一排菜单栏）扩展插槽 —— 模块级插槽元素 + 订阅集合（`setTopbarExtraSlot` / `getTopbarExtraSlot` / `subscribeTopbarExtraSlot` / `useTopbarExtraSlot`），`TopbarExtra` 通过 `createPortal` 把子节点渲染进顶栏 `.wb-topbar__extra`，使脑图结构按钮（三个纯图标按钮，无文字标签，`aria-label` 为思维导图 / 逻辑图 / 组织图）与笔记本视图按钮（编辑 / 预览）和 文件 / 编辑 / 视图 / AI / 设置 / 帮助 菜单处于同一行 |
| `excalidraw-app/whiteboard/history.ts` | **新增**：文档保存快照（历史版本）——独立 IndexedDB 库 `infinite-whiteboard-history-db` / store `wb-history`（按 `history:<fileId>` 存 `DocSnapshot[]`），`MAX_SNAPSHOTS = 30`；`listSnapshots` / `getSnapshot` / `pushSnapshot`（与最新快照内容指纹相同则跳过，新的插到最前、超过 30 个截断最旧）/ `clearSnapshots`；`SnapshotMeta` 额外统计脑图节点数 `mindmapNodes`、笔记篇数 `notes` 与笔记总字数 `noteChars`；快照含保存时间、文件名、序列化大小、内容指纹与 `serializeDoc` 结果，存本机不占云端文件大小；`WhiteboardChrome.tsx` 的 `HistoryDialog` 支持逐条展开预览（白板文字 / 脑图大纲 / 笔记内容）与当前版本差异对比 |
| `excalidraw-app/whiteboard/CommandPalette.tsx` | **新增**：统一搜索 / 命令面板（`Ctrl+K`、视图菜单「命令面板」、顶栏放大镜 `wb-quick-search` 均可打开）——聚合 40 余条命令（切四模式、AI 画板新建生图节点 / 提示词库 / 画布助手 / 适应画布 / 导入导出 JSON、笔记 AI 写作、打开云端、保存、版本历史、新建、导出图片、AI 面板与生成、主题、使用说明 / 快捷键、笔记查找 / 大纲 / 字号 / 导出 Markdown·PDF、脑图导出 Markdown·XMind·PNG 等）与四类内容来源（白板文本图元、脑图节点、笔记标题与正文按行定位、云端文件），按组展示、关键词高亮、`↑` `↓` 选择、回车执行、`Esc` 关闭；非当前模式命令经 `inMode()` 先切模式再执行 |
| `excalidraw-app/whiteboard/focus.ts` | **新增**：跨模式定位与动作事件协议（模块级 pending 暂存 + `CustomEvent` 双通道，组件挂载时先 `consume` 一次再监听）——`requestMindmapFocus` / `consumeMindmapFocus`（`wb:focus-mindmap-node`）、`requestNotebookFocus` / `consumeNotebookFocus`（`wb:focus-notebook-location`，支持 noteId / 行号 / 关键词）、`requestMindmapExport`（`wb:mindmap-export`，`md` / `xmind` / `png`）、`requestNotebookAction`（`wb:notebook-action`：`find` / `toggle-outline` / `font-up` / `font-down` / `font-reset` / `export-md` / `export-pdf`） |
| `excalidraw-app/whiteboard/mindmap-export.ts` | **新增**：脑图导出纯函数——`mindmapToMarkdown`（`#` 根、`##` 一级、`-` 更深层级）、`buildXMindBlob`（自实现 CRC32 + ZIP store 打包 `content.json` / `metadata.json` / `manifest.json`，三种结构映射到 XMind structureClass）、`renderMindmapPng`（Canvas 2D 离屏绘制：按 `document.fonts.load` 等待鸿蒙黑体 400 / 700 对应字重分片，绘制贝塞尔连线、按层级降序绘制根 / 一级 / 子主题节点与文字，最长边上限 8000px） |
| `excalidraw-app/whiteboard/notebook-tools.ts` | **新增**：笔记增强纯函数——`extractOutline`（跳过围栏代码块提取 `H1`–`H3` 的层级 / 文本 / 行号，剥离行内 Markdown 标记）、`tokenizeCode`（轻量词法着色：关键字 / 字符串 / 注释 / 数字，支持 JS / TS / Python 与通用语言）、`buildPrintableHtml`（生成独立打印用 HTML，含 `@page`、鸿蒙黑体字体栈与 `@media print` 样式，供「导出 PDF」经隐藏 iframe 调用系统打印） |
| `excalidraw-app/whiteboard/emoji.ts` | **新增**：笔记本 Emoji 选择器分组数据（纯数据）—— 常用 / 表情 / 手势与人物 / 自然与动物 / 美食 / 运动与活动 / 出行与交通 / 物品与办公 / 符号与标记 9 组，用于插入正文以及设置笔记 / 分组图标 |
| `excalidraw-app/whiteboard/mindmap.ts` | **新增**：思维脑图纯函数模块 —— 数据模型 `MindMapData`（根节点 / 节点表 / `structure`：思维导图 · 逻辑图 · 组织图）、树操作（加子主题 / 加同级 / 改文字 / 删除 / 收展折叠 / 拖拽改层级 / 复制剪切粘贴子树 / 复制一份 / 分支配色 / `normalizeMindMap` 修复孤儿·环·重复）、文字测量与折行、三种结构的自动布局与贝塞尔连线计算（`layoutMindMap`） |
| `excalidraw-app/whiteboard/MindMapMode.tsx` | **新增**：思维脑图全屏编辑层（`MindMapLayer` 按当前页面渲染）—— 键盘建节点 / 编辑 / 删除 / 方向键导航 / 撤销重做（80 步）/ 复制粘贴复制一份、拖拽节点改层级并高亮目标与提示、折叠徽标显示隐藏数量、三种结构切换、8 色分支配色 + 自动、缩放与平移（滚轮 / 拖空白 / Ctrl+滚轮以光标为锚 / 适应画布）、节点文字自动折行、选中自动滚入视口、浅色 / 深色主题自适应、底部工具条 / 右上色板 / 左下缩放条；结构切换按钮（三个纯图标按钮，无文字标签，`aria-label` / 悬停提示为思维导图 / 逻辑图 / 组织图）经 `TopbarExtra` 渲染到顶栏第一排菜单栏，不再使用画布左上角悬浮面板；**节点搜索定位**（左上角搜索框 `wbm-find`，实时列出含折叠子树的匹配节点并标注「折叠中」，回车或点击自动展开沿途祖先、选中并居中）；**导出**（底部工具条导出菜单：Markdown / XMind / PNG，响应 `wb:mindmap-export` 事件与 `wb:focus-mindmap-node` 定位事件） |
| `excalidraw-app/whiteboard/mindmap.scss` | **新增**：脑图样式（浅色 / 深色两套 CSS 变量、点状网格视口、根 / 一级 / 子主题节点、贝塞尔连线、折叠徽标、面板 / 按钮 / 色板 / 拖拽幽灵、左上搜索框 `.wbm-find`（输入框 / 结果列表 / 折叠中标签）、底部导出菜单 `.wbm-exportmenu`、响应式） |
| `excalidraw-app/whiteboard/notebook.ts` | **新增**：笔记本纯函数模块 —— 数据模型 v2 `NotebookData`（`version: 2`：分组 `folders`（可折叠、Emoji 图标）+ 多篇笔记 `notes`（所属 `folderId`、Emoji 图标、标题、Markdown）+ `activeNoteId`，兼容旧版单笔记数据迁移，`normalizeNotebook` 容错修复）、分组 / 笔记工厂与克隆、Markdown 块级解析（标题 / 段落 / 列表含嵌套与待办 / 引用 / 代码块 / 分割线）与行内解析（加粗 / 斜体 / 删除线 / 行内代码 / 链接 / 转义）、待办统计、勾选回写与待办提取（`countTodos` / `setTodoChecked` / `extractTodos` + `TodoItem`）、字数（中文按字 + 英文按词）与行数统计、四套笔记模板（待做清单 / 会议纪要 / 周计划 / 读书笔记） |
| `excalidraw-app/whiteboard/NotebookMode.tsx` | **新增**：笔记本全屏编辑层（`NotebookLayer` 按当前页面渲染）—— **左侧「文档」列表**（分组可折叠 → 多篇笔记；新建笔记 / 新建分组 / 重命名 / 复制 / 删除确认 / 换 Emoji 图标，删除分组时笔记保留并移到顶层）+ **右侧当前笔记**（整块纸面与顶部通栏格式工具栏融为一体，无独立卡片框；Emoji 图标 + 标题 + Markdown 正文）；顶栏第一排菜单栏上切换**编辑 / 预览**两视图（经 `TopbarExtra`，无分栏，视图偏好记忆）；格式工具栏（H1~H3 切换、加粗 / 斜体 / 删除线 / 行内代码、Emoji 选择器、无序 / 有序 / 待办 / 引用前缀切换、代码块、分割线）、模板下拉与空态模板卡片、**编辑视图底部「待做清单」交互区**（真复选框，勾选即删除线变灰并回写 `- [ ]` ↔ `- [x]`，无底部提示条）、预览内点复选框勾选待办并回写正文、字数 / 行数 / 待办进度、列表回车自动续写与 `Tab` 缩进、`Ctrl+B` / `Ctrl+I` 快捷键、防抖提交与切页 / 切模式 / 卸载前冲刷；**阅读写作增强**：大纲目录（右下角 `.nbm-outline`，`extractOutline` 提取 H1–H3，预览按滚动位置、编辑按光标所在行高亮当前标题，点击平滑跳转）、查找替换（`Ctrl+F` 查找栏：上一个 / 下一个 / 单处替换 / 全部替换并计数）、字号调节（`A−` / `A+` / 点击重置，13–18px，写 `localStorage`）、导出 Markdown 与 PDF（隐藏 iframe 打印页）、图片拖拽或粘贴插入（Data URL）、代码块词法高亮（`tokenizeCode`）、保存状态提示组件 `NoteSaveStatus`（保存中… / 已保存 HH:MM / 有未保存更改 / 本地草稿 / 保存失败）；响应 `wb:notebook-action` 与 `wb:focus-notebook-location` 事件；**AI 写作面板接入**：工具栏新增「AI 写作」开关按钮（`nbm-ai-toggle`，`aria-pressed` / 高亮同步，点开时自动聚焦面板输入框），右侧并排渲染 `NotebookAiPanel`（`data-ai-open`），响应 `wb:notebook-action` 的 `ai-open`（顶栏「AI 生成」面板 / 命令面板一键切到笔记并打开） |
| `excalidraw-app/whiteboard/notebook.scss` | **新增**：笔记本样式（浅色 / 深色两套 CSS 变量，深色背景 `#15151a`、点状网格背景、左侧文档树与分组 / 笔记行缩进、右侧整块纸面与顶部通栏格式工具栏（同一底色、无卡片边框 / 圆角 / 阴影）、标题 / 统计、编辑视图底部待做清单区（勾选 + 删除线）、Markdown 预览排版（标题 / 段落 / 列表 / 待办复选框 / 引用 / 代码块 / 分割线 / 链接）、Emoji 选择器浮层、空态与模板卡片、响应式；新增查找栏 `.nbm-findbar`、大纲 `.nbm-outline`（右侧浮层，展开时正文让出右内边距，窄屏自动隐藏）、字号按钮与保存状态 `.nbm-save`、代码高亮 `.nbm-tok--kw/--str/--com/--num`（深浅两套配色）、定位闪烁 `.is-focus-flash`；AI 写作面板打开（`.nbm-root[data-ai-open="true"]`）时大纲 `.nbm-outline` 右移 398px，`.nbm-editor` 改 `box-sizing: border-box` 并留出右内边距、`.nbm-preview` 让出右内边距（避免 textarea `width: 100%` 叠加 padding 溢出纸张被面板遮挡） |
| `excalidraw-app/index.scss` | 隐藏 Excalidraw 默认左侧汉堡主菜单；左侧两竖列工具栏；右侧停靠区改为吸附顶栏的一整列面板（`.wb-right-dock-region` 贴顶栏下沿与右边缘、全画布高度），`.wb-right-dock__panels` `overflow-y: auto` + `scrollbar-width: none`（含 `::-webkit-scrollbar` 隐藏）实现可滚动但无滚动条，未选中内容时 `:empty` 隐藏不占画布；`.App-menu__left` 退为无圆角透明内层容器；新增 `.wb-color-head` / `.wb-color-tab`（白色反色选中态）/ `.wb-color-wheel-btn` / `.wb-color-hex-row` / `.wb-color-current-swatch` / `.wb-color-wheel-panel*`（独立取色盘面板，吸顶栏并紧贴右侧停靠列左侧）；新增样式行 `.wb-style-row` / `.wb-style-dd*` / `.wb-style-menu*`（一行四个下拉按钮与弹出菜单，配色跟随深浅主题变量）；`.wb-style-dd` 改为纵向排列并新增 `.wb-style-dd__label` 文字标签；`.wb-color-wheel-panel` 改为 `bottom: auto; height: auto` 按内容自适应高度（底部圆角 + 底边框 + 阴影，不再铺满到底部） |
| `excalidraw-app/vite.config.mts` | 开发 / 预览服务器挂载 `/api/files/`，模拟生产环境的云端文件接口；PWA manifest 改为「万象工坊」（`lang: zh-CN`、中文名称与描述、主题色 `#16161a`），图标清单换成新 Logo 图标（any + maskable）；Workbox `maximumFileSizeToCacheInBytes` 由上游 2.3 MB 提高到 3.2 MB（鸿蒙黑体三字重后主包约 2.7 MB，避免 PWA 预缓存构建报错） |
| `excalidraw-app/index.html` | `<title>` 改为「万象工坊」；首屏内联脚本默认切到暗色（与 `useHandleAppTheme.ts` 的默认暗色 / 一次性迁移标记一致）；favicon 链接带 `data-wb-favicon`，随主题切换白色 / 黑色标记并同步 `theme-color` |
| `excalidraw-app/useHandleAppTheme.ts` | 首次进入（或升级后首次进入）默认暗色模式（`wb-theme-default-dark` 一次性迁移标记），之后沿用用户选择的主题；主题变化时同步 favicon（暗色白色标记 / 浅色黑色标记）与 `theme-color` |
| `public/`（图标资源） | **替换 / 新增**：以「万象工坊」编织 Logo 替换上游 Excalidraw 图标 —— 透明底标记 `logo-mark-white.png` / `logo-mark-black.png`（1024×1024），favicon 深浅两套 `favicon-16x16(.dark).png` / `favicon-32x32(.dark).png`、`favicon.ico`、`favicon.svg`，`apple-touch-icon.png`、`android-chrome-192/512.png` 及浅色反色 `android-chrome-*-light.png`、`maskable_icon_x192/512.png` |
| `docker/default.conf.template`、`docker/Dockerfile.arm32`、`docker/wb-data-init.sh`、`.github/workflows/docker-arm32.yml` | 镜像内置 `/api/files/` nginx WebDAV 读写 + `autoindex_format json` 列表（云端保存），启动时初始化数据目录 |

### 字体

| 文件 / 目录 | 改动 |
|---|---|
| `packages/excalidraw/fonts/HarmonyOS/` | **新增**：鸿蒙黑体（HarmonyOS Sans SC，Regular 400 / Medium 500 / Bold 700 三个字重）共 246 个 `unicode-range` woff2 分片 + `index.ts` 字体面声明（`HarmonyOSFontFaces`：Medium 标 `weight: "500"`、Bold 标 `weight: "700"`、Regular 默认 400），共 13.87 MB（含 `index.ts` 369 KB，合计 14.23 MB），各字重独立按 `unicode-range` 分片按需加载；早期添加的思源黑体目录 `packages/excalidraw/fonts/SourceHanSans/` 已整体移除 |
| `packages/common/src/constants.ts` | `DEFAULT_FONT_FAMILY` 由 Excalifont 改为 `FONT_FAMILY["鸿蒙黑体"]`（新文本默认鸿蒙黑体）；`FONT_FAMILY` 中 `"鸿蒙黑体": 11`（沿用原思源黑体的 id，旧文档自动切换显示为鸿蒙黑体）、`"小赖手写": 12` |
| `packages/common/src/font-metadata.ts` | 补充上述字体的 `unitsPerEm` / `ascender` / `descender` / `lineHeight`（鸿蒙黑体取自字体 head/hhea，lineHeight 1.35） |
| `packages/excalidraw/fonts/FontRegistry.ts` | `initBuiltIns()` 注册鸿蒙黑体（替换原思源黑体注册）与小赖手写 |
| `packages/excalidraw/fonts/Fonts.ts`、`excalidraw-app/index.tsx` | 新增 `Fonts.installBuiltInFontFaces()`，启动时把鸿蒙黑体字体面装进 `document.fonts`，顶栏 / 菜单 / 笔记 / 脑图等普通 CSS 也能直接使用 |
| `packages/excalidraw/css/styles.scss`、`packages/excalidraw/components/Tooltip.scss`、`excalidraw-app/whiteboard/{whiteboard,mindmap,notebook}.scss`、`mindmap.ts`、`MindMapMode.tsx` | `--ui-font`、顶栏、脑图、笔记字体全部前置 `"鸿蒙黑体"`；笔记编辑区与预览区隐藏原生滚动条（仍可滚轮滚动）；脑图在字体分片加载完成后清测量缓存并重新布局 |
| `scripts/woff2/woff2-vite-plugins.js` | 生产构建的 `EXCALIDRAW_ASSET_PATH` 与字体 `<link rel=preload>` 不再指向官方 OSS CDN，统一改为同源 `/fonts/` 自托管（避免自托管字体回退请求产生 403 控制台报错），Assistant 界面字体也改为本地打包 |
| `packages/excalidraw/components/FontPicker/useFontCatalog.tsx` | 为「小赖手写」配置手绘图标 |
| `scripts/fetch-harmonyos-sans.mjs` | **新增**：鸿蒙黑体分片拉取脚本 —— 从 `harmonyos-sans-sc-webfont-splitted@1.1.0` 拉取 Regular / Medium / Bold 三套 CSS 与 woff2 分片，按 unicode-range 重写为本地相对地址并生成 `packages/excalidraw/fonts/HarmonyOS/index.ts`（文件头保留 HarmonyOS Sans 字体许可说明） |

### AI 智能助手与开放接口（M1–M5 新增模块）

本次新增模块**未引入任何新的 npm 依赖**（`package.json` 与 `pnpm-lock.yaml` 保持上游原样），Mermaid 解析复用上游既有依赖 `@excalidraw/mermaid-to-excalidraw` 的懒加载接口，服务端基于 Node ≥ 22 内置 `fetch` / `http` / `child_process` 实现。

| 文件 / 目录 | 改动 |
|---|---|
| `excalidraw-app/whiteboard/ai/` | **新增目录**：AI 前端完整模块——`AiAssistantPanel.tsx`（AI 生成面板：标题「AI 生成」，从最右侧滑出并带滑入动画，**按当前模式自动适配**——白板「白板图形」（通道：自动 / Mermaid / 线稿插画 / 骨架 JSON；位置 / 预览应用撤销）、脑图「思维脑图」（结构 / 合并已有脑图）、笔记「笔记」（动作 / 标题 / 分组 + 打开笔记 AI 写作）、AI 画板「AI 画板生图」（尺寸比例 + 生成到 AI 画板），无页签、无预制提示词 chips，标题旁有模式胶囊 `wb-ai-panel__mode`，切换模式自动清空预览 / 报错；SVG 缩略预览、应用与撤销、最近操作历史、Esc 安全关闭弹窗）；`AiDialogs.tsx`（统一「AI 设置」中心：左侧导航三页——「模型与 API」（服务端配置提示 + 文本模型 / 可用模型列表 / 生图模型三张卡片，文本与生图分别测试连接，生图可复用文本模型的 Base URL 与 Key 或单独填写，支持从 `/models` 一键拉取并自动区分生图 / 文本模型，底部固定保存栏）、「接入（MCP / CLI）」（stdio / HTTP 配置、wb CLI 与 OpenAPI、访问令牌）与「文档与 Skills」（6 篇内置文档 + 3 套技能包）；外壳 `data-testid` 随当前页签切换为 `wb-ai-settings-dialog` / `wb-ai-integrations-dialog` / `wb-ai-docs-dialog`，文档页修复了列表返回无条件清空正文导致正文空白的竞态；打开对话框时记录初始配置快照，异步拉回服务端默认配置后只回填用户尚未改动的字段，避免覆盖刚输入的 Base URL / 模型）；`AiRoot.tsx` / `aiUiStore.ts`（挂载与 UI 状态，仅保留面板开合与设置中心弹窗状态，已移除面板页签 `tab` / `openAiPanel(tab)` 入参，`AiRoot` 按 `ui.modal` 渲染设置中心）；`registry.ts`（工具注册表、别名归一化 `customMultiply → wb_custom_multiply`、保留 `__`/`wb_` 前缀、`wb_` 自定义工具执行与 Schema 校验）；`tools.ts`（19 个内置工具的浏览器端实现、有效画布底色计算 `getEffectiveCanvasBackgroundForPage`、WCAG 对比度自适应落板、避让左工具栏与右面板的安全可视区放置 `computePlacement`/`getSafeViewportRegion`、页面名或 ID 解析、`__wb_convert`/`__wb_read_note` 内部工具）；`bridgeClient.ts`（SSE 实时命令客户端、8 秒心跳与非敏感模型默认值上报、1.5 秒节流快速心跳、断连清理、`WBAI.invoke` 本地/服务端双路径分流、`window.WBAI` 与 `window.WBAI.v1` SDK 挂载）；`llmClient.ts`（模型预设、非敏感默认值与 Key 存储隔离；文本与生图两套配置——`infinite-whiteboard:ai-config` / `ai-key` 与 `infinite-whiteboard:ai-image-config` / `ai-image-key`，`getLlmRequestConfig` / `getImageRequestConfig`、`fetchProviderModels`（`/api/ai/v1/llm/models`）、`testLlmConnection` / `testImageConnection`；统一 `bridgeFetch` 包装，桥接不可达时给出中文提示 `BRIDGE_UNREACHABLE_MSG`，服务端网络错误透传为带 host 与原因的中文消息）；`NotebookAiPanel.tsx`（笔记页右侧 AI 写作面板，详见下节「AI 画板模式与笔记 AI 写作」）；`ai.scss`（面板、菜单与弹窗样式，含深色/浅色主题；AI 面板贴右滑入动画、设置中心导航 / 页面 / 卡片布局、模型 chip 选中态改用主题反色变量 `--wb-accent-contrast` 修复深色主题白底白字） |
| `excalidraw-app/whiteboard/WhiteboardChrome.tsx` | 顶部单行菜单栏为 5 个菜单（文件 / 编辑 / 视图 / 设置 / 帮助）；在搜索按钮 `wb-quick-search` 与模式切换器之间新增常驻「AI 生成」按钮 `wb-ai-generate-open`（`data-mode` 随当前模式变化，点击开合右侧 AI 面板）；「设置」菜单右侧新增 AI 栏（`wb-settings-ai`：AI 设置… / MCP·CLI 接入… / 文档与 Skills），渲染 `AiRoot`；移除顶栏「云端文件」按钮（`wb-cloud-open-btn`，云端文件走「文件 → 打开云端文件…」）；使用说明弹窗补全四种模式（同一文件共存）、按模式自适应的 AI 生成与 AI 设置（设置菜单）、AI 画板模式与笔记 AI 写作（文生笔记）章节 |
| `excalidraw-app/whiteboard/store.ts` | 新增 AI 专用写入接口 `aiPatchPageMeta`、`aiWritePageElements`（支持 `captureUndo` 单步撤销、`viewport` 纯数字视口同步、`backgroundColor`、文件收集与立即快照同步）与 `aiCreatePage`（指定名称/背景色创建并激活页面）；新增 `getPagePrimaryMode` / `getPagePreferredMode`，`switchPage` 切页（或点击当前激活标签）时按页面实际内容自动 `setMode`（忽略默认「中心主题」空脑图与空白占位笔记，兼容同页多模式共存） |
| `excalidraw-app/vite.config.mts` | 新增 `whiteboard-ai-bridge` Vite 插件：在 `configureServer` 与 `configurePreviewServer` 同时挂载 `scripts/ai-bridge/index.mjs` 中间件（`WB_CLOUD_DIR` 指定存储目录，`docs/ai` 作为内置文档目录）；`whiteboard-cloud` 目录索引过滤 `.` 开头隐藏文件与非文件项，避免 `.wb-ai-bridge.json` 混入云端文档列表 |
| `packages/excalidraw/mermaidParser.ts` | **新增**：`parseMermaidToExcalidrawLazy(definition)` 内部封装，懒加载 `@excalidraw/mermaid-to-excalidraw` 并复用 `MERMAID_TO_EXCALIDRAW_CONFIG`，供 `excalidraw-app` 使用而不产生依赖提升问题 |
| `packages/excalidraw/index.tsx` | 导出新增的 `parseMermaidToExcalidrawLazy` |
| `scripts/ai-bridge/` | **新增服务端桥接核心**（纯 ESM `.mjs`，附 `.d.mts` 供前端 TS 类型引用）：`index.mjs`（REST `/api/ai/v1/*`、OpenAPI 3.0.3/3.1、MCP Streamable HTTP `/api/ai/mcp`、SSE 实时下发 `/events` 与 `/results` 回执、SSE `res.on('close')` + socket 状态断连清理、`clientId` 精准路由与 `getOpenDocIds` 防覆盖保护、`requestId` 10 分钟幂等缓存、令牌自动生成与落盘 `WB_CLOUD_DIR/.wb-ai-bridge.json`）；`generate-server.mjs`（模型生成流水线、Mermaid 报错回喂 3 次重试与 auto 降级骨架、**线稿插画通道 `illustration`**（`ILLUSTRATION_SYSTEM_PROMPT` + 仅保留折线/矩形/椭圆/文字、强制透明填充、去掉菱形与箭头，auto 下识别「线稿/手绘/插画/草图」或「画…」类物体描述自动走线稿）、线稿通道稳定性兜底（最多 3 次尝试：带重复惩罚并压低重试温度、空回复/网络异常也重试而鉴权错误不重试、`finish_reason=length` 截断时用 `recoverTruncatedSkeletonJson` 恢复已完整图元、重复图元去重与循环检测、重试只给修正指令不回灌上次坏输出）、子调用与落板全程透传 `clientId`、`parentText`、`llm` 覆盖参数）；`llm-server.mjs`（OpenAI 兼容 / Anthropic / Gemini / Ollama / 本机 CLI 五种后端适配，OpenAI 兼容请求在提供 `frequencyPenalty` / `presencePenalty` 时透传为 `frequency_penalty` / `presence_penalty`，Windows `.cmd` 经 `ComSpec /d /s /c` 带引号启动而 `.exe` 直接 spawn，提示词走 stdin 避免命令行转义问题；`/api/ai/v1/llm/chat`、`/llm/models`、`/llm/status` 路由供笔记 AI 写作、AI 画板助手与模型列表探测使用，Key 解析顺序为显式传入 > 环境变量 `WB_AI_API_KEY` > 服务端配置文件 `WB_CLOUD_DIR/.wb-ai-provider.json`）；`image-server.mjs`（OpenAI 兼容 Images API 服务端适配：`/api/ai/v1/images/generate` 文生图、`/images/edit` 参考图编辑（multipart：model / prompt / n / size / image…）、`/images/status` 与 `/llm/models` 模型列表及生图 / 文本能力分类；响应兼容 `b64_json` 与 `url` 两种格式，`url` 由服务端下载后统一转成 dataURL 返回；Key 与服务端默认 `baseUrl` / `model` 同样从 `WB_CLOUD_DIR/.wb-ai-provider.json` 读取，该文件仅存在于本机云目录、不随仓库发布）；`net-retry.mjs`（带多地址回退与重试的 HTTPS/HTTP 请求器：解析域名全部 A/AAAA 记录并逐个直连 IP（保留 SNI 与 Host）、记录最近成功的首选 IP 并在全部失败时重试一轮，规避模型服务多条 A 记录中个别节点 TLS 握手即被重置导致的 `ECONNRESET`）；`mcp.mjs`（MCP 协议处理）；`offline-doc.mjs`（离线文件模式读写、原子重命名）；`openapi.mjs`、`prompts.mjs`（含 `ILLUSTRATION_SYSTEM_PROMPT` 线稿插画提示词：元素上限 70、禁止重复图元、单行紧凑 JSON）、`skeleton-node.mjs`（离线 Mermaid 流程图与骨架元素构造，`line` 支持 `points` 多折点折线并按包围盒定宽高）、`tools-manifest.mjs`（19 个内置工具与 Schema 清单，`channel` 枚举含 `illustration`）、`transforms.mjs`（纯函数：JSON/Mermaid/大纲提取、`recoverTruncatedSkeletonJson` 截断骨架 JSON 容错恢复、骨架规范化（折线 `points` 保真、`sharp`/`roundness:null` 直角保留）、合并脑图 `mergeMindMaps`、有效画布底色 `resolveEffectiveCanvasBackground`、WCAG 对比度自适应 `adaptElementsForBackground` 等）、`json-schema.mjs`、`connection.mjs`（CLI/MCP 自动发现桥接端口并从 `health.tokenFile` 读取令牌） |
| `scripts/wb-cli.mjs`、`scripts/wb-mcp.mjs`、`scripts/wb-ai-server.mjs` | **新增可执行脚本**：`wb` 命令行工具（12 个顶层子命令 + `call` 万能入口、`--client` 标签页定向、`--json` 与 0/1/2 退出码约定）；MCP stdio 服务入口（桥接离线也能应答 initialize/tools/list，工具失败返回 `isError:true`）；独立 HTTP/MCP/静态预览一体服务器（`--port` / `--cloud-dir` 参数，自动定位最新 `build*` 目录） |
| `docs/ai/` | **新增 6 篇中文文档**：`README.md`（总览与快速上手）、`cli.md`（CLI 与独立服务）、`mcp.md`（MCP stdio 与 Streamable HTTP 接入各客户端配置）、`http-api.md`（REST、OpenAPI、SSE 桥接协议与多标签路由）、`schemas.md`（骨架 JSON、Mermaid、脑图大纲、笔记规范与 `WBAI` SDK）、`security.md`（令牌、API Key 不落盘、离线覆盖防护与权限建议）。全部用列表与代码块排版（适配应用内 `MarkdownView` 渲染器，不用 Markdown 表格） |
| `skills/` | **新增 3 套 Agent Skills**（标准 `SKILL.md` frontmatter + 正文工作流 + `references/` 细则）：`whiteboard-draw`（附 `element-schema.md`、`layout-style.md`、`mermaid-recipes.md`）、`whiteboard-mindmap`（附 `outline-rules.md`）、`whiteboard-notes`（附 `templates.md`） |
### AI 画板模式与笔记 AI 写作

AI 画板模式（第 4 模式，原生实现，数据存 `page.aicanvas`）与笔记 AI 写作（文生笔记）相关的新增与改动如下；相关源码文件头均注明核心能力参考 MIT 开源的 `basketikun/infinite-canvas`（见第一节「功能参考项目」）。

| 文件 / 目录 | 改动 |
|---|---|
| `excalidraw-app/whiteboard/ai-canvas.ts` | **新增**：AI 画板数据模型与纯函数 —— `AiCanvasData`（节点 / 连线 / 助手消息 / 视口）、`normalizeAiCanvas` 容错修复、内容签名 `aiCanvasSignature`（计入文档指纹用于自动保存免触发）、常量 `AC_NODE_WIDTH = 340`、`AC_MAX_NODES = 60`、`AC_MAX_NODE_IMAGES = 24`、`AC_MAX_NODE_REFS = 4`、`AC_MAX_COUNT = 4`、默认模型 `minimax-h3-image-highspeed`、默认尺寸 `1024x1024` 等 |
| `excalidraw-app/whiteboard/AiCanvasMode.tsx` | **新增**：AI 画板全屏层 `AiCanvasLayer` —— 无限画布（滚轮缩放、拖空白平移、点阵背景、适应画布、小地图、撤销 / 重做最多 50 步）；生图节点卡片（提示词、模型 / 尺寸 / 张数选择，文生图与参考图编辑，并发队列最多 2 个同时生成，取消 / 重试，状态与耗时）；节点拖动 / 缩放 / 复制 / 删除 / 置顶；节点连线（从上游输出口拖到下游输入口，上游「当前输出图」自动成为下游参考图）；图片操作（大图预览、下载、设为当前输出、复制、发送到白板（`convertToExcalidrawElements` 落入当前白板页）、插入到笔记）；提示词库弹窗（9 类内置 + 我的收藏 + 自定义）；画布助手对话（结合选中 / 上游节点，支持 function calling 直接创建生图节点并生成）；导入 / 导出作品 JSON；响应 `wb:aicanvas-action` 与 `wb:focus-aicanvas-node` 事件 |
| `excalidraw-app/whiteboard/ai-canvas.scss` | **新增**：AI 画板样式（浅色 / 深色两套 CSS 变量，点阵画布、节点卡片、图片网格、连线、小地图、缩放条、提示词库与助手侧栏、大图预览浮层等） |
| `excalidraw-app/whiteboard/ai-canvas-client.ts` | **新增**：AI 画板前端请求与图片工具 —— `requestAiImages`（经桥接 `/api/ai/v1/images/generate` 或 `/images/edit`，参考图非空走改图）、`chatCanvasAssistant`（`/api/ai/v1/llm/chat`，支持 function calling，模型返回空内容时自动重试一次）、`probeImageDims` / `compressDataUrlForNote` / `fileToDataUrl` / `downloadDataUrl` |
| `excalidraw-app/whiteboard/ai-canvas-assets.ts` | **新增**：AI 画板图片资源库（IndexedDB `infinite-whiteboard-ai-assets-db`）—— 内容哈希 `assetId` 去重；`stripDocSnapshotAssets` 在保存快照前把大图 dataURL 移入资源库（快照只留 `assetId`），`hydrateAiCanvas` 在恢复快照 / 打开文档后按 `assetId` 还原，避免 30 份快照把浏览器存储撑爆 |
| `excalidraw-app/whiteboard/ai-canvas-io.ts` | **新增**：作品 JSON 导出 / 导入（`infinite-whiteboard-ai-canvas` 格式，含节点、连线、提示词、图片 dataURL 与视口；导入同时兼容 `{ nodes, edges }` 精简画板数据） |
| `excalidraw-app/whiteboard/prompt-library.ts` | **新增**：提示词库数据 —— 9 个分类（摄影写真 / 插画绘本 / 海报设计 / 产品电商 / 建筑空间 / 3D 渲染 / 国风水墨 / 科幻概念 / 头像图标）共 32 条内置提示词；收藏与自定义提示词由画板写入 `localStorage` |
| `excalidraw-app/whiteboard/notebook-ai.ts` | **新增**：笔记 AI 写作纯函数与提示词模板 —— 9 个任务（`write` 文生笔记 / `outline` 大纲 / `continue` 续写 / `polish` 润色 / `expand` 扩写 / `summary` 总结 / `todos` 待办 / `translate` 翻译 / `custom` 自定义）、`buildNotebookAiMessages`、`cleanAiMarkdown`、`splitNoteTitle`、`translateLanguageName`、`looksUntranslated`（检测翻译结果疑似仍为原文语言：与原文相同，或拉丁目标语言下中文占比过高）、`buildTranslateRetryMessages`（翻译疑似未生效时切换中英双语强约束提示词重试一次） |
| `excalidraw-app/whiteboard/ai/NotebookAiPanel.tsx` | **新增**：笔记页右侧并排 AI 写作面板（不遮挡正文，开关状态记 `localStorage` `infinite-whiteboard:notebook-ai-open`，当前任务记 `notebook-ai-task`）—— 9 个任务页签、主题 / 指令输入、来源（选中内容 / 整篇笔记 / 自动）、`Ctrl+Enter` 生成、结果「存入新笔记 / 追加到文末 / 插入到光标处 / 替换选中 / 复制」、切换任务时自增请求号取消旧请求；以 `focusToken` 驱动聚焦输入框（由工具栏「AI 写作」按钮 / 命令面板触发）；模型返回空内容时自动重试一次（延迟 500ms、`maxTokens + 800`），翻译疑似未翻译时自动换提示词重试一次（温度 0.2）；样式见 `notebook.scss` 的 `.nbai-*` |
| `excalidraw-app/whiteboard/focus.ts` | 新增 `AiCanvasAction` 与 `requestAiCanvasAction` / `consumeAiCanvasAction` / `requestAiCanvasFocus`（`new-node` / `prompt-library` / `toggle-assistant` / `fit` / `export-json` / `import-json` 及节点定位，事件 `wb:aicanvas-action` / `wb:focus-aicanvas-node`；新增 `AiCanvasActionPayload`（`prompt` / `size` / `autoGenerate`）与 `requestAiCanvasAction(action, payload?)` / `consumeAiCanvasActionPayload()`，供 AI 生成面板「生成到 AI 画板」直接新建生图节点并触发出图）；`NotebookAction` 新增 `"ai-open"`（顶栏「AI 生成」面板 / 命令面板打开笔记 AI 写作面板） |
| `excalidraw-app/whiteboard/notebook.scss` | 新增 AI 写作面板 `.nbai-*` 样式；`.nbm-root[data-ai-open="true"]` 下大纲右移 398px、编辑区改 `border-box` 并留出右内边距、预览让出右内边距（见上文「界面与交互」表同名行） |

### 仓库层面的调整

| 项目 | 说明 |
|---|---|
| `.github/workflows/` | 已移除上游 CI（依赖上游仓库的 secrets、发布脚本与统计服务，在本仓库无法正常工作） |
| `.github/FUNDING.yml` | 已移除（不代上游接收赞助） |
| `README.md` | 重写为中文说明；上游原文存档于 `docs/UPSTREAM-README.md` |
| `ATTRIBUTION.md` | 本文件 |
| git 历史 | 重新初始化，无上游提交历史（见第一节的比对命令） |
| API 密钥 | 仓库源码、构建产物、文档与 `_publish/` 发布目录中均不包含真实 API Key；本地联调用的服务端配置文件 `.wb-ai-provider.json` 只存在于本机云目录（`WB_CLOUD_DIR`，如 `_excalidraw_builds/cloud-local-prod-r12/`，在源码仓库与发布目录之外）；界面与预设里只出现公开的模型名称与占位 Base URL |

## 三、第三方字体与资源

| 资源 | 用途 | 许可证 | 来源 |
|---|---|---|---|
| Excalifont | 上游内置手写字体（可选，默认字体已改为鸿蒙黑体） | SIL Open Font License 1.1 | 上游内置，`packages/excalidraw/fonts/Excalifont/` |
| 小赖手写（Xiaolai） | 中文手写字体，原为 CJK 回退字体，本项目将其注册为可选字体 | SIL Open Font License 1.1 | 上游内置，`packages/excalidraw/fonts/Xiaolai/` |
| 鸿蒙黑体 / HarmonyOS Sans SC（Regular 400 / Medium 500 / Bold 700） | 默认中文字体、界面字体 | HarmonyOS Sans 字体许可（华为终端有限公司，免费可商用，不得单独出售字体） | 华为 HarmonyOS 设计资源；经社区切分包 `harmonyos-sans-sc-webfont-splitted@1.1.0` 取 Regular(400)、Medium(500)、Bold(700) 三个字重共 246 个 woff2 分片（13.87 MB，含清单 14.23 MB），许可信息写在 `packages/excalidraw/fonts/HarmonyOS/index.ts` 文件头 |
| Virgil / Cascadia / Comic Shanns / Nunito / Lilita / Liberation / Assistant / Helvetica 等 | 上游既有字体 | 见各自 `index.ts` 内声明的许可证 | 上游内置 |

SIL OFL 1.1 允许随软件一同分发与嵌入，要求保留字体名称与许可声明——本仓库保留上游各字体目录内的完整许可声明原文；鸿蒙黑体的来源与许可信息写在 `packages/excalidraw/fonts/HarmonyOS/index.ts` 文件头（随项目同步分发，仅供本分支界面与画布渲染使用，不得单独出售字体）。

## 四、商标与品牌

MIT 许可证覆盖**代码**，不覆盖**商标**。因此本分支：

- 不使用 "Excalidraw" 作为产品名，页面标题、界面文案、PWA 名称与文档均使用自有品牌「万象工坊」（原名「无限白板」，因并入思维脑图 / 笔记 / AI 画板等模式更名为「万象工坊」）；仓库名、Docker 镜像名及内部格式 / 存储标识沿用历史英文标识 `infinite-whiteboard`，以保持已有文件、本地配置与 MCP 配置兼容；
- 移除了上游 README 与欢迎页中的 logo、推广条、Excalidraw+ 营销内容；
- 不声称与 Excalidraw 官方存在任何隶属、赞助或背书关系。

如果你要基于本项目再做分支，请同样保留 `LICENSE` 与本文件。

## 五、想恢复上游行为？

深色模式反色是唯一的"行为开关"，改一个常量即可回到上游效果：

```ts
// packages/common/src/colors.ts
export const DARK_MODE_INVERT_CANVAS_COLORS = true;
```

网格默认关闭、欢迎页、工具栏提示等改动属于删除式修改，需要直接对照上游 diff 还原：

```bash
git diff 02fbf77ded170d9405ca7c4b94f30c4652d8278a HEAD -- <文件路径>
```
