/** 2026-12-29：CSV匯出（選股表、觀察清單共用）。純函式，client/server都能用。 */

export type CsvValue = string | number | null | undefined;

export interface CsvData {
  headers: string[];
  rows: CsvValue[][];
}

/** 0開頭的純數字代號（例如0050）直接寫進CSV會被Excel當數字吃掉前面的0，寫成="0050"保留 */
export function csvTicker(ticker: string): string {
  return /^0\d+$/.test(ticker) ? `="${ticker}"` : ticker;
}

/** 四捨五入到指定小數位；沒有資料留空白，不寫0 */
export function csvNumber(v: number | null | undefined, digits = 2): number | null {
  return v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(digits));
}

function cell(v: CsvValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  // 文字以= + - @開頭時Excel會當公式執行，前面加'擋掉；csvTicker產生的="0050"是刻意的，放行
  const safe = /^[=+\-@\t\r]/.test(v) && !/^="0\d+"$/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** 開頭的BOM讓Excel用UTF-8開，不然中文是亂碼 */
export function toCsv({ headers, rows }: CsvData): string {
  return "\uFEFF" + [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
