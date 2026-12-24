import type Anthropic from "@anthropic-ai/sdk";

/**
 * 2026-12-24：三個LLM解析功能（YouTube逐字稿/法人報告/法說會）的tool改用strict模式。
 * 實測Sonnet 5跟Haiku 5.5在9份原文裡各有1次回傳的tool input格式壞掉（陣列變成一整段字串、
 * 欄位整個漏掉），strict: true由API保證回傳內容完全符合schema。
 *
 * strict模式規定每個object都要寫additionalProperties: false，也不支援maxItems這類陣列限制；
 * 這裡統一遞迴補上/拿掉，不用每個schema手動維護。陣列筆數上限請寫在description裡讓模型遵守。
 */
const UNSUPPORTED_KEYS = ["maxItems", "minItems", "minLength", "maxLength", "minimum", "maximum", "multipleOf"];

export function toStrictSchema<T>(schema: T): T {
  if (Array.isArray(schema)) return schema.map(toStrictSchema) as T;
  if (schema === null || typeof schema !== "object") return schema;

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED_KEYS.includes(key)) continue;
    out[key] = toStrictSchema(value);
  }
  if (out.type === "object" || (Array.isArray(out.type) && out.type.includes("object"))) {
    out.additionalProperties = false;
  }
  return out as T;
}

/** 把tool定義轉成strict模式：開strict: true、schema補上additionalProperties: false */
export function strictTools(tools: Anthropic.Tool[]): Anthropic.Tool[] {
  return tools.map((tool) => ({ ...tool, strict: true, input_schema: toStrictSchema(tool.input_schema) }));
}
