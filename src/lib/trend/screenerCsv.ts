import type { SectorTrendItem } from "@/lib/trend/sectorTrendsQuery";
import { trustCostDistancePct } from "@/lib/trend/screenerFilters";
import { csvNumber, csvTicker, type CsvData } from "@/lib/csv";
import { stripCompanySuffix } from "@/lib/formatCompanyName";

const CALL_TONE = { positive: "正面", neutral: "中性", negative: "負面" };

/** 選股表匯出：目前分類、套用篩選排序後的全部股票（不只畫面上的前30檔） */
export function screenerCsv(items: SectorTrendItem[], category: string, asOfDate: string | null): CsvData {
  return {
    headers: [
      "資料日期", "分類", "代號", "名稱", "產業", "收盤", "今日漲跌%", "綜合分數", "連續天數", "觸發原因",
      "20日均成交值(百萬)", "投信買賣超(張)", "外資投信買賣超(張)", "外資成本", "投信成本", "距投信成本%",
      "近60日支撐", "近60日壓力", "PE", "族群內PE百分位", "比較族群", "營收月份", "近3月營收年增%", "近12月營收年增%",
      "近30天法人報告篇數", "報告偏多", "報告偏空", "最近法說會", "法說會語氣",
    ],
    rows: items.map((i) => [
      asOfDate, category, csvTicker(i.ticker), stripCompanySuffix(i.companyName), i.sector.nameZh ?? i.sector.name,
      csvNumber(i.priceNow), csvNumber(i.todayChangePct), csvNumber(i.coreScore), i.signalStreakTradingDays, i.triggerReason,
      csvNumber(i.avgTurnover20dMillions, 1), csvNumber(i.trustNetBuyLots, 0), csvNumber(i.netBuySellLots, 0),
      csvNumber(i.foreignCostBasis), csvNumber(i.trustCostBasis), csvNumber(trustCostDistancePct(i), 1),
      csvNumber(i.support), csvNumber(i.resistance), csvNumber(i.pe), csvNumber(i.pePeerPercentile, 0), i.pePeerGroup,
      i.revenueMomentum?.month ?? null, csvNumber(i.revenueMomentum?.yoy3Pct, 1), csvNumber(i.revenueMomentum?.yoy12Pct, 1),
      i.attention?.reports?.count ?? null, i.attention?.reports?.bullish ?? null, i.attention?.reports?.bearish ?? null,
      i.attention?.earnings?.date ?? null, i.attention?.earnings ? CALL_TONE[i.attention.earnings.signal] : null,
    ]),
  };
}
