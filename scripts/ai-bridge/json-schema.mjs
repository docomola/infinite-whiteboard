/**
 * 零依赖 JSON Schema 子集校验器（浏览器与 Node 共用）。
 * 支持：type / properties / required / additionalProperties / items /
 *       enum / const / anyOf / minimum / maximum / minLength / maxLength /
 *       minItems / maxItems / pattern
 * validateJsonSchema(schema, value) -> string[]（返回中文错误列表，空数组 = 通过）
 */

function typeOf(value) {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  return typeof value; // object / string / number / boolean
}

function matchesType(expected, value) {
  const actual = typeOf(value);
  if (expected === "integer") {
    return actual === "number" && Number.isInteger(value);
  }
  if (expected === "number") {
    return actual === "number" && Number.isFinite(value);
  }
  return actual === expected;
}

export function validateJsonSchema(schema, value, path = "$") {
  if (!schema || typeof schema !== "object") {
    return [];
  }
  const errors = [];

  if (Array.isArray(schema.anyOf)) {
    const ok = schema.anyOf.some((sub) => validateJsonSchema(sub, value, path).length === 0);
    if (!ok) {
      errors.push(`${path}: 不匹配任何允许的格式（anyOf）`);
    }
    return errors;
  }

  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${path}: 必须等于 ${JSON.stringify(schema.const)}`);
    return errors;
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((e) => e === value)) {
    errors.push(`${path}: 取值必须是 ${schema.enum.map((e) => JSON.stringify(e)).join(" / ")}`);
    return errors;
  }

  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(t, value))) {
      errors.push(`${path}: 类型应为 ${types.join(" 或 ")}，实际为 ${typeOf(value)}`);
      return errors;
    }
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      errors.push(`${path}: 字符串长度不能少于 ${schema.minLength}`);
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      errors.push(`${path}: 字符串长度不能超过 ${schema.maxLength}`);
    }
    if (typeof schema.pattern === "string") {
      try {
        if (!new RegExp(schema.pattern).test(value)) {
          errors.push(`${path}: 不符合格式要求 ${schema.pattern}`);
        }
      } catch {
        // ignore invalid pattern
      }
    }
  }

  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      errors.push(`${path}: 数值不能小于 ${schema.minimum}`);
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      errors.push(`${path}: 数值不能大于 ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      errors.push(`${path}: 至少需要 ${schema.minItems} 项`);
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      errors.push(`${path}: 最多允许 ${schema.maxItems} 项`);
    }
    if (schema.items) {
      value.forEach((item, index) => {
        errors.push(...validateJsonSchema(schema.items, item, `${path}[${index}]`));
      });
    }
  }

  if (typeOf(value) === "object") {
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const key of required) {
      if (value[key] === undefined || value[key] === null) {
        errors.push(`${path}.${key}: 缺少必填字段`);
      }
    }
    const props = schema.properties || {};
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in props)) {
          errors.push(`${path}.${key}: 不允许的字段`);
        }
      }
    } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
      for (const key of Object.keys(value)) {
        if (!(key in props)) {
          errors.push(...validateJsonSchema(schema.additionalProperties, value[key], `${path}.${key}`));
        }
      }
    }
    for (const [key, sub] of Object.entries(props)) {
      if (value[key] !== undefined) {
        errors.push(...validateJsonSchema(sub, value[key], `${path}.${key}`));
      }
    }
  }

  return errors;
}

/** 简易断言版：不合法时抛出带完整错误信息的 Error */
export function assertValidJsonSchema(schema, value, label = "参数") {
  const errors = validateJsonSchema(schema, value);
  if (errors.length) {
    const err = new Error(`${label}校验失败：${errors.slice(0, 8).join("；")}`);
    err.code = "INVALID_ARGUMENTS";
    err.details = errors;
    throw err;
  }
}
