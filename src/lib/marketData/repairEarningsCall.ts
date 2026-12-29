/**
 * 2026-12-29：修復法說會LLM解析的欄位外漏。模型偶爾把後面欄位的內容連同標籤一起寫進前一個欄位，例如
 * outlookSummary =「…成長。</outlookSummary> <parameter name="riskSummary">匯率風險…」，真正的riskSummary
 * 只填「-」「placeholder」。strict模式只保證型別，擋不住這種「內容本身含標籤」的字串。
 *
 * 純函式：把外漏的內容放回正確欄位、去掉標籤、清掉佔位字。新解析的結果跟DB舊資料共用。
 */

export const EARNINGS_TEXT_FIELDS = [
  "profitGrowthSummary",
  "outlookSummary",
  "riskSummary",
  "moatSummary",
  "marketShareSummary",
  "customerSummary",
  "catalystSummary",
] as const;
type TextField = (typeof EARNINGS_TEXT_FIELDS)[number];
type Signal = "positive" | "neutral" | "negative";

export type EarningsFields = Record<TextField, string | null> & { signal: Signal | null };

const FIELD_NAMES = [...EARNINGS_TEXT_FIELDS, "signal"].join("|");
/** 只認自己的欄位標籤，簡報內文正常出現的「<」（例如「毛利率<20%」）不受影響 */
const OPEN = `<(?:parameter\\s+name="(${FIELD_NAMES})"|(${FIELD_NAMES}))>`;
const ANY_TAG = new RegExp(`</?(?:parameter(?:\\s+name="[^"]*")?|invoke|${FIELD_NAMES})>`);
const PLACEHOLDER = /^["'\s]*(?:placeholder|null|none|n\/a|x|同上|[-—.…\s]*)["'\s]*$/i;

/** DB查詢用：這些字串出現就可能是壞資料 */
export const LEAK_MARKERS = ["</", "<parameter", "placeholder"];
export const PLACEHOLDER_VALUES = ["-", "x", "同上", "N/A", "null", ""];

/** 這三個欄位在UI一定會顯示，沒內容時用跟system prompt一致的說法 */
const EMPTY_TEXT: Partial<Record<TextField, string>> = {
  profitGrowthSummary: "簡報未提供明確獲利數字",
  outlookSummary: "簡報未提供明確展望",
  riskSummary: "簡報未提及具體風險因素",
};

const clean = (v: string | null): string | null => (v === null || PLACEHOLDER.test(v.trim()) ? null : v.trim());

export function repairEarningsFields(input: EarningsFields): EarningsFields {
  const own = {} as Record<TextField, string | null>;
  const leaked: Partial<Record<string, string>> = {};

  for (const field of EARNINGS_TEXT_FIELDS) {
    const raw = input[field] ?? null;
    const cut = raw?.search(ANY_TAG) ?? -1;
    if (raw === null || cut === -1) {
      own[field] = clean(raw);
      continue;
    }
    own[field] = clean(raw.slice(0, cut));
    for (const m of raw.slice(cut).matchAll(new RegExp(`${OPEN}([\\s\\S]*?)(?=</?(?:parameter|invoke|${FIELD_NAMES})|$)`, "g"))) {
      const value = clean(m[3]);
      if (value) leaked[m[1] ?? m[2]] ??= value;
    }
  }

  const out = {} as EarningsFields;
  for (const field of EARNINGS_TEXT_FIELDS) out[field] = own[field] ?? leaked[field] ?? EMPTY_TEXT[field] ?? null;
  // 有外漏時，模型真正的判斷是外漏的那個，獨立欄位可能只是補滿格式
  const s = leaked.signal;
  out.signal = s === "positive" || s === "neutral" || s === "negative" ? s : input.signal;
  return out;
}
