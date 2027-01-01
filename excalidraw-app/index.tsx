import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";

import { FONT_FAMILY } from "@excalidraw/common";
import { Fonts } from "@excalidraw/excalidraw";

import "../excalidraw-app/sentry";

import ExcalidrawApp from "./App";

// 定制：默认字体「鸿蒙黑体」同时供界面 / 笔记 / 脑图等 CSS 文本使用。
// 启动时先把它的分片字体面装进 document.fonts，CSS 用到哪些字就只加载哪些分片。
Fonts.installBuiltInFontFaces(FONT_FAMILY["鸿蒙黑体"]);

// the entry's JavaScript and CSS loaded and ran (`scripts/stats/perf.mjs`)
performance.mark("excalidraw:app-start");

window.__EXCALIDRAW_SHA__ = import.meta.env.VITE_APP_GIT_SHA;
const rootElement = document.getElementById("root")!;
const root = createRoot(rootElement);
registerSW();
root.render(
  <StrictMode>
    <ExcalidrawApp />
  </StrictMode>,
);
