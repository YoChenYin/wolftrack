import { prisma } from "@/lib/prisma";
import { getDataGoKrServiceKey } from "@/lib/marketData/dataGoKrClient";

/**
 * 2026-10-27：總經頁「韓股槓桿水位」。槓桿水位看兩個數字：
 * - 信用融資（신용거래융자）餘額本身：散戶借錢買股的總金額，近期增減代表槓桿在加還是在退
 * - 融資餘額 / 上市市值：排除「股價漲了、融資金額自然跟著變大」的效果，跨時間比較才公平
 * 用「融資/市值」在可取得歷史中的百分位判斷水位高低。KOSDAQ散戶比重高，比例本來就比KOSPI高，
 * 兩個市場分開看。
 */

/** 百分位用最近這麼多年的歷史 */
const PERCENTILE_YEARS = 5;
/** 圖表顯示最近這麼多個交易日（約兩年） */
const CHART_DAYS = 500;

export type LeverageLevel = "overheated" | "high" | "normal" | "low";

export interface KrMarketLeverage {
  market: "KOSPI" | "KOSDAQ";
  /** 融資餘額（兆韓元） */
  marginTrillionWon: number;
  /** 融資餘額 / 上市市值（%） */
  ratioPct: number | null;
  /** ratioPct在近5年（或可取得歷史）中的百分位，0~100 */
  ratioPercentile: number | null;
  /** 融資餘額近5/20個交易日增減% */
  change5dPct: number | null;
  change20dPct: number | null;
  indexClose: number | null;
  indexChange20dPct: number | null;
}

export interface KrLeverageView {
  status: "noKey" | "noData" | "ok";
  latestDate: string | null;
  historyFrom: string | null;
  markets: KrMarketLeverage[];
  /** 兩市場合計融資/合計市值的水位 */
  level: LeverageLevel | null;
  combinedRatioPct: number | null;
  combinedPercentile: number | null;
  chart: {
    dates: string[];
    /** 合計融資餘額（兆韓元） */
    marginTotal: (number | null)[];
    kospiClose: (number | null)[];
    combinedRatioPct: (number | null)[];
  };
}

function levelOf(percentile: number): LeverageLevel {
  if (percentile >= 90) return "overheated";
  if (percentile >= 70) return "high";
  if (percentile <= 20) return "low";
  return "normal";
}

function percentileOf(values: number[], value: number): number {
  if (values.length === 0) return 50;
  const below = values.filter((v) => v < value).length;
  const equal = values.filter((v) => v === value).length;
  return ((below + equal / 2) / values.length) * 100;
}

function changePct(series: (number | null)[], lookback: number): number | null {
  const last = series.length - 1;
  const cur = series[last];
  const prev = series[last - lookback];
  if (cur === null || cur === undefined || prev === null || prev === undefined || prev === 0) return null;
  return ((cur - prev) / prev) * 100;
}

const toTrillion = (won: bigint | null) => (won === null ? null : Number(won) / 1e12);

export async function computeKrLeverage(): Promise<KrLeverageView> {
  const empty = { latestDate: null, historyFrom: null, markets: [], level: null, combinedRatioPct: null, combinedPercentile: null, chart: { dates: [], marginTotal: [], kospiClose: [], combinedRatioPct: [] } };

  const rows = await prisma.krMarketDaily.findMany({ where: { marginKospi: { not: null } }, orderBy: { tradeDate: "asc" } });
  if (rows.length === 0) return { status: getDataGoKrServiceKey() ? "noData" : "noKey", ...empty };

  const dates = rows.map((r) => r.tradeDate.toISOString().slice(0, 10));
  const last = rows.length - 1;
  const cutoff = new Date(rows[last].tradeDate);
  cutoff.setFullYear(cutoff.getFullYear() - PERCENTILE_YEARS);
  const windowStart = rows.findIndex((r) => r.tradeDate >= cutoff);

  const ratio = (margin: bigint | null, cap: bigint | null) => (margin === null || cap === null || cap === BigInt(0) ? null : (Number(margin) / Number(cap)) * 100);

  function marketView(market: "KOSPI" | "KOSDAQ"): KrMarketLeverage {
    const margins = rows.map((r) => toTrillion(market === "KOSPI" ? r.marginKospi : r.marginKosdaq));
    const ratios = rows.map((r) => (market === "KOSPI" ? ratio(r.marginKospi, r.kospiMarketCap) : ratio(r.marginKosdaq, r.kosdaqMarketCap)));
    const closes = rows.map((r) => {
      const c = market === "KOSPI" ? r.kospiClose : r.kosdaqClose;
      return c === null ? null : Number(c);
    });
    const latestRatio = ratios[last];
    const history = ratios.slice(windowStart).filter((v): v is number => v !== null);
    return {
      market,
      marginTrillionWon: margins[last] ?? 0,
      ratioPct: latestRatio,
      ratioPercentile: latestRatio === null ? null : percentileOf(history, latestRatio),
      change5dPct: changePct(margins, 5),
      change20dPct: changePct(margins, 20),
      indexClose: closes[last],
      indexChange20dPct: changePct(closes, 20),
    };
  }

  const combinedRatios = rows.map((r) => {
    if (r.marginKospi === null || r.marginKosdaq === null || r.kospiMarketCap === null || r.kosdaqMarketCap === null) return null;
    return ratio(r.marginKospi + r.marginKosdaq, r.kospiMarketCap + r.kosdaqMarketCap);
  });
  const combinedLatest = combinedRatios[last];
  const combinedPercentile =
    combinedLatest === null ? null : percentileOf(combinedRatios.slice(windowStart).filter((v): v is number => v !== null), combinedLatest);

  const chartFrom = Math.max(0, rows.length - CHART_DAYS);
  const round = (v: number | null, digits: number) => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
  return {
    status: "ok",
    latestDate: dates[last],
    historyFrom: dates[windowStart] ?? dates[0],
    markets: [marketView("KOSPI"), marketView("KOSDAQ")],
    level: combinedPercentile === null ? null : levelOf(combinedPercentile),
    combinedRatioPct: combinedLatest,
    combinedPercentile,
    chart: {
      dates: dates.slice(chartFrom),
      marginTotal: rows.slice(chartFrom).map((r) => round(r.marginKospi !== null && r.marginKosdaq !== null ? toTrillion(r.marginKospi + r.marginKosdaq) : null, 3)),
      kospiClose: rows.slice(chartFrom).map((r) => (r.kospiClose === null ? null : Number(r.kospiClose))),
      combinedRatioPct: combinedRatios.slice(chartFrom).map((v) => round(v, 4)),
    },
  };
}
