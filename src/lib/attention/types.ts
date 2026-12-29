/** 2026-12-29：個股的「法人關注」摘要（法人報告提及＋法說會訊號）。型別獨立一檔，client元件可以直接import */
export interface StockAttention {
  /** 近REPORT_WINDOW_DAYS天被幾篇法人報告點名，null＝沒有 */
  reports: { count: number; bullish: number; bearish: number; latestDate: string; latestTitle: string } | null;
  /** 近EARNINGS_WINDOW_DAYS天最新一場已解析的法說會，null＝沒有 */
  earnings: { date: string; signal: "positive" | "neutral" | "negative"; turnedPositive: boolean } | null;
}

export const REPORT_WINDOW_DAYS = 30;
/** 一季開一次，留一點緩衝 */
export const EARNINGS_WINDOW_DAYS = 100;
