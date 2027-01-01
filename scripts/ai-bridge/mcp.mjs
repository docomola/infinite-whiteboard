/**
 * 零第三方依赖 MCP Server 协议核心（JSON-RPC 2.0）。
 * 同时供：
 *  - Streamable HTTP 端点（/api/ai/mcp，stateless 模式）
 *  - wb-mcp.mjs stdio 入口（本地处理列表类请求，工具调用转发给桥接 HTTP）
 * 使用。
 */

import { SKELETON_ELEMENT_SCHEMA, toMcpToolDescriptors } from "./tools-manifest.mjs";
import { MCP_PROMPT_TEMPLATES, renderMcpPrompt } from "./prompts.mjs";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
const SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const rpcError = (id, code, message, data) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message, ...(data ? { data } : {}) },
});

const rpcResult = (id, result) => ({ jsonrpc: "2.0", id: id ?? null, result });

/**
 * ctx 需要实现：callTool(name, args) -> Promise<any>
 */
export async function handleMcpMessage(message, ctx) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return rpcError(null, -32600, "Invalid Request");
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  try {
    if (typeof method !== "string") {
      return isNotification ? null : rpcError(id, -32600, "缺少 method");
    }
    if (method.startsWith("notifications/")) {
      return null;
    }

    switch (method) {
      case "initialize": {
        const requested = params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : MCP_PROTOCOL_VERSION;
        return rpcResult(id, {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: { name: "infinite-whiteboard", title: "万象工坊", version: "1.0.0" },
          instructions:
            "这是万象工坊的 MCP 服务。你可以通过 wb_draw_shapes / wb_insert_mermaid 画图形，通过 wb_set_mindmap 写思维脑图，通过 wb_write_note 写 Markdown 笔记。画图前先用 wb_list_pages 看现场；画完后建议调用 wb_export_view 获取画布截图做视觉自检。",
        });
      }
      case "ping":
        return isNotification ? null : rpcResult(id, {});
      case "tools/list":
        return rpcResult(id, { tools: toMcpToolDescriptors() });
      case "tools/call": {
        const toolName = params?.name;
        const toolArgs = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
        if (!toolName) {
          return rpcError(id, -32602, "缺少工具名称 params.name");
        }
        try {
          const result = await ctx.callTool(toolName, toolArgs);
          const content = [];
          if (result && typeof result === "object" && typeof result.pngBase64 === "string" && result.pngBase64) {
            content.push({ type: "image", data: result.pngBase64, mimeType: "image/png" });
            const { pngBase64, ...rest } = result;
            content.push({ type: "text", text: JSON.stringify(rest, null, 2) });
          } else if (result && typeof result === "object" && result.structuredContent && result.content) {
            return rpcResult(id, result);
          } else {
            content.push({
              type: "text",
              text: typeof result === "string" ? result : JSON.stringify(result ?? { ok: true }, null, 2),
            });
          }
          return rpcResult(id, {
            content,
            structuredContent:
              result && typeof result === "object" && !("pngBase64" in result) ? result : undefined,
          });
        } catch (err) {
          return rpcResult(id, {
            content: [{ type: "text", text: `工具 ${toolName} 执行失败：${err?.message || String(err)}` }],
            isError: true,
          });
        }
      }
      case "resources/list":
        return rpcResult(id, {
          resources: [
            {
              uri: "whiteboard://document",
              name: "当前白板文档概要",
              description: "文档名称、当前模式、页面列表",
              mimeType: "application/json",
            },
            {
              uri: "whiteboard://schema/elements",
              name: "白板骨架图形 JSON Schema",
              description: "画白板骨架图形时的字段说明与 Schema",
              mimeType: "application/json",
            },
          ],
        });
      case "resources/read": {
        const uri = params?.uri || "";
        if (uri === "whiteboard://schema/elements") {
          return rpcResult(id, {
            contents: [{ uri, mimeType: "application/json", text: JSON.stringify(SKELETON_ELEMENT_SCHEMA, null, 2) }],
          });
        }
        if (uri === "whiteboard://document" || uri === "whiteboard://pages") {
          const info = await ctx.callTool("wb_list_pages", {});
          return rpcResult(id, {
            contents: [{ uri, mimeType: "application/json", text: JSON.stringify(info, null, 2) }],
          });
        }
        return rpcError(id, -32002, `Resource not found: ${uri}`);
      }
      case "prompts/list":
        return rpcResult(id, { prompts: MCP_PROMPT_TEMPLATES });
      case "prompts/get": {
        try {
          return rpcResult(id, renderMcpPrompt(params?.name, params?.arguments || {}));
        } catch (err) {
          return rpcError(id, -32602, err?.message || String(err));
        }
      }
      default:
        return isNotification ? null : rpcError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    return isNotification ? null : rpcError(id, -32603, err?.message || "Internal error");
  }
}

export async function handleMcpBatch(body, ctx) {
  if (Array.isArray(body)) {
    if (!body.length) {
      return rpcError(null, -32600, "Empty batch");
    }
    const results = await Promise.all(body.map((m) => handleMcpMessage(m, ctx)));
    return results.filter((r) => r !== null);
  }
  return handleMcpMessage(body, ctx);
}
