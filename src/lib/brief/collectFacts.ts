import "server-only";
import { prisma } from "@/lib/prisma";
import { fetchSectorTrendsGrouped, type SectorTrendItem, type TacticalStatus } from "@/lib/trend/sectorTrendsQuery";
import { getCurrentMarketRegime, getRegimeBacktestStats } from "@/lib/trend/tw/marketRegime";
import { computeIndexMaStatus, TW_MA_DEFINITIONS, US_MA_DEFINITIONS, type IndexMaStatus } from "@/lib/macro/indexMaStatus";
import { computeKrLeverage } from "@/lib/macro/krLeverage";
import { computeThemeHeatmap } from "@/lib/valuation/computeThemeHeatmap";
import { classifyThemeMomentum, type ThemeMomentumBucket } from "@/lib/valuation/themeMomentum";
import { findIndustryThemesForTicker } from "@/lib/valuation/groupConfig";
import { getMonitorData, loadLatestReport, type MonitorData } from "@/lib/monitor/queryMonitor";
import { TRACK_RECORD_EXIT_RULE } from "@/lib/trend/tw/trackRecordMeta";
import { trustCostDistancePct } from "@/lib/trend/screenerFilters";
import { computePortfolioExposure, type PositionContext } from "./portfolio";

/**
 * 2026-12-29：AI每日簡報的「事實」。所有數字都在這裡由程式算好、四捨五入，模型只能引用這裡出現
 * 過的數字（generateBrief.ts會核對）。分成全市場（每天算一次、所有人共用）跟個人（持倉、觀察清單）。
 */

const r1 = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n * 10) / 10);
const r2 = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n * 100) / 100);

const STATUS_LABEL: Partial<Record<TacticalStatus, string>> = {
  trustTurnBuy: "投信轉買",
  combinedBuy: "投信外資合買",
  buyDip: "逢低布局",
  bottomPattern: "底部出現",
  trustTurnSell: "投信轉賣",
  combinedSell: "投信外資合賣",
};
const LONG: TacticalStatus[] = ["trustTurnBuy", "combinedBuy", "buyDip", "bottomPattern"];
const SHORT: TacticalStatus[] = ["trustTurnSell", "combinedSell"];
const BUCKET_LABEL: Record<ThemeMomentumBucket, string> = { leading: "強勢籌碼集中", accumulating: "悄悄進場中", outflowing: "資金流出" };

/** 新訊號要列名，流動性至少要這麼多（百萬元）——基金買不進去的不值得佔簡報版面 */
const PICK_MIN_TURNOVER_MILLIONS = 50;
const MAX_PICKS = 8;
const MAX_THEMES_PER_BUCKET = 4;

function revenueTag(item: Pick<SectorTrendItem, "revenueMomentum">): string | null {
  const m = item.revenueMomentum;
  if (!m) return null;
  if (m.allTimeHigh) return "營收創新高";
  if (m.accelerating) return "營收加速";
  if (m.sameMonthHigh) return "營收同期新高";
  if (m.decelerating) return "營收減速";
  return null;
}

function summarizeIndex(s: IndexMaStatus | null) {
  if (!s) return null;
  return {
    name: s.label,
    close: r2(s.close),
    changePct: r2(s.changePct),
    alignment: s.alignment === "bullish" ? "多頭排列" : s.alignment === "bearish" ? "空頭排列" : "均線糾結",
    lines: s.lines.map((l) => ({
      ma: l.label,
      distancePct: r1(l.distancePct),
      recentCross: l.lastCross && l.lastCross.tradingDaysAgo <= 5 ? `${l.lastCross.tradingDaysAgo}個交易日前${l.lastCross.direction === "up" ? "站上" : "跌破"}` : null,
    })),
  };
}

export async function collectMarketFacts() {
  const [regime, regimePrev, regimeStats, report, grouped, heatmap, twIdx, tpexIdx, spx, ixic, kr] = await Promise.all([
    getCurrentMarketRegime(0),
    getCurrentMarketRegime(1),
    getRegimeBacktestStats(),
    loadLatestReport(),
    fetchSectorTrendsGrouped({ market: "TW" }),
    computeThemeHeatmap(),
    computeIndexMaStatus("TAIEX", "加權指數", "TW", TW_MA_DEFINITIONS),
    computeIndexMaStatus("TPEX", "櫃買指數", "TW", TW_MA_DEFINITIONS),
    computeIndexMaStatus("SPX", "S&P 500", "US", US_MA_DEFINITIONS),
    computeIndexMaStatus("IXIC", "那斯達克", "US", US_MA_DEFINITIONS),
    computeKrLeverage().catch(() => null),
  ]);

  // 今天新進分類的股票（異動報告的categoryTransitions），只挑流動性夠的多方訊號
  const newToday = new Map<string, TacticalStatus>();
  for (const t of report?.input.categoryTransitions ?? []) {
    if (t.toCategory && t.toCategory !== t.fromCategory) newToday.set(t.ticker, t.toCategory);
  }
  for (const p of report?.input.bottomPatternTransitions ?? []) {
    if (p.toStage && p.fromStage !== p.toStage) newToday.set(p.ticker, "bottomPattern");
  }

  const bull = regime?.bull ?? null;
  const signals = [...LONG, ...SHORT].map((status) => {
    const items = grouped.groups[status] ?? [];
    const stats = regimeStats[status];
    const side = bull === null ? null : bull ? stats?.bull : stats?.bear;
    return {
      category: STATUS_LABEL[status]!,
      side: LONG.includes(status) ? "多方" : "法人賣超（僅供參考，歷史上之後股價平均仍上漲）",
      total: items.length,
      newToday: items.filter((i) => newToday.get(i.ticker) === status).length,
      historyInCurrentRegime: side
        ? {
            horizonDays: 20,
            avgReturnPct: r1(side.avgReturnPct),
            winRatePct: r1(side.winRatePct),
            excessReturnPct: r1(side.excessReturnPct),
            sampleSize: side.sampleSize,
            reliable: side.reliable,
          }
        : null,
    };
  });

  const picks = LONG.flatMap((status) =>
    (grouped.groups[status] ?? [])
      .filter((i) => newToday.get(i.ticker) === status && (i.avgTurnover20dMillions ?? 0) >= PICK_MIN_TURNOVER_MILLIONS)
      .map((i) => ({ i, status }))
  )
    .sort((a, b) => b.i.coreScore - a.i.coreScore)
    .slice(0, MAX_PICKS)
    .map(({ i, status }) => ({
      ticker: i.ticker,
      name: i.companyName,
      category: STATUS_LABEL[status],
      close: r2(i.priceNow),
      todayChangePct: r1(i.todayChangePct),
      avgTurnoverYi: r1((i.avgTurnover20dMillions ?? 0) / 100),
      revenue: revenueTag(i),
      pePeerPercentile: i.pePeerPercentile !== null ? Math.round(i.pePeerPercentile) : null,
      peerGroup: i.pePeerGroup,
      trustCostDistancePct: r1(trustCostDistancePct(i)),
      reason: i.triggerReason,
    }));

  const themes: Record<string, { theme: string; return5dPct: number | null; concentration5dPct: number | null }[]> = {};
  for (const bucket of ["leading", "accumulating", "outflowing"] as ThemeMomentumBucket[]) {
    themes[BUCKET_LABEL[bucket]] = heatmap
      .filter((c) => classifyThemeMomentum(c) === bucket)
      .sort((a, b) => Math.abs(b.concentration5d ?? 0) - Math.abs(a.concentration5d ?? 0))
      .slice(0, MAX_THEMES_PER_BUCKET)
      .map((c) => ({ theme: c.themeName, return5dPct: r1(c.return5d), concentration5dPct: r1(c.concentration5d) }));
  }

  return {
    tradeDate: regime?.asOfDate ?? report?.reportDate ?? null,
    regime: regime
      ? {
          state: regime.bull ? "多頭（加權指數在200日線之上）" : "空頭（加權指數在200日線之下）",
          taiexClose: r2(regime.close),
          taiexChangePct: r2(regime.changePct),
          distanceTo200dPct: r1(regime.distancePct),
          ma200SlopePct20d: r1(regime.ma200SlopePct),
          changedToday: regimePrev ? regimePrev.bull !== regime.bull : false,
        }
      : null,
    indexes: { taiwan: [summarizeIndex(twIdx), summarizeIndex(tpexIdx)].filter(Boolean), us: [summarizeIndex(spx), summarizeIndex(ixic)].filter(Boolean) },
    koreaLeverage:
      kr && kr.status === "ok"
        ? {
            level: { overheated: "過熱（近5年前10%）", high: "偏高（前30%）", normal: "正常", low: "偏低（後20%）" }[kr.level ?? "normal"],
            percentile: r1(kr.combinedPercentile),
          }
        : null,
    themes,
    signals,
    newLongSignalPicks: picks,
    pickRule: `只列今天新出現的多方訊號、20日均成交值至少${PICK_MIN_TURNOVER_MILLIONS / 100}億，依綜合分數取前${MAX_PICKS}檔`,
  };
}

export type MarketFacts = Awaited<ReturnType<typeof collectMarketFacts>>;

/** preloaded：頁面已經查過getMonitorData時傳進來，避免重查 */
export async function collectUserFacts(userId: number, preloaded?: MonitorData) {
  const [user, monitor] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { totalCapital: true } }),
    preloaded ? Promise.resolve(preloaded) : getMonitorData(userId),
  ]);

  const tickers = monitor.rows.map((r) => r.ticker);
  const sectors = await prisma.stock.findMany({
    where: { market: "TW", ticker: { in: tickers } },
    select: { ticker: true, sector: { select: { sectorNameZh: true, sectorName: true } } },
  });
  const sectorByTicker = new Map(sectors.map((s) => [s.ticker, s.sector.sectorNameZh ?? s.sector.sectorName]));
  const rowByTicker = new Map(monitor.rows.map((r) => [r.ticker, r]));

  const context = new Map<string, PositionContext>();
  for (const r of monitor.rows) {
    context.set(r.ticker, {
      group: findIndustryThemesForTicker(r.ticker)[0]?.theme_name ?? sectorByTicker.get(r.ticker) ?? "其他",
      trustCostDistancePct: r.trustCostDistancePct,
      priceStatus: r.priceStatus,
      shortSignalToday: r.signal?.side === "short",
    });
  }
  const exposure = computePortfolioExposure(monitor.positions, user?.totalCapital ? Number(user.totalCapital) : null, context);
  const rule = TRACK_RECORD_EXIT_RULE;

  const positions = monitor.positions.map((p) => {
    const row = rowByTicker.get(p.ticker);
    const ex = exposure.positions.find((e) => e.ticker === p.ticker)!;
    const ev = p.evaluation;
    const exit = ev.exit;
    return {
      ticker: p.ticker,
      name: p.companyName,
      group: ex.group,
      entryDate: p.entryDate,
      entryPrice: r2(p.entryPrice),
      shares: p.quantity,
      close: r2(ev.latestClose),
      returnPct: ex.returnPct,
      heldTradingDays: ev.heldDays,
      weightPct: ex.weightPct,
      trailingStopActive: ev.trailingActive,
      trailingMa: ev.trailingActive ? r2(ev.trailingMaValue) : null,
      distanceToTrailingMaPct:
        ev.trailingActive && ev.trailingMaValue && ev.latestClose ? r1(((ev.latestClose - ev.trailingMaValue) / ev.trailingMaValue) * 100) : null,
      exitRule: exit
        ? {
            triggered: true,
            signalDate: exit.signalDate,
            timing: exit.fillDate ? `已於${exit.fillDate}依規則出場` : "規則為下一個交易日開盤出場",
            fillPrice: r2(exit.price),
          }
        : { triggered: false },
      trustCostDistancePct: row?.trustCostDistancePct ?? null,
      foreignCostDistancePct: row?.foreignCostDistancePct ?? null,
      signalToday: row?.signal?.label ?? null,
      revenue: row?.revenueMomentum ? revenueTag({ revenueMomentum: row.revenueMomentum }) : null,
      flags: ex.flags,
      allowedActions: ex.allowedActions,
    };
  });

  const positionTickers = new Set(positions.map((p) => p.ticker));
  const watchlist = monitor.rows
    .filter((r) => !positionTickers.has(r.ticker) && (r.signal || r.bottomPattern || r.priceStatus === "belowSupport" || r.priceStatus === "aboveResistance"))
    .map((r) => ({
      ticker: r.ticker,
      name: r.companyName,
      close: r2(r.close),
      todayChangePct: r1(r.todayChangePct),
      signalToday: r.signal?.label ?? null,
      bottomPattern: r.bottomPattern ? `${r.bottomPattern.label}${r.bottomPattern.confirmed ? "突破確認" : "接近突破"}` : null,
      trustCostDistancePct: r.trustCostDistancePct,
      revenue: r.revenueMomentum ? revenueTag({ revenueMomentum: r.revenueMomentum }) : null,
    }));

  return {
    portfolio: {
      totalCapital: exposure.totalCapital,
      investedValue: exposure.investedValue,
      investedPct: exposure.investedPct,
      cashPct: exposure.cashPct,
      groups: exposure.groups,
      concentratedGroups: exposure.concentratedGroups,
      capitalMissing: exposure.totalCapital === null,
    },
    positions,
    watchlistHighlights: watchlist,
    todayEvents: monitor.events.filter((e) => e.fresh).map((e) => `${e.name}（${e.ticker}）：${e.text}`),
    exitRuleDescription: `持有期間最高收盤獲利達${rule.trailingActivatePct}%後啟動移動停利，收盤跌破${rule.trailingMa}日均線，下一個交易日開盤出場；底部型態進場的部位盤中觸及量測目標價停利；最長持有${rule.maxHoldingDays}個交易日。不設固定停損（回測顯示停損拉低報酬）。`,
  };
}

export type UserFacts = Awaited<ReturnType<typeof collectUserFacts>>;
