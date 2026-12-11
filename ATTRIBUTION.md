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

## 二、修改声明

本分支的修改部分：© 2026 docomola，同样以 MIT 授权发布。

改动共涉及 **25 个文件 + 1 个新增字体目录**，清单如下（路径相对仓库根）。

### 主题与配色

| 文件 | 改动 |
|---|---|
| `packages/common/src/colors.ts` | 新增开关 `DARK_MODE_INVERT_CANVAS_COLORS = false`，`applyDarkModeFilter` 变为直通（深色模式不再反转画布颜色）；`ColorTuple` 放宽为可变长、色板槽位 5→6、描边色板首位加 `transparent`；画布背景色板改为 白/深灰/黑/羊皮纸/咖啡 |
| `packages/excalidraw/css/theme.scss` | 亮色主色 `#1971c2`（蓝）、暗色主色 `#51cf66`（绿）；`--theme-filter` 置 `none` |
| `packages/excalidraw/components/EyeDropper.tsx` | 吸管取色同步走上述开关，避免深色模式下取到反色值 |
| `packages/element/src/renderElement.ts` | `shouldInvertImage` 同步走开关（SVG 图片不再反色） |
| `packages/excalidraw/renderer/staticSvgScene.ts` | SVG 导出的 filter 同步走开关 |
| `packages/excalidraw/renderer/helpers.ts` | 深色模式默认画布底色改为 `#1e1e1e`；`DEFAULT_SELECTION_COLOR` 改为蓝 |
| `packages/excalidraw/renderer/staticScene.ts` | 深色网格线改用浅色常量并设 `globalAlpha = 0.16`，亮色保持 1 |
| `packages/excalidraw/components/Minimap/minimap-controller.chunk.ts` | 小地图视口框颜色跟随新的选区颜色 |

### 界面与交互

| 文件 | 改动 |
|---|---|
| `packages/excalidraw/components/App.tsx` | 每工具独立样式：`toolStyleCache` / `defaultToolStyle` / `captureToolStyle` / `restoreToolStyle`；`setActiveTool` 切换时保存与恢复；新建图形注入锁定比例 |
| `packages/excalidraw/components/App.selectionTool.ts` | 锁定比例后拖角点缩放走 `shouldMaintainAspectRatio` |
| `packages/excalidraw/components/Actions.tsx` | 矩形面板挂载圆角弧度与尺寸比例控件 |
| `packages/excalidraw/actions/actionProperties.tsx` | 新增 `AspectRatioField` 组件与 `actionChangeRoundnessValue` / `actionChangeAspectRatio`；选中图形时按比例实时调用 `resizeMultipleElements` |
| `packages/excalidraw/actions/types.ts` | `ActionName` 联合类型补充新增动作名 |
| `packages/excalidraw/appState.ts`、`packages/excalidraw/types.ts` | 新增 `currentItemRoundnessValue`、`currentItemAspectRatioW/H`、`currentItemLockAspectRatio` 等状态 |
| `packages/excalidraw/components/Tools.tsx` | 去掉工具按钮的 hover tooltip |
| `packages/excalidraw/data/restore.ts` | 强制网格开启，覆盖旧存档中的 `gridModeEnabled: false` |
| `excalidraw-app/components/AppWelcomeScreen.tsx` | 整个重写为空渲染，移除首次进入的欢迎块与角落提示 |
| `excalidraw-app/components/AppMainMenu.tsx` | 删除 Excalidraw+、社交链接、注册入口（分享保留） |
| `excalidraw-app/App.tsx` | 移除 `ExcalidrawPlusPromoBanner` |
| `excalidraw-app/index.html` | `<title>` 改为「无限白板」 |

### 字体

| 文件 / 目录 | 改动 |
|---|---|
| `packages/excalidraw/fonts/SourceHanSans/` | **新增**：思源黑体（Noto Sans SC Regular）101 个 `unicode-range` 分片 + `index.ts` 字体面声明，共 2.7 MB |
| `packages/common/src/constants.ts` | `FONT_FAMILY` 新增 `"思源黑体": 11`、`"小赖手写": 12` |
| `packages/common/src/font-metadata.ts` | 补充上述两款字体的 `unitsPerEm` / `ascender` / `descender` / `lineHeight` |
| `packages/excalidraw/fonts/FontRegistry.ts` | `initBuiltIns()` 注册两款字体 |
| `packages/excalidraw/components/FontPicker/useFontCatalog.tsx` | 为「小赖手写」配置手绘图标 |

### 仓库层面的调整

| 项目 | 说明 |
|---|---|
| `.github/workflows/` | 已移除上游 CI（依赖上游仓库的 secrets、发布脚本与统计服务，在本仓库无法正常工作） |
| `.github/FUNDING.yml` | 已移除（不代上游接收赞助） |
| `README.md` | 重写为中文说明；上游原文存档于 `docs/UPSTREAM-README.md` |
| `ATTRIBUTION.md` | 本文件 |
| git 历史 | 重新初始化，无上游提交历史（见第一节的比对命令） |

## 三、第三方字体与资源

| 资源 | 用途 | 许可证 | 来源 |
|---|---|---|---|
| Excalifont | 默认手写字 | SIL Open Font License 1.1 | 上游内置，`packages/excalidraw/fonts/Excalifont/` |
| 小赖手写（Xiaolai） | 中文手写字体，原为 CJK 回退字体，本项目将其注册为可选字体 | SIL Open Font License 1.1 | 上游内置，`packages/excalidraw/fonts/Xiaolai/` |
| 思源黑体 / Noto Sans SC Regular | 中文黑体 | SIL Open Font License 1.1 | Google Fonts，经 `scripts/buildGoogleFontsCatalog` 同款方式抓取并分片，生成脚本思路见提交说明 |
| Virgil / Cascadia / Comic Shanns / Nunito / Lilita / Liberation / Assistant / Helvetica 等 | 上游既有字体 | 见各自 `index.ts` 内声明的许可证 | 上游内置 |

SIL OFL 1.1 允许随软件一同分发与嵌入，要求保留字体名称与许可声明——本仓库保留上游各字体目录内的完整许可声明原文，思源黑体的许可信息写在 `packages/excalidraw/fonts/SourceHanSans/index.ts` 文件头。

## 四、商标与品牌

MIT 许可证覆盖**代码**，不覆盖**商标**。因此本分支：

- 不使用 "Excalidraw" 作为产品名，仓库名、页面标题、界面文案均为「无限白板」；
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
