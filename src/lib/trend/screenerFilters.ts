import type { SectorTrendItem } from "@/lib/trend/sectorTrendsQuery";

/**
 * 2026-12-29：台股選股表的自訂篩選／排序（純函式，client/server都能用——只import型別，
 * 不會把Prisma打進client bundle，見SectorTrendsBoard.tsx開頭的說明）。
 *
 * 篩選條件啟用時，該欄位沒有資料的股票會被排除（例如沒有PE的虧損股在「估值」篩選下不會出現），
 * 因為「不知道」不等於「符合條件」；排序時沒有資料的排最後。
 */

/** 20日均成交值門檻，單位百萬元 */
export const TURNOVER_OPTIONS = [
  { value: 0, label: "不限" },
  { value: 10, label: "≥ 1千萬" },
  { value: 50, label: "≥ 5千萬" },
  { value: 100, label: "≥ 1億" },
  { value: 500, label: "≥ 5億" },
] as const;

export type RevenueFilter = "all" | "accelerating" | "notDecelerating";
export const REVENUE_OPTIONS: { value: RevenueFilter; label: string }[] = [
  { value: "all", label: "不限" },
  { value: "accelerating", label: "加速或創新高" },
  { value: "notDecelerating", label: "排除減速" },
];

export type ValuationFilter = "all" | "cheaperHalf" | "cheapestQuartile";
export const VALUATION_OPTIONS: { value: ValuationFilter; label: string }[] = [
  { value: "all", label: "不限" },
  { value: "cheaperHalf", label: "族群內較便宜的一半" },
  { value: "cheapestQuartile", label: "族群內最便宜25%" },
];

export type CostFilter = "all" | "nearTrust5" | "nearTrust10" | "aboveBoth";
export const COST_OPTIONS: { value: CostFilter; label: string }[] = [
  { value: "all", label: "不限" },
  { value: "nearTrust5", label: "距投信成本 ±5% 內" },
  { value: "nearTrust10", label: "距投信成本 ±10% 內" },
  { value: "aboveBoth", label: "站上外資與投信成本" },
];

export type AttentionFilter = "all" | "reported" | "reportedBullish" | "callPositive" | "callTurnedPositive";
export const ATTENTION_OPTIONS: { value: AttentionFilter; label: string }[] = [
  { value: "all", label: "不限" },
  { value: "reported", label: "近30天法人報告有提" },
  { value: "reportedBullish", label: "法人報告偏多" },
  { value: "callPositive", label: "法說會正面" },
  { value: "callTurnedPositive", label: "法說會轉為正面" },
];

export type SortKey = "coreScore" | "turnover" | "revenueYoy3" | "pePercentile" | "trustCostDistance" | "todayChange" | "reportCount";
export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "coreScore", label: "綜合分數（高→低）" },
  { value: "turnover", label: "日均成交值（高→低）" },
  { value: "revenueYoy3", label: "近3月營收年增（高→低）" },
  { value: "pePercentile", label: "族群內PE百分位（便宜→貴）" },
  { value: "trustCostDistance", label: "距投信成本（近→遠）" },
  { value: "todayChange", label: "今日漲跌（高→低）" },
  { value: "reportCount", label: "法人報告提及（多→少）" },
];

export interface ScreenerFilters {
  minTurnoverMillions: number;
  revenue: RevenueFilter;
  valuation: ValuationFilter;
  cost: CostFilter;
  attention: AttentionFilter;
  sort: SortKey;
}

export const DEFAULT_SCREENER_FILTERS: ScreenerFilters = {
  minTurnoverMillions: 0,
  revenue: "all",
  valuation: "all",
  cost: "all",
  attention: "all",
  sort: "coreScore",
};

export function isDefaultFilters(f: ScreenerFilters): boolean {
  return (
    f.minTurnoverMillions === 0 && f.revenue === "all" && f.valuation === "all" && f.cost === "all" && f.attention === "all" && f.sort === "coreScore"
  );
}

/** 收盤價距投信成本%，正＝在成本之上 */
export function trustCostDistancePct(item: Pick<SectorTrendItem, "priceNow" | "trustCostBasis">): number | null {
  if (item.trustCostBasis === null || item.trustCostBasis <= 0) return null;
  return ((item.priceNow - item.trustCostBasis) / item.trustCostBasis) * 100;
}

function passes(item: SectorTrendItem, f: ScreenerFilters): boolean {
  if (f.minTurnoverMillions > 0 && (item.avgTurnover20dMillions === null || item.avgTurnover20dMillions < f.minTurnoverMillions)) {
    return false;
  }

  const m = item.revenueMomentum;
  if (f.revenue === "accelerating" && !(m && (m.accelerating || m.allTimeHigh))) return false;
  if (f.revenue === "notDecelerating" && (!m || m.decelerating)) return false;

  const pct = item.pePeerPercentile;
  if (f.valuation === "cheaperHalf" && (pct === null || pct > 50)) return false;
  if (f.valuation === "cheapestQuartile" && (pct === null || pct > 25)) return false;

  if (f.cost !== "all") {
    if (f.cost === "aboveBoth") {
      if (item.trustCostBasis === null || item.foreignCostBasis === null) return false;
      if (item.priceNow < item.trustCostBasis || item.priceNow < item.foreignCostBasis) return false;
    } else {
      const d = trustCostDistancePct(item);
      const band = f.cost === "nearTrust5" ? 5 : 10;
      if (d === null || Math.abs(d) > band) return false;
    }
  }

  const a = item.attention;
  if (f.attention === "reported" && !a?.reports) return false;
  if (f.attention === "reportedBullish" && !(a?.reports && a.reports.bullish > a.reports.bearish)) return false;
  if (f.attention === "callPositive" && a?.earnings?.signal !== "positive") return false;
  if (f.attention === "callTurnedPositive" && !a?.earnings?.turnedPositive) return false;
  return true;
}

/** 回傳排序用的數值，越大越前面；null排最後 */
function sortValue(item: SectorTrendItem, key: SortKey): number | null {
  switch (key) {
    case "coreScore":
      return item.coreScore;
    case "turnover":
      return item.avgTurnover20dMillions;
    case "revenueYoy3":
      return item.revenueMomentum?.yoy3Pct ?? null;
    case "pePercentile":
      return item.pePeerPercentile === null ? null : -item.pePeerPercentile;
    case "trustCostDistance": {
      const d = trustCostDistancePct(item);
      return d === null ? null : -Math.abs(d);
    }
    case "todayChange":
      return item.todayChangePct;
    case "reportCount":
      return item.attention?.reports?.count ?? null;
  }
}

export function applyScreenerFilters(items: SectorTrendItem[], f: ScreenerFilters): SectorTrendItem[] {
  const filtered = items.filter((item) => passes(item, f));
  return filtered
    .map((item) => ({ item, v: sortValue(item, f.sort) }))
    .sort((a, b) => {
      if (a.v === null && b.v === null) return 0;
      if (a.v === null) return 1;
      if (b.v === null) return -1;
      return b.v - a.v;
    })
    .map((x) => x.item);
}
