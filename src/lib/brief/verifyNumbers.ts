/**
 * 2026-12-29：AI簡報的數字核對（純函式）。模型輸出的每個數字，都要能在餵給它的facts裡找到
 * （允許四捨五入到較少的小數位、允許去掉正負號）。找不到的回傳清單，generateBrief.ts會要求
 * 模型重寫一次，還是對不上就把簡報標成unverified。
 *
 * 0~10的整數一律放行——「3檔」「前2名」這類計數很常見，要求每個計數都出現在facts裡會誤判太多。
 */

const NUMBER_RE = /\d[\d,]*(?:\.\d+)?/g;
const FREE_INTEGER_MAX = 10;

function collect(value: unknown, out: number[]): void {
  if (typeof value === "number" && Number.isFinite(value)) {
    out.push(value);
  } else if (typeof value === "string") {
    for (const m of value.match(NUMBER_RE) ?? []) out.push(Number(m.replace(/,/g, "")));
  } else if (Array.isArray(value)) {
    for (const v of value) collect(v, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) collect(v, out);
  }
}

export function factNumbers(facts: unknown): number[] {
  const out: number[] = [];
  collect(facts, out);
  return out;
}

function decimalsOf(token: string): number {
  const dot = token.indexOf(".");
  return dot === -1 ? 0 : token.length - dot - 1;
}

function matches(value: number, decimals: number, facts: number[]): boolean {
  const scale = 10 ** decimals;
  for (const f of facts) {
    const a = Math.abs(f);
    if (Math.abs(Math.round(a * scale) / scale - value) < 1e-9) return true;
    if (Math.abs(a - value) < 1e-9) return true;
  }
  return false;
}

/** 回傳模型輸出裡「facts找不到」的數字字串（去重） */
export function findUnverifiedNumbers(texts: string[], facts: unknown): string[] {
  const pool = factNumbers(facts);
  const bad = new Set<string>();
  for (const text of texts) {
    for (const token of text.match(NUMBER_RE) ?? []) {
      const value = Number(token.replace(/,/g, ""));
      if (!Number.isFinite(value)) continue;
      if (Number.isInteger(value) && value <= FREE_INTEGER_MAX && decimalsOf(token) === 0) continue;
      if (!matches(value, decimalsOf(token), pool)) bad.add(token);
    }
  }
  return [...bad];
}
