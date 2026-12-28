import "server-only";
import { prisma } from "@/lib/prisma";
import { computeVolatilityStats, type RevenueMomentumBadge } from "@/lib/trend/sectorTrendsQuery";
import { listTrackedPositions, type TrackedPosition } from "@/lib/trend/tw/positionTracking";
import { TRACK_RECORD_EXIT_RULE, exitSignalLabel } from "@/lib/trend/tw/trackRecordMeta";
import {
  buildMonitorEvents,
  reportRowToInput,
  type MonitorEvent,
  type MonitorReportInput,
  type PositionExitAlert,
} from "./monitorEvents";

/**
 * 2026-12-29：每日監控中心（/watchlist）的資料。原本個人追蹤分散在三個地方——觀察清單（只有
 * 收盤價）、/trade-log、績效驗證頁的「我的進場追蹤」——這裡把觀察清單＋持倉合在一起，每檔
 * 附上今天的訊號狀態，再從每日異動報告挑出跟這些股票有關的事件。
 *
 * ⚠️原本queryWatchlist.ts的收盤價取自daily_trend_signals，但那張表只有「當天有戰術分類」才寫
 * 一筆，沒訊號的股票價格會停在好幾天前。這裡改用tw_daily_price（每個交易日都有）。
 */

const TACTICAL_LABEL: Record<string, { label: string; side: "long" | "short" }> = {
  trustTurnBuy: { label: "投信轉買", side: "long" },
  combinedBuy: { label: "投信外資合買", side: "long" },
  buyDip: { label: "逢低布局", side: "long" },
  trustTurnSell: { label: "投信轉賣", side: "short" },
  combinedSell: { label: "投信外資合賣", side: "short" },
};

export interface MonitorRow {
  stockId: number;
  ticker: string;
  companyName: string;
  note: string | null;
  inWatchlist: boolean;
  isPosition: boolean;
  close: number | null;
  closeDate: string | null;
  todayChangePct: number | null;
  /** 今天的戰術分類；null＝今天沒有分類 */
  signal: { label: string; side: "long" | "short"; reason: string | null; streakDays: number | null } | null;
  bottomPattern: { label: string; confirmed: boolean } | null;
  trustCostDistancePct: number | null;
  foreignCostDistancePct: number | null;
  priceStatus: "aboveResistance" | "belowSupport" | "withinRange" | null;
  revenueMomentum: RevenueMomentumBadge | null;
  avgTurnover20dMillions: number | null;
  sparkline: number[] | null;
}

export interface MonitorData {
  reportDate: string | null;
  /** 加權指數最新一筆的日期＝最新已收盤交易日，用來判斷異動報告是不是最新的 */
  latestTradeDate: string | null;
  events: MonitorEvent[];
  rows: MonitorRow[];
  positions: TrackedPosition[];
}

function toDateString(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function distancePct(price: number | null, cost: number | null): number | null {
  if (price === null || cost === null || cost <= 0) return null;
  return Math.round(((price - cost) / cost) * 1000) / 10;
}

/** 持倉裡已經觸發出場規則、但交易紀錄還沒平倉的部位 */
export function positionExitAlerts(positions: TrackedPosition[]): PositionExitAlert[] {
  return positions
    .filter((p) => p.evaluation.exit !== null)
    .map((p) => {
      const exit = p.evaluation.exit!;
      let exitLabel = exitSignalLabel(exit.signal, TRACK_RECORD_EXIT_RULE);
      if (exit.signal === "stopLoss" && TRACK_RECORD_EXIT_RULE.stopLossPct === null) exitLabel = "觸及停損價";
      if (exit.signal === "takeProfit" && p.entrySignal !== "bottomPattern") exitLabel = "觸及停利價";
      return {
        ticker: p.ticker,
        companyName: p.companyName,
        exitLabel,
        timing: exit.timing,
        signalDate: exit.signalDate,
        fillDate: exit.fillDate,
        fillPrice: exit.price,
        returnPct: p.evaluation.returnPct,
      };
    });
}

export async function loadLatestReport(): Promise<{ reportDate: string; input: MonitorReportInput } | null> {
  const row = await prisma.twDailyMarketReport.findFirst({ orderBy: { reportDate: "desc" } });
  if (!row) return null;
  return { reportDate: toDateString(row.reportDate), input: reportRowToInput(row) };
}

/** 推播跟頁面共用：某使用者今天的事件 */
export async function collectUserEvents(
  userId: number,
  report: { input: MonitorReportInput } | null,
  latestTradeDate: string | null
): Promise<{ events: MonitorEvent[]; positions: TrackedPosition[]; watchlistTickers: string[] }> {
  const [watchlist, positions] = await Promise.all([
    prisma.userWatchlistItem.findMany({ where: { userId, stock: { market: "TW" } }, select: { stock: { select: { ticker: true } } } }),
    listTrackedPositions(userId),
  ]);
  const watchlistTickers = watchlist.map((w) => w.stock.ticker);
  const positionTickers = new Set(positions.map((p) => p.ticker));
  const tracked = new Set([...watchlistTickers, ...positionTickers]);
  const events = buildMonitorEvents(report?.input ?? null, tracked, positionTickers, positionExitAlerts(positions), latestTradeDate);
  return { events, positions, watchlistTickers };
}

export async function loadLatestTradeDate(): Promise<string | null> {
  const row = await prisma.twDailyPrice.findFirst({
    where: { stock: { market: "TW", ticker: "TAIEX" } },
    orderBy: { tradeDate: "desc" },
    select: { tradeDate: true },
  });
  return row ? toDateString(row.tradeDate) : null;
}

export async function getMonitorData(userId: number): Promise<MonitorData> {
  const [report, latestTradeDate] = await Promise.all([loadLatestReport(), loadLatestTradeDate()]);
  const [{ events, positions }, watchlistItems] = await Promise.all([
    collectUserEvents(userId, report, latestTradeDate),
    prisma.userWatchlistItem.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      include: { stock: { select: { id: true, ticker: true, companyName: true, market: true } } },
    }),
  ]);

  // 觀察清單＋持倉（持倉不一定有加觀察），用stockId去重
  const positionTickers = new Set(positions.map((p) => p.ticker));
  const positionStocks = await prisma.stock.findMany({
    where: { market: "TW", ticker: { in: [...positionTickers] } },
    select: { id: true, ticker: true, companyName: true },
  });
  const base = new Map<number, { ticker: string; companyName: string; note: string | null; inWatchlist: boolean }>();
  for (const w of watchlistItems) {
    base.set(w.stock.id, { ticker: w.stock.ticker, companyName: w.stock.companyName, note: w.note, inWatchlist: true });
  }
  for (const s of positionStocks) {
    if (!base.has(s.id)) base.set(s.id, { ticker: s.ticker, companyName: s.companyName, note: null, inWatchlist: false });
  }
  const stockIds = [...base.keys()];
  if (stockIds.length === 0) return { reportDate: report?.reportDate ?? null, latestTradeDate, events, rows: [], positions };

  const [latestPrices, latestSignals] = await Promise.all([
    prisma.twDailyPrice.findMany({
      where: { stockId: { in: stockIds } },
      orderBy: [{ stockId: "asc" }, { tradeDate: "desc" }],
      distinct: ["stockId"],
      select: { stockId: true, tradeDate: true, close: true },
    }),
    prisma.dailyTrendSignal.findMany({
      where: { stockId: { in: stockIds } },
      orderBy: [{ stockId: "asc" }, { tradeDate: "desc" }],
      distinct: ["stockId"],
      select: {
        stockId: true,
        tradeDate: true,
        status: true,
        triggerReason: true,
        reversalPointDate: true,
        bottomPatternType: true,
        bottomPatternStage: true,
      },
    }),
  ]);
  const priceById = new Map(latestPrices.map((p) => [p.stockId, p]));
  const signalById = new Map(latestSignals.map((s) => [s.stockId, s]));

  // 只有「最新一筆訊號就是最新交易日」才算今天有分類——daily_trend_signals沒訊號的日子不寫，
  // 最新一筆可能是好幾天前的舊分類
  const stats = await computeVolatilityStats(
    stockIds.map((id) => {
      const sig = signalById.get(id);
      const px = priceById.get(id);
      const current = sig && px && sig.tradeDate.getTime() === px.tradeDate.getTime();
      return { stockId: id, reversalPointDate: current ? sig.reversalPointDate : null };
    })
  );

  const rows: MonitorRow[] = stockIds.map((id) => {
    const b = base.get(id)!;
    const px = priceById.get(id);
    const sig = signalById.get(id);
    const st = stats.get(id);
    const close = px ? Number(px.close) : null;
    const current = sig && px && sig.tradeDate.getTime() === px.tradeDate.getTime();
    const tactical = current ? TACTICAL_LABEL[sig.status] : undefined;
    return {
      stockId: id,
      ticker: b.ticker,
      companyName: b.companyName,
      note: b.note,
      inWatchlist: b.inWatchlist,
      isPosition: positionTickers.has(b.ticker),
      close,
      closeDate: px ? toDateString(px.tradeDate) : null,
      todayChangePct: st?.todayChangePct ?? null,
      signal: tactical
        ? { label: tactical.label, side: tactical.side, reason: sig!.triggerReason, streakDays: st?.signalStreakTradingDays ?? null }
        : null,
      bottomPattern:
        current && sig.bottomPatternType && sig.bottomPatternStage
          ? { label: sig.bottomPatternType === "headShoulders" ? "頭肩底" : "N字底", confirmed: sig.bottomPatternStage === "confirmed" }
          : null,
      trustCostDistancePct: distancePct(close, st?.trustCostBasis ?? null),
      foreignCostDistancePct: distancePct(close, st?.foreignCostBasis ?? null),
      priceStatus: st?.priceStatus ?? null,
      revenueMomentum: st?.revenueMomentum ?? null,
      avgTurnover20dMillions: st?.avgTurnover20dMillions ?? null,
      sparkline: st?.sparkline ?? null,
    };
  });

  // 持倉在前，再來是今天有訊號的，其餘照加入順序
  rows.sort((a, b) => Number(b.isPosition) - Number(a.isPosition) || Number(b.signal !== null) - Number(a.signal !== null));

  return { reportDate: report?.reportDate ?? null, latestTradeDate, events, rows, positions };
}
