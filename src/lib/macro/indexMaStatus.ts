import { prisma } from "@/lib/prisma";
import { sma } from "@/lib/trend/indicators";
import type { Market } from "@/generated/prisma/enums";

/**
 * 2026-10-27：總經頁「大盤均線位置」——台股上市/上櫃指數看週線/月線/季線/半年線（5/20/60/120日，
 * 台股慣用說法），美股三大指數看50/100/200日線。每條均線回答四件事：站上還是跌破、離多遠、
 * 均線本身往上還是往下彎、最近一次穿越是哪天。
 *
 * 資料：TAIEX/TPEX/SPX/IXIC/DJI都是tw_daily_price裡的合成股票（美股三個來自FRED，只有收盤價）。
 */

export interface MaDefinition {
  period: number;
  /** 例如「季線」「200日線」 */
  label: string;
}

export const TW_MA_DEFINITIONS: MaDefinition[] = [
  { period: 5, label: "週線" },
  { period: 20, label: "月線" },
  { period: 60, label: "季線" },
  { period: 120, label: "半年線" },
];

export const US_MA_DEFINITIONS: MaDefinition[] = [
  { period: 50, label: "50日線" },
  { period: 100, label: "100日線" },
  { period: 200, label: "200日線" },
];

/** 均線斜率：今天的均線值 vs N個交易日前 */
const SLOPE_LOOKBACK = 5;
/** 斜率在±這個%以內算走平 */
const FLAT_SLOPE_PCT = 0.1;
/** 圖表顯示最近這麼多個交易日（約一年） */
const CHART_DAYS = 250;
/** 往回找最近一次穿越最多看這麼多天 */
const CROSS_LOOKBACK = 250;

export interface MaLineStatus {
  period: number;
  label: string;
  value: number;
  /** 收盤價距離均線%，正=在均線之上 */
  distancePct: number;
  above: boolean;
  slope: "up" | "down" | "flat";
  slopePct: number;
  /** 最近一次收盤價穿越這條均線的日期與方向；回看期間內都沒穿越是null */
  lastCross: { date: string; direction: "up" | "down"; tradingDaysAgo: number } | null;
}

export interface IndexMaStatus {
  ticker: string;
  label: string;
  latestDate: string;
  close: number;
  /** 單日漲跌% */
  changePct: number | null;
  lines: MaLineStatus[];
  /** 收盤>短均>…>長均＝多頭排列；全部反過來＝空頭排列 */
  alignment: "bullish" | "bearish" | "mixed";
  chart: {
    dates: string[];
    closes: number[];
    /** 跟lines同順序，每條均線在圖表區間內的值 */
    ma: (number | null)[][];
  };
}

function detectLastCross(closes: number[], ma: (number | null)[], dates: string[]): MaLineStatus["lastCross"] {
  const last = closes.length - 1;
  for (let i = last; i > Math.max(0, last - CROSS_LOOKBACK); i--) {
    const prevMa = ma[i - 1];
    const curMa = ma[i];
    if (prevMa === null || curMa === null) return null;
    const wasAbove = closes[i - 1] > prevMa;
    const isAbove = closes[i] > curMa;
    if (wasAbove !== isAbove) {
      return { date: dates[i], direction: isAbove ? "up" : "down", tradingDaysAgo: last - i };
    }
  }
  return null;
}

export async function computeIndexMaStatus(
  ticker: string,
  label: string,
  market: Market,
  definitions: MaDefinition[]
): Promise<IndexMaStatus | null> {
  const stock = await prisma.stock.findUnique({ where: { market_ticker: { market, ticker } }, select: { id: true } });
  if (!stock) return null;

  const longest = Math.max(...definitions.map((d) => d.period));
  // 最長均線 + 圖表區間 + 穿越回看 + 斜率回看，抓寬一點的緩衝（日曆天≈交易天×1.5）
  const neededTradingDays = longest + Math.max(CHART_DAYS, CROSS_LOOKBACK) + SLOPE_LOOKBACK + 10;
  const rows = await prisma.twDailyPrice.findMany({
    where: { stockId: stock.id },
    orderBy: { tradeDate: "desc" },
    take: neededTradingDays,
    select: { tradeDate: true, close: true },
  });
  rows.reverse();
  const bars = rows.map((r) => ({ date: r.tradeDate.toISOString().slice(0, 10), close: Number(r.close) })).filter((b) => b.close > 0);
  if (bars.length < longest + SLOPE_LOOKBACK + 1) return null;

  const dates = bars.map((b) => b.date);
  const closes = bars.map((b) => b.close);
  const last = closes.length - 1;
  const close = closes[last];

  const maSeries = definitions.map((d) => sma(closes, d.period));
  const lines: MaLineStatus[] = definitions.map((d, k) => {
    const series = maSeries[k];
    const value = series[last] as number;
    const prior = series[last - SLOPE_LOOKBACK];
    const slopePct = prior ? ((value - prior) / prior) * 100 : 0;
    return {
      period: d.period,
      label: d.label,
      value,
      distancePct: ((close - value) / value) * 100,
      above: close > value,
      slope: slopePct > FLAT_SLOPE_PCT ? "up" : slopePct < -FLAT_SLOPE_PCT ? "down" : "flat",
      slopePct,
      lastCross: detectLastCross(closes, series, dates),
    };
  });

  // 由短到長：收盤 > MA短 > … > MA長
  const chain = [close, ...lines.map((l) => l.value)];
  const descending = chain.every((v, i) => i === 0 || chain[i - 1] > v);
  const ascending = chain.every((v, i) => i === 0 || chain[i - 1] < v);

  const chartFrom = Math.max(0, closes.length - CHART_DAYS);
  return {
    ticker,
    label,
    latestDate: dates[last],
    close,
    changePct: last > 0 ? ((close - closes[last - 1]) / closes[last - 1]) * 100 : null,
    lines,
    alignment: descending ? "bullish" : ascending ? "bearish" : "mixed",
    chart: {
      dates: dates.slice(chartFrom),
      closes: closes.slice(chartFrom),
      ma: maSeries.map((s) => s.slice(chartFrom).map((v) => (v === null ? null : Math.round(v * 100) / 100))),
    },
  };
}
