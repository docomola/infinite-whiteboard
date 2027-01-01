/**
 * 根据 tools-manifest.mjs 自动生成 OpenAPI 规范：
 *  - 默认输出 OpenAPI 3.0.3（Dify / Coze 扣子 / GPTs / n8n / FastGPT 直接导入零报错）
 *  - 传入 ?spec=3.1 输出 OpenAPI 3.1.0
 */

import { TOOLS_MANIFEST } from "./tools-manifest.mjs";

function toOpenApi30Schema(schema) {
  if (!schema || typeof schema !== "object") {
    return {};
  }
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "type" && Array.isArray(v)) {
      const nonNull = v.filter((t) => t !== "null");
      if (nonNull.length === 1) {
        out.type = nonNull[0];
        if (v.includes("null")) {
          out.nullable = true;
        }
      } else {
        out.type = nonNull;
      }
      continue;
    }
    if (k === "anyOf" && Array.isArray(v)) {
      out.anyOf = v.map(toOpenApi30Schema);
      continue;
    }
    if (k === "properties" && v && typeof v === "object") {
      const p = {};
      for (const [pk, pv] of Object.entries(v)) {
        p[pk] = toOpenApi30Schema(pv);
      }
      out.properties = p;
      continue;
    }
    if (k === "items") {
      out.items = toOpenApi30Schema(v);
      continue;
    }
    out[k] = v;
  }
  return out;
}

function convertPathsTo30(paths) {
  const out = {};
  for (const [p, methods] of Object.entries(paths)) {
    out[p] = {};
    for (const [m, op] of Object.entries(methods)) {
      const clone = { ...op };
      if (clone.requestBody?.content?.["application/json"]?.schema) {
        clone.requestBody = {
          ...clone.requestBody,
          content: {
            "application/json": {
              schema: toOpenApi30Schema(clone.requestBody.content["application/json"].schema),
            },
          },
        };
      }
      out[p][m] = clone;
    }
  }
  return out;
}

export function buildOpenApiSpec({ origin = "", specVersion = "3.0" } = {}) {
  const is31 = specVersion === "3.1";
  const serverUrl = origin || "http://127.0.0.1:4174";

  const paths = {
    "/api/ai/v1/health": {
      get: {
        operationId: "wb_health",
        summary: "桥接服务健康检查",
        description: "检查本地 AI 桥接服务是否在线、已连接多少个实时画布客户端。无需鉴权。",
        security: [],
        responses: { 200: { description: "桥接正常" } },
      },
    },
    "/api/ai/v1/generate": {
      post: {
        operationId: "wb_generate_pipeline",
        summary: "自然语言一键生成（图形/脑图/笔记）",
        description:
          "输入自然语言 prompt 与 kind（shapes/mermaid/mindmap/note/auto），服务端自动调用已配置的模型生成并写入白板（实时画布或离线文件）。传 apply=false 只返回预览包不写入。",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["prompt"],
                properties: {
                  prompt: { type: "string", description: "自然语言描述，如：画一个用户登录时序图 / 画一台台式电脑的线稿" },
                  kind: { type: "string", enum: ["auto", "shapes", "mermaid", "illustration", "mindmap", "note"], description: "默认 auto" },
                  channel: { type: "string", enum: ["auto", "mermaid", "skeleton", "illustration"], description: "illustration 为线稿插画通道（自由折线 + 无填充）" },
                  structure: { type: "string", enum: ["mindmap", "logic", "org"], description: "脑图结构" },
                  apply: { type: "boolean", description: "是否直接写入白板（默认 true），false 只返回预览" },
                  mode: { type: "string", description: "append / replace / newPage（脑图可用 new）" },
                  pageId: { type: "string" },
                  pageName: { type: "string" },
                  fileName: { type: "string", description: "离线模式下的云端文件名" },
                  docName: { type: "string", description: "离线模式下的文档名称（不存在则自动创建）" },
                  title: { type: "string", description: "笔记标题" },
                  folderTitle: { type: "string", description: "笔记分组名称" },
                  emoji: { type: "string" },
                  structure2: { type: "string", description: "" },
                  llm: {
                    type: "object",
                    description: "可选：临时覆盖模型配置",
                    properties: {
                      provider: { type: "string", enum: ["openai", "anthropic", "gemini", "cli"] },
                      baseUrl: { type: "string" },
                      model: { type: "string" },
                      apiKey: { type: "string" },
                      cliTool: { type: "string", enum: ["claude", "codex", "gemini", "ollama"] },
                    },
                  },
                },
              },
            },
          },
        },
        responses: {
          200: { description: "生成并写入成功（或预览包）", content: { "application/json": { schema: { type: "object" } } } },
          401: { description: "未提供或错误的 Bearer Token" },
        },
      },
    },
    "/api/ai/v1/llm/chat": {
      post: {
        operationId: "wb_llm_chat",
        summary: "模型对话代理（绕过浏览器 CORS 并保护 Key）",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["messages"],
                properties: {
                  provider: { type: "string", enum: ["openai", "anthropic", "gemini", "cli"] },
                  preset: { type: "string" },
                  baseUrl: { type: "string" },
                  model: { type: "string" },
                  apiKey: { type: "string", description: "可选；不传则用服务端环境变量 WB_AI_API_KEY" },
                  cliTool: { type: "string", enum: ["claude", "codex", "gemini", "ollama"] },
                  messages: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: { role: { type: "string" }, content: { type: "string" } },
                      required: ["role", "content"],
                    },
                  },
                  responseFormat: { type: "string", enum: ["text", "json_object"] },
                  temperature: { type: "number" },
                  maxTokens: { type: "number" },
                },
              },
            },
          },
        },
        responses: { 200: { description: "模型回复文本 { text, model, provider }" } },
      },
    },
    "/api/ai/v1/tools/{name}": {
      post: {
        operationId: "wb_invoke_tool",
        summary: "按名称调用任意白板工具（通用入口）",
        parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: false,
          content: { "application/json": { schema: { type: "object", additionalProperties: true } } },
        },
        responses: { 200: { description: "工具执行结果" } },
      },
    },
    "/api/ai/v1/document": {
      get: {
        operationId: "wb_get_document",
        summary: "获取当前文档元数据与页面列表",
        responses: { 200: { description: "文档概要" } },
      },
    },
  };

  for (const tool of TOOLS_MANIFEST) {
    if (!tool.http) {
      continue;
    }
    const fullPath = `/api/ai/v1${tool.http.path}`;
    const method = tool.http.method.toLowerCase();
    if (!paths[fullPath]) {
      paths[fullPath] = {};
    }
    const isGet = method === "get";
    const op = {
      operationId: tool.name,
      summary: tool.title,
      description: tool.description,
      responses: { 200: { description: "执行成功", content: { "application/json": { schema: { type: "object" } } } } },
    };
    if (isGet) {
      const props = tool.inputSchema.properties || {};
      op.parameters = Object.entries(props).map(([name, sch]) => ({
        name,
        in: "query",
        required: (tool.inputSchema.required || []).includes(name),
        description: sch.description || "",
        schema: typeof sch.type === "string" ? { type: sch.type, enum: sch.enum } : { type: "string" },
      }));
    } else {
      op.requestBody = {
        required: (tool.inputSchema.required || []).length > 0,
        content: { "application/json": { schema: tool.inputSchema } },
      };
    }
    // wb_generate 已映射到 /generate，保留 operationId 唯一性
    if (tool.name === "wb_generate") {
      continue; // /generate 上面已定义更完整的 wb_generate_pipeline
    }
    paths[fullPath][method] = op;
  }

  // 删除占位空属性
  if (paths["/api/ai/v1/generate"].post.requestBody.content["application/json"].schema.properties) {
    delete paths["/api/ai/v1/generate"].post.requestBody.content["application/json"].schema.properties.structure2;
  }

  const doc = {
    openapi: is31 ? "3.1.0" : "3.0.3",
    info: {
      title: "万象工坊 AI 接口",
      version: "1.0.0",
      description:
        "万象工坊（Excalidraw 深度定制）的 AI 桥接 REST API。可生成/修改白板图形、思维脑图与 Markdown 笔记。\n\n鉴权：除 /health 外均需请求头 `Authorization: Bearer <token>`（本机 token 自动生成在 WB_CLOUD_DIR/.wb-ai-bridge.json）。",
    },
    servers: [{ url: serverUrl }],
    tags: [{ name: "whiteboard-ai", description: "万象工坊 AI 工具" }],
    paths: is31 ? paths : convertPathsTo30(paths),
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "token" },
      },
    },
    security: [{ bearerAuth: [] }],
  };
  return doc;
}
