export function validateJsonSchema(
  schema: Record<string, any> | undefined | null,
  value: unknown,
  path?: string,
): string[];

export function assertValidJsonSchema(
  schema: Record<string, any> | undefined | null,
  value: unknown,
  label?: string,
): void;
