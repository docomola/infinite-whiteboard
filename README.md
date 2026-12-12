# 无限白板

[![docker-arm32](https://github.com/docomola/infinite-whiteboard/actions/workflows/docker-arm32.yml/badge.svg)](https://github.com/docomola/infinite-whiteboard/actions/workflows/docker-arm32.yml)

> 一块可以随手画、也能直接丢给 AI 看的无限画布。

无限白板是 [Excalidraw](https://github.com/excalidraw/excalidraw) 的**非官方中文定制分支**：在保留上游全部绘制能力的基础上，改了主题配色、工具栏与面板交互，并加了两个中文字体和"画完还能改比例"的编辑能力。

---

## 与上游项目的关系（请先读这一段）

| | |
|---|---|
| **原项目** | [Excalidraw](https://github.com/excalidraw/excalidraw) |
| **原作者** | [Excalidraw 团队与全部贡献者](https://github.com/excalidraw/excalidraw/graphs/contributors)（© 2020 Excalidraw） |
| **源仓库** | <https://github.com/excalidraw/excalidraw> |
| **上游提交** | [`02fbf77`](https://github.com/excalidraw/excalidraw/commit/02fbf77ded170d9405ca7c4b94f30c4652d8278a)（2026-12-09） |
| **许可证** | MIT（见 [LICENSE](LICENSE)，原版权声明完整保留） |
| **本项目** | 由 [docomola](https://github.com/docomola) 维护的衍生版本，**与 Excalidraw 官方无隶属关系** |

这不是换皮套壳：改动集中在约 25 个文件，逐条列在 [ATTRIBUTION.md](ATTRIBUTION.md) 里；命名与品牌素材均已与上游区分，不使用 Excalidraw 的商标与 logo。

想对比改动，可以直接拉上游比对：

```bash
git remote add upstream https://github.com/excalidraw/excalidraw.git
git fetch upstream
git diff 02fbf77 upstream/master -- packages excalidraw-app
```

## 改了什么

**主题与外观**

- 深色模式只把界面变深，**画布里的元素颜色不再被反色**（上游是用 CSS `filter: invert()` 整块反转实现的）
- 亮色主色改为蓝 `#1971c2`，暗色主色改为绿 `#51cf66`
- 画布背景随主题切换（亮色白 / 暗色 `#1e1e1e`），背景色板固定为 白 / 深灰 / 黑 / 羊皮纸 / 咖啡 五色
- 网格默认开启，暗色下网格透明度压到 16%，不再刺眼
- 移除首次进入的欢迎页、Excalidraw+ 推广条、社交与注册入口（分享功能保留），页面标题改为「无限白板」

**绘制与属性**

- **每个绘制工具拥有独立样式**：矩形的红色描边不会传染给箭头，切回来还是红色
- 描边色板新增「无描边」，背景色板新增「无背景」
- 矩形属性面板新增**圆角弧度**输入，以及**尺寸比例**输入框（宽 : 高 + 锁定）
- 选中图形后改比例，会**实时重排已经画好的图形**：锚定开始输入那一刻的像素宽（或高），不会因为逐字输入越叠越夸张；锁定后拖角点缩放也保持比例
- 关闭工具栏按钮的 hover 提示

**中文排版**

- 新增 **思源黑体**（Noto Sans SC Regular，按 `unicode-range` 切分为 101 个 woff2 分片，浏览器只加载用到的几个，共 2.7 MB）
- 新增 **小赖手写**（复用项目已有的 CJK 手写字体分片，无额外体积）
- 两者均可在左侧「字体」面板直接选用

## 本地运行

需要 Node ≥ 22.13、pnpm ≥ 11（仓库自带 `packageManager` 字段，`corepack enable` 即可）。

```bash
pnpm install --frozen-lockfile

# 开发服务器（默认 3001 端口）
pnpm --dir excalidraw-app exec vite --host 127.0.0.1
# 打开 http://127.0.0.1:3001
```

> 若 `pnpm start` 在本机只监听 IPv6，用上面这条显式指定 `--host 127.0.0.1` 的命令。

生产构建：

```bash
NODE_OPTIONS=--max-old-space-size=4096 pnpm build:app:docker
# 产物在 excalidraw-app/build，可用任意静态服务器托管
```

## Docker 镜像（arm32 / amd64）

GitHub Actions 已经把多架构镜像推到 GHCR，**公开可直接拉取**：

| 平台 | 用途 |
|---|---|
| `linux/arm/v7` | 玩客云、iStoreOS/OpenWrt、树莓派 32 位系统等 ARMv7 设备 |
| `linux/amd64` | 普通 x86 服务器、本机预览 |

```bash
# 普通机器（宿主 5000 端口 -> 容器 80）
docker run -d --name infinite-whiteboard \
  -p 5000:80 --restart unless-stopped \
  ghcr.io/docomola/infinite-whiteboard:latest

# 玩客云 / iStoreOS：固件缺 veth 模块，bridge 网络会报
# "failed to add veth pair: operation not supported"，必须用 host 网络；
# 而且 80 端口通常被 uhttpd（LuCI）占着，用 PORT 换个端口即可
docker run -d --name infinite-whiteboard \
  --network host -e PORT=5000 --restart unless-stopped \
  ghcr.io/docomola/infinite-whiteboard:latest
# 访问 http://<设备IP>:5000
```

- 标签：`latest`、`arm32`、`sha-<7位提交号>`、`YYYYMMDD`
- ARM 设备 `docker pull` 会自动选中 arm/v7 变体，不需要 `--platform`
- 端口由 `PORT` 环境变量控制（默认 80），健康检查会自动跟着走，host 网络下不用再 `--no-healthcheck`，也不用挂 nginx 配置
- 已开 gzip，静态资源带 hash 的走一年长缓存
- arm/v7 镜像压缩后约 45 MB（nginx alpine 基础层 + 前端产物）

### 自己构建镜像

**推荐：先构建静态产物，再只做 COPY**（秒级完成，不需要 QEMU 模拟）

```bash
pnpm install --frozen-lockfile
NODE_OPTIONS=--max-old-space-size=4096 pnpm build:app:docker

rm -rf .tmp-img && mkdir -p .tmp-img/html
cp -r excalidraw-app/build/. .tmp-img/html/
cp docker/gzip.conf docker/default.conf.template .tmp-img/

docker buildx build --platform linux/arm/v7 \
  -f docker/Dockerfile.arm32 -t infinite-whiteboard:arm32 .tmp-img
```

也可以直接用上游的 [Dockerfile](Dockerfile) 全量构建（在容器里跑 `pnpm install` + `vite build`，arm 上需要 QEMU 且很慢，容易 OOM）：

```bash
docker buildx build --platform linux/arm/v7 -t infinite-whiteboard:arm32 .
```

CI 配置见 [.github/workflows/docker-arm32.yml](.github/workflows/docker-arm32.yml)，`workflow_dispatch` 或向 `main` 推送相关目录即可重新出镜像。

## 适合谁来用

- 想随手画几张草图，然后直接导出 `.excalidraw` / PNG / SVG 丢给 AI 读的人
- 想要中文界面、中文手写体，又不想被深色模式反色困扰的人
- 想把白板私有化部署在家里的 NAS 或小主机上的人（MIT 协议，随便改）

## 许可证与署名

本项目沿用上游 **MIT License**，原始版权声明 `Copyright (c) 2020 Excalidraw` 完整保留在 [LICENSE](LICENSE) 中，未作任何删改。

- 上游代码：© 2020 Excalidraw 及其贡献者，MIT
- 本分支的修改：© 2026 docomola，同样以 MIT 授权
- 内置字体：思源黑体 / Noto Sans SC、Excalifont、小赖手写（Xiaolai）均为 **SIL Open Font License 1.1**

完整的文件级改动清单、字体来源与授权说明见 [ATTRIBUTION.md](ATTRIBUTION.md)。上游原始 README 存档于 [docs/UPSTREAM-README.md](docs/UPSTREAM-README.md)。
