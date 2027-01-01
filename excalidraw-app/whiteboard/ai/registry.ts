/**
 * AI 工具注册表：内置工具来自共享 tools-manifest.mjs（与 MCP / OpenAPI 同源），
 * 支持第三方通过 registerAiTool 动态扩展自定义工具（自动出现在 WBAI.tools()）。
 */

import { TOOLS_MANIFEST } from "../../../scripts/ai-bridge/tools-manifest.mjs";
import { assertValidJsonSchema } from "../../../scripts/ai-bridge/json-schema.mjs";

import { executeBrowserTool } from "./tools";

import type { JsonSchema } from "../../../scripts/ai-bridge/tools-manifest.mjs";

export interface CustomAiToolDef {
  name: string;
  title?: string;
  description: string;
  inputSchema?: JsonSchema;
  mutating?: boolean;
  handler: (args: any) => Promise<any> | any;
}

const customTools = new Map<string, CustomAiToolDef>();

export function normalizeToolName(raw: string): string {
  let s = String(raw || "").trim();
  if (!s || s.startsWith("__") || s.startsWith("wb_")) {
    return s;
  }
  s = s.replace(/^wb\./i, "wb_");
  const snake = s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  return snake.startsWith("wb_") ? snake : `wb_${snake}`;
}

export function registerAiTool(def: CustomAiToolDef): () => void {
  if (!def || typeof def.handler !== "function") {
    throw new Error("registerAiTool 需要 handler 函数");
  }
  const name = normalizeToolName(def.name);
  customTools.set(name, { ...def, name });
  window.dispatchEvent(new CustomEvent("wb:ai-tools-changed"));
  return () => {
    customTools.delete(name);
  };
}

export function listAiToolsMeta() {
  const builtin = TOOLS_MANIFEST.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    mutating: t.mutating,
    dangerous: !!t.dangerous,
    source: "builtin",
  }));
  for (const [name, def] of customTools) {
    const idx = builtin.findIndex((b) => b.name === name);
    const entry = {
      name,
      title: def.title || name,
      description: def.description,
      inputSchema: def.inputSchema || { type: "object", properties: {}, additionalProperties: true },
      mutating: def.mutating !== false,
      dangerous: false,
      source: "custom",
    };
    if (idx >= 0) {
      builtin[idx] = entry;
    } else {
      builtin.push(entry);
    }
  }
  return builtin;
}

export async function executeAiTool(name: string, args: any = {}): Promise<any> {
  const normalized = normalizeToolName(name);
  const custom = customTools.get(normalized);
  if (custom) {
    if (custom.inputSchema) {
      assertValidJsonSchema(custom.inputSchema, args, normalized);
    }
    return custom.handler(args || {});
  }
  return executeBrowserTool(normalized, args || {});
}
