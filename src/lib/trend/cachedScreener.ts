import { cachedMarketQuery } from "@/lib/cache/marketCache";
import { queryMarketFocus } from "@/lib/attention/queryMarketFocus";
import { fetchSectorTrendsGrouped } from "./sectorTrendsQuery";
import { getBacktestBadgeStats } from "./tw/backtestSummary";
import { getCurrentMarketRegime, getRegimeBacktestStats } from "./tw/marketRegime";

/** 選股頁用的快取版查詢（見marketCache.ts）。回傳的物件是共用的，不要就地修改 */
const TEN_MINUTES = 10 * 60_000;

export function getScreenerData(options: Parameters<typeof fetchSectorTrendsGrouped>[0]) {
  const key = JSON.stringify(["screener", options.market, options.sectorCode ?? "all", options.themeCode ?? "all", options.limit ?? null]);
  return cachedMarketQuery(key, TEN_MINUTES, () => fetchSectorTrendsGrouped(options));
}

export const getScreenerBadgeStats = () => cachedMarketQuery("badgeStats", TEN_MINUTES, getBacktestBadgeStats);
/** 法人報告頁的「法人在看什麼」 */
export const getMarketFocus = () => cachedMarketQuery("marketFocus", TEN_MINUTES, queryMarketFocus);
export const getScreenerRegime = () => cachedMarketQuery("regime", TEN_MINUTES, () => getCurrentMarketRegime());
export const getScreenerRegimeStats = () => cachedMarketQuery("regimeStats", TEN_MINUTES, getRegimeBacktestStats);
