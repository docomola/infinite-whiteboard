export interface JsonSchema {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  enum?: unknown[];
  anyOf?: JsonSchema[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  [key: string]: unknown;
}

export interface AiToolMeta {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  mutating: boolean;
  dangerous?: boolean;
  requiresLive?: boolean;
  http?: { method: string; path: string };
}

export const SKELETON_ELEMENT_SCHEMA: JsonSchema;
export const TOOLS_MANIFEST: AiToolMeta[];
export function toMcpToolDescriptors(): {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}[];
export function getToolMeta(name: string): AiToolMeta | null;
