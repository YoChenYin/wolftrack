import { prisma } from "@/lib/prisma";
import { round2, MIN_SAMPLE_SIZE_FOR_UI } from "./backtestSummary";
import type { TacticalStatus } from "@/lib/trend/sectorTrendsQuery";

/**
 * 2026-12-29：選股表的「大盤環境」——回測穩健度檢查（scripts/backtest-robustness.ts）發現訊號
 * 報酬很依賴多頭環境，但選股表原本完全看不到大盤現在是多頭還是空頭。這裡用同一個定義
 * （加權指數收盤 vs 200日均線）回答兩件事：
 * 1. 現在是哪一種環境（getCurrentMarketRegime）
 * 2. 每個訊號在多頭／空頭時各自的歷史表現（getRegimeBacktestStats），讓使用者看的是
 *    「跟現在同一種環境下的歷史數字」，不是被多頭樣本灌水的全期平均
 */

const MA_PERIOD = 200;
/** 均線斜率：今天的200日線 vs 20個交易日前 */
const SLOPE_LOOKBACK = 20;

export interface MarketRegime {
  asOfDate: string;
  close: number;
  ma200: number;
  /** 收盤距離200日線%，正＝在線上 */
  distancePct: number;
  bull: boolean;
  /** 200日線近20個交易日的變化%，判斷均線本身是上彎還是下彎 */
  ma200SlopePct: number;
  /** 當天加權指數漲跌% */
  changePct: number;
}

/** offsetDays：往前推幾個交易日（0＝最新一天，1＝前一個交易日），AI簡報用來判斷大盤環境是不是今天才改變 */
export async function getCurrentMarketRegime(offsetDays = 0): Promise<MarketRegime | null> {
  const taiex = await prisma.stock.findFirst({ where: { market: "TW", ticker: "TAIEX" }, select: { id: true } });
  if (!taiex) return null;

  const need = MA_PERIOD + SLOPE_LOOKBACK + 1;
  const all = await prisma.twDailyPrice.findMany({
    where: { stockId: taiex.id },
    orderBy: { tradeDate: "desc" },
    take: need + offsetDays,
    select: { tradeDate: true, close: true },
  });
  const rows = all.slice(offsetDays);
  if (rows.length < need) return null;

  const closes = rows.map((r) => Number(r.close)); // 由新到舊
  const avg = (from: number) => closes.slice(from, from + MA_PERIOD).reduce((a, b) => a + b, 0) / MA_PERIOD;
  const ma200 = avg(0);
  const ma200Earlier = avg(SLOPE_LOOKBACK);
  const close = closes[0];

  return {
    asOfDate: rows[0].tradeDate.toISOString().slice(0, 10),
    close,
    ma200: round2(ma200),
    distancePct: round2(((close - ma200) / ma200) * 100),
    bull: close > ma200,
    ma200SlopePct: round2(((ma200 - ma200Earlier) / ma200Earlier) * 100),
    changePct: round2(((close - closes[1]) / closes[1]) * 100),
  };
}

export interface RegimeSideStats {
  sampleSize: number;
  avgReturnPct: number | null;
  winRatePct: number | null;
  underperformRatePct: number | null;
  excessReturnPct: number | null;
  /** 樣本數夠不夠當結論看（跟選股表badge同一個門檻MIN_SAMPLE_SIZE_FOR_UI） */
  reliable: boolean;
}

export interface RegimeBacktestStats {
  bull: RegimeSideStats | null;
  bear: RegimeSideStats | null;
}

type Row = {
  category: string;
  bull: boolean;
  sample_size: bigint;
  win_rate_pct: number | null;
  underperform_rate_pct: number | null;
  avg_return_pct: number | null;
  avg_taiex_return_pct: number | null;
};

/** 回測分類→選股表分類：頭肩底/N字底在選股表是同一個「底部出現」tab，要合併算 */
const CATEGORY_TO_STATUS: Record<string, TacticalStatus> = {
  trustTurnBuy: "trustTurnBuy",
  combinedBuy: "combinedBuy",
  trustTurnSell: "trustTurnSell",
  combinedSell: "combinedSell",
  headShoulders: "bottomPattern",
  nShape: "bottomPattern",
};

/**
 * 每個訊號分類×大盤多空頭的20日表現。只用一條SQL GROUP BY，不把幾十萬筆事件撈進Node。
 * 訊號日如果加權指數還不滿200天歷史（rn<200）就不歸類，直接排除。
 */
export async function getRegimeBacktestStats(): Promise<Partial<Record<TacticalStatus, RegimeBacktestStats>>> {
  const taiex = await prisma.stock.findFirst({ where: { market: "TW", ticker: "TAIEX" }, select: { id: true } });
  if (!taiex) return {};

  const rows = await prisma.$queryRawUnsafe<Row[]>(
    `
    WITH taiex AS (
      SELECT trade_date, close,
             AVG(close) OVER (ORDER BY trade_date ROWS BETWEEN ${MA_PERIOD - 1} PRECEDING AND CURRENT ROW) AS ma200,
             ROW_NUMBER() OVER (ORDER BY trade_date) AS rn
      FROM tw_daily_price WHERE stock_id = $1
    ),
    ev AS (
      SELECT CASE WHEN e.category::text IN ('headShoulders', 'nShape') THEN 'bottomPattern' ELSE e.category::text END AS category,
             (t.close > t.ma200) AS bull,
             e.return_20d, e.taiex_return_20d
      FROM tw_signal_backtest_events e
      JOIN stocks s ON s.id = e.stock_id
      JOIN taiex t ON t.trade_date = e.signal_date AND t.rn >= ${MA_PERIOD}
      WHERE s.industry IS DISTINCT FROM 'ETF'
    )
    SELECT category, bull,
      COUNT(*) FILTER (WHERE return_20d IS NOT NULL) AS sample_size,
      (COUNT(*) FILTER (WHERE return_20d > 0))::float * 100.0 / NULLIF(COUNT(*) FILTER (WHERE return_20d IS NOT NULL), 0) AS win_rate_pct,
      (COUNT(*) FILTER (WHERE return_20d < taiex_return_20d))::float * 100.0
        / NULLIF(COUNT(*) FILTER (WHERE return_20d IS NOT NULL AND taiex_return_20d IS NOT NULL), 0) AS underperform_rate_pct,
      AVG(return_20d)::float AS avg_return_pct,
      AVG(taiex_return_20d)::float AS avg_taiex_return_pct
    FROM ev
    GROUP BY category, bull`,
    taiex.id
  );

  const result: Partial<Record<TacticalStatus, RegimeBacktestStats>> = {};
  for (const row of rows) {
    const status = CATEGORY_TO_STATUS[row.category] ?? (row.category as TacticalStatus);
    if (!Object.values(CATEGORY_TO_STATUS).includes(status)) continue;
    const sampleSize = Number(row.sample_size);
    const side: RegimeSideStats = {
      sampleSize,
      avgReturnPct: row.avg_return_pct !== null ? round2(row.avg_return_pct) : null,
      winRatePct: row.win_rate_pct !== null ? round2(row.win_rate_pct) : null,
      underperformRatePct: row.underperform_rate_pct !== null ? round2(row.underperform_rate_pct) : null,
      excessReturnPct:
        row.avg_return_pct !== null && row.avg_taiex_return_pct !== null ? round2(row.avg_return_pct - row.avg_taiex_return_pct) : null,
      reliable: sampleSize >= MIN_SAMPLE_SIZE_FOR_UI,
    };
    const entry = (result[status] ??= { bull: null, bear: null });
    if (row.bull) entry.bull = side;
    else entry.bear = side;
  }
  return result;
}
