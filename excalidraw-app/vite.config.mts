import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import svgrPlugin from "vite-plugin-svgr";
import { ViteEjsPlugin } from "vite-plugin-ejs";
import { VitePWA } from "vite-plugin-pwa";
import checker from "vite-plugin-checker";
import { createHtmlPlugin } from "vite-plugin-html";
import Sitemap from "vite-plugin-sitemap";
import { woff2BrowserPlugin } from "../scripts/woff2/woff2-vite-plugins";
import { createAiBridge } from "../scripts/ai-bridge/index.mjs";

import { APP_ROUTES } from "./app_routes";
import { MERMAID_CHUNKS_LIST_NAME } from "./data/cacheMermaidChunks";

import type { Plugin, Rollup } from "vite";

const configDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Collects into `lazyChunkFileNames` the chunks reachable only via a dynamic
 * import of a module matching `moduleRegex`, so we can exclude them from the
 * PWA precache. Needed for large lazy deps that Rollup splits into many
 * arbitrarily named chunks (e.g. mermaid), which `globIgnores` can't target.
 *
 * With `listName`, their file names are also emitted as a JSON asset that
 * index.html points to (`<meta name={listName} content={fileName}>`), for the
 * app to cache them when it needs them.
 */
const lazyChunksPlugin = (
  moduleRegex: RegExp,
  lazyChunkFileNames: Set<string>,
  listName?: string,
): Plugin => ({
  name: "excalidraw-lazy-chunks",
  apply: "build",
  generateBundle(_options, bundle) {
    const chunks = new Map<string, Rollup.OutputChunk>();
    for (const file of Object.values(bundle)) {
      if (file.type === "chunk") {
        chunks.set(file.fileName, file);
      }
    }

    // the dynamically imported module may share its chunk with its deps
    // (no `facadeModuleId` then), so match on any contained module
    const isLazyRoot = (chunk: Rollup.OutputChunk) =>
      chunk.isDynamicEntry &&
      !chunk.isEntry &&
      chunk.moduleIds.some((id) => moduleRegex.test(id));

    const collectReachable = (
      roots: Rollup.OutputChunk[],
      skipDynamicImport: (chunk: Rollup.OutputChunk) => boolean,
    ) => {
      const reachable = new Set<string>();
      const stack = [...roots];
      while (stack.length) {
        const chunk = stack.pop()!;
        if (reachable.has(chunk.fileName)) {
          continue;
        }
        reachable.add(chunk.fileName);
        // static imports are always followed: they're needed whenever the
        // importing chunk is loaded
        for (const fileName of chunk.imports) {
          const next = chunks.get(fileName);
          if (next) {
            stack.push(next);
          }
        }
        for (const fileName of chunk.dynamicImports) {
          const next = chunks.get(fileName);
          if (next && !skipDynamicImport(next)) {
            stack.push(next);
          }
        }
      }
      return reachable;
    };

    const lazyRoots = [...chunks.values()].filter(isLazyRoot);
    if (!lazyRoots.length) {
      this.warn(`no lazy-loaded chunk found for ${moduleRegex}`);
    }

    // anything also reachable without dynamically importing the lazy roots
    // (e.g. deps shared with the main bundle, or a lazy root that Rollup
    // merged into a statically imported chunk) must stay precached
    const reachableOtherwise = collectReachable(
      [...chunks.values()].filter((chunk) => chunk.isEntry),
      isLazyRoot,
    );

    for (const chunk of lazyRoots) {
      if (reachableOtherwise.has(chunk.fileName)) {
        this.warn(
          `${chunk.fileName} (matching ${moduleRegex}) is reachable without a dynamic import, so it's not lazy-loaded and stays precached`,
        );
      }
    }

    lazyChunkFileNames.clear();
    for (const fileName of collectReachable(lazyRoots, () => false)) {
      if (!reachableOtherwise.has(fileName)) {
        lazyChunkFileNames.add(fileName);
      }
    }

    if (listName) {
      this.emitFile({
        type: "asset",
        name: `${listName}.json`,
        source: JSON.stringify([...lazyChunkFileNames]),
      });
    }
  },
  // "post" handlers run in Vite's HTML plugin's `generateBundle`, after ours
  transformIndexHtml: {
    order: "post",
    handler: (_html, { bundle }) => {
      if (!listName) {
        return;
      }
      const list = Object.values(bundle ?? {}).find(
        (file) => file.type === "asset" && file.name === `${listName}.json`,
      );
      if (!list) {
        throw new Error(`${listName}.json wasn't emitted`);
      }
      return [
        {
          tag: "meta",
          attrs: { name: listName, content: list.fileName },
          injectTo: "head",
        },
      ];
    },
  },
});

/**
 * 万象工坊：本地 dev / preview 时模拟云端文件接口，行为与生产 nginx 配置对齐：
 *   GET    /api/files/            -> 目录索引 JSON（同 nginx autoindex_format json）
 *   GET    /api/files/<name>      -> 读取文件
 *   PUT    /api/files/<name>      -> 写入/覆盖文件
 *   DELETE /api/files/<name>      -> 删除文件
 * 文件默认存放在 `excalidraw-app/.wb-cloud`，可用 WB_CLOUD_DIR 覆盖。
 */
const whiteboardCloudPlugin = (): Plugin => {
  const rootDir = configDir;
  const cloudDir = process.env.WB_CLOUD_DIR
    ? path.resolve(process.env.WB_CLOUD_DIR)
    : path.resolve(rootDir, ".wb-cloud");
  const MAX_BYTES = 100 * 1024 * 1024;

  const sendJson = (res: any, status: number, body?: unknown) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(body === undefined ? "" : JSON.stringify(body));
  };

  const readBody = (req: any): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_BYTES) {
          reject(new Error("PAYLOAD_TOO_LARGE"));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });

  const middleware = (req: any, res: any, next: any) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (!url.pathname.startsWith("/api/files")) {
      next();
      return;
    }
    const method = (req.method || "GET").toUpperCase();
    const relEncoded = url.pathname.replace(/^\/api\/files\/?/, "");
    let rel = "";
    if (relEncoded) {
      try {
        rel = decodeURIComponent(relEncoded);
      } catch {
        sendJson(res, 400, { error: "bad filename" });
        return;
      }
    }
    const validName =
      !rel ||
      (!rel.includes("/") &&
        !rel.includes("\\") &&
        !rel.startsWith(".") &&
        !rel.includes(".."));
    if (!validName) {
      sendJson(res, 400, { error: "bad filename" });
      return;
    }
    const ensureDir = () => fs.mkdirSync(cloudDir, { recursive: true });
    const filePath = rel ? path.join(cloudDir, rel) : "";

    (async () => {
      if (!rel) {
        // 目录索引
        if (method !== "GET" && method !== "HEAD") {
          sendJson(res, 405, { error: "method not allowed" });
          return;
        }
        ensureDir();
        const entries = fs
          .readdirSync(cloudDir)
          .filter((name) => name.endsWith(".json") && !name.startsWith("."))
          .map((name) => {
            try {
              const st = fs.statSync(path.join(cloudDir, name));
              return st.isFile()
                ? {
                    name,
                    type: "file",
                    mtime: st.mtime.toUTCString(),
                    size: st.size,
                  }
                : null;
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        sendJson(res, 200, entries);
        return;
      }
      if (method === "GET" || method === "HEAD") {
        try {
          const data = fs.readFileSync(filePath);
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(method === "HEAD" ? undefined : data);
        } catch {
          sendJson(res, 404, { error: "not found" });
        }
        return;
      }
      if (method === "PUT") {
        let body: Buffer;
        try {
          body = await readBody(req);
        } catch (error: any) {
          sendJson(res, error?.message === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
            error: "read body failed",
          });
          return;
        }
        try {
          JSON.parse(body.toString("utf8"));
        } catch {
          sendJson(res, 400, { error: "body must be valid JSON" });
          return;
        }
        ensureDir();
        const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, body);
        fs.renameSync(tmp, filePath);
        sendJson(res, 201, { ok: true });
        return;
      }
      if (method === "DELETE") {
        try {
          fs.unlinkSync(filePath);
          res.statusCode = 204;
          res.end();
        } catch {
          sendJson(res, 404, { error: "not found" });
        }
        return;
      }
      res.setHeader("Allow", "GET, HEAD, PUT, DELETE");
      sendJson(res, 405, { error: "method not allowed" });
    })().catch(() => {
      if (!res.writableEnded) {
        sendJson(res, 500, { error: "internal error" });
      }
    });
  };

  return {
    name: "whiteboard-cloud-dev",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
};

/**
 * 万象工坊 AI 桥接中间件（与 whiteboardCloudPlugin 一样同时挂在 dev 与 preview 上）：
 *  - /api/ai/v1/*（REST、OpenAPI、SSE 实时命令下发、模型代理、离线文件写入）
 *  - /api/ai/mcp（Streamable HTTP MCP Server）
 * 桥接核心位于 ../scripts/ai-bridge/index.mjs，供 CLI、MCP stdio 与独立服务器脚本复用。
 */
const whiteboardAiBridgePlugin = (): Plugin => {
  const cloudDir = process.env.WB_CLOUD_DIR
    ? path.resolve(process.env.WB_CLOUD_DIR)
    : path.resolve(configDir, ".wb-cloud");
  const docsDir = path.resolve(configDir, "../docs/ai");
  let bridge: ReturnType<typeof createAiBridge> | null = null;

  const getBridge = () => {
    if (!bridge) {
      bridge = createAiBridge({
        cloudDir,
        docsDir,
        strictAuth: process.env.WB_AI_STRICT_AUTH === "1",
      });
    }
    return bridge;
  };

  const middleware = (req: any, res: any, next: any) => {
    getBridge().middleware(req, res, next);
  };

  return {
    name: "whiteboard-ai-bridge",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
};

export default defineConfig(({ mode }) => {
  // To load .env variables
  const envVars = loadEnv(mode, `../`);
  // mermaid (+ its many deps & per-diagram chunks) is lazy-loaded and large,
  // so we don't precache it (the app caches it once the TTD dialog is opened,
  // see `cacheMermaidChunks`). Populated at build time by `lazyChunksPlugin`.
  const mermaidChunkFileNames = new Set<string>();
  // https://vitejs.dev/config/
  return {
    // 本地沙箱里删 node_modules/.vite 会被拦截，可用 WB_VITE_CACHE_DIR 换缓存目录
    cacheDir:
      process.env.WB_VITE_CACHE_DIR ||
      path.resolve(configDir, "node_modules/.vite"),
    css: {
      preprocessorOptions: {
        scss: {
          // use Sass's modern compiler API (the legacy JS API is deprecated)
          api: "modern-compiler",
        },
      },
    },
    server: {
      port: Number(envVars.VITE_APP_PORT || 3000),
      // open the browser
      open: true,
    },
    // We need to specify the envDir since now there are no
    //more located in parallel with the vite.config.ts file but in parent dir
    envDir: "../",
    resolve: {
      // resolve workspace packages (linked through node_modules) to their
      // sources: see the "excalidraw-source" condition in their `exports`
      conditions: ["excalidraw-source"],
    },
    build: {
      outDir: "build",
      rollupOptions: {
        output: {
          assetFileNames(chunkInfo) {
            if (chunkInfo?.name?.endsWith(".woff2")) {
              const family = chunkInfo.name.split("-")[0];
              return `fonts/${family}/[name][extname]`;
            }

            return "assets/[name]-[hash][extname]";
          },
          // Creating separate chunk for locales except for en and percentages.json so they
          // can be cached at runtime and not merged with
          // app precache. en.json and percentages.json are needed for first load
          // or fallback hence not clubbing with locales so first load followed by offline mode works fine. This is how CRA used to work too.
          manualChunks(id) {
            // Bundler runtime helpers (dynamic import preloading, CJS interop)
            // would otherwise live in the main bundle, and every lazy chunk
            // importing them would get a new file name with each deploy. Tabs
            // still running the previous version would then fail to load
            // non-precached lazy chunks (e.g. mermaid) after a deploy.
            if (
              id === "\0vite/preload-helper.js" ||
              id === "\0commonjsHelpers.js"
            ) {
              return "bundler-helpers";
            }

            if (
              id.includes("packages/excalidraw/locales") &&
              id.match(/en.json|percentages.json/) === null
            ) {
              const index = id.indexOf("locales/");
              // Taking the substring after "locales/"
              return `locales/${id.substring(index + 8)}`;
            }

            if (id.includes("@codemirror/") || id.includes("@lezer/")) {
              return "codemirror.chunk";
            }
          },
        },
      },
      sourcemap: true,
      // don't auto-inline small assets (i.e. fonts hosted on CDN)
      assetsInlineLimit: 0,
    },
    plugins: [
      Sitemap({
        hostname: "https://excalidraw.com",
        outDir: "build",
        exclude: ["/404"],
        changefreq: "monthly",
        // its static in public folder
        generateRobotsTxt: false,
      }),
      woff2BrowserPlugin(),
      lazyChunksPlugin(
        /[\\/]node_modules[\\/]@excalidraw[\\/]mermaid-to-excalidraw[\\/]/,
        mermaidChunkFileNames,
        MERMAID_CHUNKS_LIST_NAME,
      ),
      react(),
      whiteboardCloudPlugin(),
      whiteboardAiBridgePlugin(),
      checker({
        typescript: true,
        eslint:
          envVars.VITE_APP_ENABLE_ESLINT === "false"
            ? undefined
            : { lintCommand: 'eslint "./**/*.{js,ts,tsx}"' },
        overlay: {
          initialIsOpen: envVars.VITE_APP_COLLAPSE_OVERLAY === "false",
          badgeStyle: "margin-bottom: 4rem; margin-left: 1rem",
        },
      }),
      svgrPlugin(),
      ViteEjsPlugin(),
      VitePWA({
        registerType: "autoUpdate",
        devOptions: {
          /* set this flag to true to enable in Development mode */
          enabled: envVars.VITE_APP_ENABLE_PWA === "true",
        },

        workbox: {
          // Serve the cached app shell only for the paths the app lives on
          // (matched against pathname + search). Anything else goes to the
          // network, so that unknown paths get the server's 404.
          // To add a path, add it to APP_ROUTES.
          navigateFallbackAllowlist: [
            /^\/(\?|$)/,
            ...Object.values(APP_ROUTES).map(
              (route) => new RegExp(`^${route}(\\?|$)`),
            ),
          ],
          // don't precache fonts, locales and separate chunks
          globIgnores: [
            "404.html",
            "fonts.css",
            "**/locales/**",
            "service-worker.js",
            "**/*.chunk-*.js",
            // CodeMirrorEditor can't be assigned a `.chunk` name via
            // manualChunks because Rollup would hoist shared deps (React)
            // via a static import from the main bundle, defeating lazy
            // loading. So we exclude it by name instead.
            "**/CodeMirrorEditor-*.js",
            // lazy-loaded Firebase SDK, only needed for collab/sharing, which
            // require network anyway
            "**/firebaseSDK-*.js",
          ],
          // mermaid chunks are excluded here rather than via `globIgnores`
          // as their file names are arbitrary
          manifestTransforms: [
            (entries) => ({
              manifest: entries.filter(
                (entry) => !mermaidChunkFileNames.has(entry.url),
              ),
              warnings: [],
            }),
          ],
          runtimeCaching: [
            {
              urlPattern: new RegExp(".+.woff2"),
              handler: "CacheFirst",
              options: {
                cacheName: "fonts",
                expiration: {
                  maxEntries: 1000,
                  maxAgeSeconds: 60 * 60 * 24 * 90, // 90 days
                },
                cacheableResponse: {
                  // 0 to cache "opaque" responses from cross-origin requests (i.e. CDN)
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: new RegExp("fonts.css"),
              handler: "StaleWhileRevalidate",
              options: {
                cacheName: "fonts",
                expiration: {
                  maxEntries: 50,
                },
              },
            },
            {
              // A Google font's stylesheet, which lists the font's files:
              // what resolving a `google:` font asks for first (the files
              // themselves fall under the `.woff2` rule above). Without it
              // such a font resolves offline only for as long as the
              // browser's HTTP cache happens to hold the stylesheet, a day
              // by Google's headers. Served from the cache and refreshed in
              // the background - the files stay at the urls an older
              // stylesheet lists.
              urlPattern: new RegExp(
                "^https://fonts\\.googleapis\\.com/css2\\?",
              ),
              handler: "StaleWhileRevalidate",
              options: {
                cacheName: "google-fonts-stylesheets",
                expiration: {
                  maxEntries: 100,
                  maxAgeSeconds: 60 * 60 * 24 * 90, // <== 90 days
                },
                cacheableResponse: {
                  // a CORS response - never an opaque one, which could be
                  // an error page
                  statuses: [200],
                },
              },
            },
            {
              urlPattern: new RegExp("locales/[^/]+.js"),
              handler: "CacheFirst",
              options: {
                cacheName: "locales",
                expiration: {
                  maxEntries: 50,
                  maxAgeSeconds: 60 * 60 * 24 * 30, // <== 30 days
                },
              },
            },
            {
              urlPattern: new RegExp("(.chunk-.+|CodeMirrorEditor-.+)\\.js"),
              handler: "CacheFirst",
              options: {
                cacheName: "chunk",
                expiration: {
                  maxEntries: 50,
                  maxAgeSeconds: 60 * 60 * 24 * 90, // <== 90 days
                },
              },
            },
            {
              urlPattern: new RegExp("/assets/[^/]+\\.js$"),
              handler: "CacheFirst",
              options: {
                cacheName: "lazy-chunks",
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 60 * 60 * 24 * 90, // <== 90 days
                },
              },
            },
          ],
          // 鸿蒙黑体补齐 400/500/700 三个字重后主包约 2.7MB（含 unicode-range 清单）
          maximumFileSizeToCacheInBytes: 3.2 * 1024 ** 2, // 3.2MB
        },
        manifest: {
          lang: "zh-CN",
          short_name: "万象工坊",
          name: "万象工坊",
          description:
            "万象工坊是一款手绘风格的中文创作工作台：集白板、思维脑图、笔记与 AI 画板于一体，支持无限画布、多页面与云端保存。",
          icons: [
            {
              src: "android-chrome-192x192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "android-chrome-512x512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "maskable_icon_x192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "maskable",
            },
            {
              src: "maskable_icon_x512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
            {
              src: "apple-touch-icon.png",
              type: "image/png",
              sizes: "180x180",
            },
            {
              src: "favicon-32x32.png",
              sizes: "32x32",
              type: "image/png",
            },
            {
              src: "favicon-16x16.png",
              sizes: "16x16",
              type: "image/png",
            },
          ],
          start_url: "/",
          id: "excalidraw",
          display: "standalone",
          theme_color: "#16161a",
          background_color: "#16161a",
          file_handlers: [
            {
              action: "/",
              accept: {
                "application/vnd.excalidraw+json": [".excalidraw"],
              },
            },
          ],
          screenshots: [
            {
              src: "/screenshots/virtual-whiteboard.png",
              type: "image/png",
              sizes: "462x945",
            },
            {
              src: "/screenshots/wireframe.png",
              type: "image/png",
              sizes: "462x945",
            },
            {
              src: "/screenshots/illustration.png",
              type: "image/png",
              sizes: "462x945",
            },
            {
              src: "/screenshots/shapes.png",
              type: "image/png",
              sizes: "462x945",
            },
            {
              src: "/screenshots/collaboration.png",
              type: "image/png",
              sizes: "462x945",
            },
            {
              src: "/screenshots/export.png",
              type: "image/png",
              sizes: "462x945",
            },
          ],
        },
      }),
      createHtmlPlugin({
        minify: true,
      }),
    ],
    publicDir: "../public",
  };
});
