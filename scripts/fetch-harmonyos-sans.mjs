import { mkdir, writeFile, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(
  "E:/工程/无限白板项目/excalidraw/package.json",
);
const wawoff2 = require("wawoff2");

const OUT_DIR =
  "E:/工程/无限白板项目/excalidraw/packages/excalidraw/fonts/HarmonyOS";
const CSS_CACHE =
  "E:/工程/无限白板项目/_excalidraw_builds/tmp-harmony-pkg/index.css";
const PKG_BASE =
  "https://cdn.jsdelivr.net/npm/harmonyos-sans-sc-webfont-splitted@1.1.0/dist/";
const CSS_URL = `${PKG_BASE}index.css`;

// 需要打包的字重：Regular(400) 正文默认，Medium(500) 小标题 / 强调，Bold(700) 加粗
const WEIGHTS = [
  { weight: 400, label: "Regular", key: "r", descriptorWeight: "" },
  { weight: 500, label: "Medium", key: "m", descriptorWeight: "500" },
  { weight: 700, label: "Bold", key: "b", descriptorWeight: "700" },
];

const readMetrics = (sfnt) => {
  const view = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength);
  const numTables = view.getUint16(4);
  let head;
  let hhea;
  let os2;
  for (let i = 0; i < numTables; i++) {
    const offset = 12 + i * 16;
    const tag = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    );
    const tableOffset = view.getUint32(offset + 8);
    if (tag === "head") {
      head = tableOffset;
    } else if (tag === "hhea") {
      hhea = tableOffset;
    } else if (tag === "OS/2") {
      os2 = tableOffset;
    }
  }
  if (head === undefined || hhea === undefined) {
    throw new Error("no head / hhea table");
  }
  return {
    unitsPerEm: view.getUint16(head + 18),
    ascender: view.getInt16(hhea + 4),
    descender: view.getInt16(hhea + 6),
    lineGap: view.getInt16(hhea + 8),
    os2TypoAscender: os2 !== undefined ? view.getInt16(os2 + 68) : null,
    os2TypoDescender: os2 !== undefined ? view.getInt16(os2 + 70) : null,
    os2WinAscent: os2 !== undefined ? view.getUint16(os2 + 74) : null,
    os2WinDescent: os2 !== undefined ? view.getUint16(os2 + 76) : null,
  };
};

const fetchBuffer = async (url, attempts = 4) => {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }
  throw new Error(`fetch failed ${url}: ${lastError}`);
};

const main = async () => {
  let css;
  try {
    css = await fetchBuffer(CSS_URL).then((buf) => buf.toString("utf8"));
    await writeFile(CSS_CACHE, css, "utf8").catch(() => undefined);
  } catch (error) {
    // 网络不可用时退回上次缓存的 index.css（仅开发期生成脚本用）
    css = await readFile(CSS_CACHE, "utf8");
    console.log("using cached css:", CSS_CACHE);
  }

  const blocks = [...css.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)].map(
    (match) => match[1],
  );

  const parsed = blocks
    .map((block) => {
      const weight = Number(/font-weight:\s*(\d+)/.exec(block)?.[1] ?? NaN);
      const url = /url\("([^"]+)"\)/.exec(block)?.[1];
      const unicodeRange =
        /unicode-range:\s*([^;]+);/.exec(block)?.[1].trim() ?? "";
      return { weight, url, unicodeRange };
    })
    .filter((x) => x.url && x.unicodeRange);

  const groups = WEIGHTS.map((w) => ({
    ...w,
    faces: parsed.filter((x) => x.weight === w.weight),
  }));
  for (const g of groups) {
    if (!g.faces.length) {
      throw new Error(`unexpected stylesheet, no faces for weight ${g.weight}`);
    }
    console.log(`weight ${g.weight} (${g.label}) faces: ${g.faces.length}`);
  }

  await rm(OUT_DIR, { recursive: true, force: true }).catch(() => undefined);
  await mkdir(OUT_DIR, { recursive: true });

  const tasks = [];
  for (const g of groups) {
    g.faces.forEach((face, index) => {
      tasks.push({
        ...g,
        index,
        face,
        fileName: `HarmonyOS-${g.label}-${index}.woff2`,
      });
    });
  }

  console.log(`total files to fetch: ${tasks.length}`);

  let totalBytes = 0;
  let doneCount = 0;
  const results = new Array(tasks.length);
  let cursor = 0;
  const concurrency = 8;
  const worker = async () => {
    while (cursor < tasks.length) {
      const taskIndex = cursor++;
      const task = tasks[taskIndex];
      const url = PKG_BASE + task.face.url.replace(/^\.\//, "");
      const bytes = await fetchBuffer(url);
      await writeFile(path.join(OUT_DIR, task.fileName), bytes);
      totalBytes += bytes.length;
      doneCount++;
      results[taskIndex] = { ...task, bytes };
      if (doneCount % 20 === 0 || doneCount === tasks.length) {
        console.log(`  ...${doneCount}/${tasks.length} (${bytes.length} B)`);
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const sorted = [];
  for (const g of groups) {
    const items = results
      .filter((r) => r.weight === g.weight)
      .sort((a, b) => a.index - b.index);
    sorted.push({ g, items });
  }

  const imports = [];
  const descriptors = [];
  let regularMetrics = null;
  for (const { g, items } of sorted) {
    for (const item of items) {
      imports.push(
        `import ${g.key}${item.index} from "./${item.fileName}";`,
      );
      const weightLine = g.descriptorWeight
        ? `\n      weight: "${g.descriptorWeight}",`
        : "";
      descriptors.push(
        `  {\n    uri: ${g.key}${item.index},\n    descriptors: {\n      unicodeRange:\n        "${item.face.unicodeRange}",${weightLine}\n    },\n  },`,
      );
    }
    if (g.weight === 400 && items.length) {
      regularMetrics = readMetrics(await wawoff2.decompress(items[0].bytes));
    }
  }

  const totalPerWeight = sorted.map((s) => s.items.length).join(" + ");
  const source = `// 鸿蒙黑体（HarmonyOS Sans SC）— HarmonyOS Sans 字体许可（华为终端有限公司，免费可商用）
// https://developer.huawei.com/consumer/cn/design/resource/
//
// 由社区切分包 harmonyos-sans-sc-webfont-splitted@1.1.0 的 woff2 分片
// 生成（unicode-range 子集，Regular 400 / Medium 500 / Bold 700 共 ${totalPerWeight} 个），勿手改。
// 重新生成：_excalidraw_builds/scripts/fetch-harmonyos-sans.mjs

import { type ExcalidrawFontFaceDescriptor } from "../Fonts";

${imports.join("\n")}

export const HarmonyOSFontFaces: ExcalidrawFontFaceDescriptor[] = [
${descriptors.join("\n")}
];
`;

  await writeFile(path.join(OUT_DIR, "index.ts"), source);

  const files = await readdir(OUT_DIR);
  console.log(
    `done: ${files.length} files, ${(totalBytes / 1024 / 1024).toFixed(2)} MB`,
  );
  console.log(`metrics(regular): ${JSON.stringify(regularMetrics)}`);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
