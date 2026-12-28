import type {
  BottomPatternTransitionEvent,
  BreakoutEvent,
  CategoryTransition,
  CostBasisCrossoverEvent,
} from "@/lib/trend/tw/dailyMarketDiff";
import type { TacticalStatus } from "@/lib/trend/sectorTrendsQuery";

/**
 * 2026-12-29：每日監控中心（/watchlist）跟每日推播共用的「今天我追蹤的股票發生了什麼」。
 * 純函式：輸入是每日異動報告（tw_daily_market_report，日更後自動產生）裡的事實，加上使用者
 * 持倉的出場判斷，輸出排好序的事件清單。頁面跟推播用同一份，推播說的跟打開頁面看到的一定一致。
 *
 * 用語規則沿用每日異動報告：只描述客觀狀態變化，不寫「建議買進／賣出」。持倉的出場提醒
 * 例外——那是使用者自己選擇採用的績效驗證出場規則，說的是「規則觸發了」，不是我們的建議。
 */

/** positive/negative照台股紅漲綠跌；alert＝持倉出場提醒，跟漲跌方向無關（獲利出場也是alert） */
export type MonitorEventTone = "positive" | "negative" | "neutral" | "alert";

export interface MonitorEvent {
  ticker: string;
  name: string;
  /** 持倉相關事件排最前面、推播也優先放 */
  isPosition: boolean;
  tone: MonitorEventTone;
  /** 一行中文描述，推播body直接用 */
  text: string;
  /** 排序用：數字越小越重要 */
  priority: number;
  /** 今天才發生的事件——推播只送fresh的；持倉出場提醒在使用者到交易紀錄平倉前會每天出現在頁面上，
   * 但只在觸發當天推播一次，不會天天推 */
  fresh: boolean;
}

/** 戰術分類的中文名，跟TACTICAL_STATUS_META的title一致（那份檔案import了lucide圖示，這裡只要字） */
const STATUS_LABEL: Partial<Record<TacticalStatus, string>> = {
  trustTurnBuy: "投信轉買",
  combinedBuy: "投信外資合買",
  buyDip: "逢低布局",
  bottomPattern: "底部出現",
  trustTurnSell: "投信轉賣",
  combinedSell: "投信外資合賣",
};
const SELL_SIDE = new Set<string>(["trustTurnSell", "combinedSell"]);

function label(status: TacticalStatus | null): string {
  return status ? STATUS_LABEL[status] ?? status : "";
}

function price(p: number): string {
  return p.toFixed(2);
}

export interface PositionExitAlert {
  ticker: string;
  companyName: string;
  /** 例如「移動停利」「觸及停利價」 */
  exitLabel: string;
  timing: "filled" | "nextOpen";
  signalDate: string;
  /** 已經成交的日期（盤中觸價當天，或隔天開盤）；還沒成交是null */
  fillDate: string | null;
  fillPrice: number | null;
  returnPct: number | null;
}

export interface MonitorReportInput {
  categoryTransitions: CategoryTransition[];
  breakouts: BreakoutEvent[];
  costBasisCrossovers: CostBasisCrossoverEvent[];
  bottomPatternTransitions: BottomPatternTransitionEvent[];
}

export function buildMonitorEvents(
  report: MonitorReportInput | null,
  trackedTickers: Set<string>,
  positionTickers: Set<string>,
  positionExits: PositionExitAlert[],
  /** 最新交易日，判斷持倉出場提醒是不是今天才觸發 */
  latestTradeDate: string | null
): MonitorEvent[] {
  const events: MonitorEvent[] = [];
  const isPos = (t: string) => positionTickers.has(t);

  for (const a of positionExits) {
    const ret = a.returnPct !== null ? `，報酬 ${a.returnPct > 0 ? "+" : ""}${a.returnPct.toFixed(1)}%` : "";
    const md = (d: string) => d.slice(5).replace("-", "/");
    const text =
      a.fillDate !== null
        ? `${md(a.signalDate)} 觸發出場規則（${a.exitLabel}），規則於 ${md(a.fillDate)} 以 ${a.fillPrice?.toFixed(2) ?? "—"} 出場${ret}；交易紀錄尚未平倉`
        : `觸發出場規則（${a.exitLabel}），規則為明日開盤出場${ret}`;
    events.push({
      ticker: a.ticker,
      name: a.companyName,
      isPosition: true,
      tone: "alert",
      text,
      priority: 0,
      fresh: latestTradeDate !== null && (a.signalDate === latestTradeDate || a.fillDate === latestTradeDate),
    });
  }

  if (report) {
    for (const t of report.categoryTransitions) {
      if (!trackedTickers.has(t.ticker)) continue;
      let text: string;
      let tone: MonitorEventTone;
      if (t.fromCategory === null && t.toCategory) {
        text = `新進「${label(t.toCategory)}」，收盤 ${price(t.price)}`;
        tone = SELL_SIDE.has(t.toCategory) ? "negative" : "positive";
      } else if (t.toCategory === null && t.fromCategory) {
        text = `移出「${label(t.fromCategory)}」，收盤 ${price(t.price)}`;
        tone = "neutral";
      } else {
        text = `由「${label(t.fromCategory)}」轉為「${label(t.toCategory)}」，收盤 ${price(t.price)}`;
        tone = t.toCategory && SELL_SIDE.has(t.toCategory) ? "negative" : "positive";
      }
      events.push({ ticker: t.ticker, name: t.name, isPosition: isPos(t.ticker), tone, text, priority: 1, fresh: true });
    }

    for (const b of report.breakouts) {
      if (!trackedTickers.has(b.ticker)) continue;
      const up = b.direction === "aboveResistance";
      events.push({
        ticker: b.ticker,
        name: b.name,
        isPosition: isPos(b.ticker),
        tone: up ? "positive" : "negative",
        text: up ? `站上近60日壓力 ${price(b.level)}，收盤 ${price(b.price)}` : `跌破近60日支撐 ${price(b.level)}，收盤 ${price(b.price)}`,
        priority: 2,
        fresh: true,
      });
    }

    for (const c of report.costBasisCrossovers) {
      if (!trackedTickers.has(c.ticker)) continue;
      const who = c.who === "foreign" ? "外資" : "投信";
      const above = c.direction === "priceAboveCost";
      events.push({
        ticker: c.ticker,
        name: c.name,
        isPosition: isPos(c.ticker),
        tone: above ? "positive" : "negative",
        text: `${above ? "站上" : "跌破"}${who}成本 ${price(c.costBasis)}，收盤 ${price(c.price)}`,
        priority: 3,
        fresh: true,
      });
    }

    for (const p of report.bottomPatternTransitions) {
      if (!trackedTickers.has(p.ticker)) continue;
      const pattern = p.patternType === "headShoulders" ? "頭肩底" : "N字底";
      let text: string;
      let tone: MonitorEventTone = "positive";
      if (p.toStage === null) {
        text = `${pattern}型態失效`;
        tone = "neutral";
      } else if (p.toStage === "confirmed") {
        text = `${pattern}突破確認，收盤 ${price(p.price)}`;
      } else {
        text = `${pattern}接近突破，收盤 ${price(p.price)}`;
      }
      events.push({ ticker: p.ticker, name: p.name, isPosition: isPos(p.ticker), tone, text, priority: 2, fresh: true });
    }
  }

  return events.sort(
    (a, b) => Number(b.isPosition) - Number(a.isPosition) || a.priority - b.priority || a.ticker.localeCompare(b.ticker)
  );
}

/** tw_daily_market_report的JSON欄位讀回來時沒有型別保證（舊資料可能缺欄位），統一在這裡轉 */
export function reportRowToInput(row: {
  categoryTransitions: unknown;
  breakouts: unknown;
  costBasisCrossovers: unknown;
  bottomPatternTransitions: unknown;
}): MonitorReportInput {
  const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  return {
    categoryTransitions: arr<CategoryTransition>(row.categoryTransitions),
    breakouts: arr<BreakoutEvent>(row.breakouts),
    costBasisCrossovers: arr<CostBasisCrossoverEvent>(row.costBasisCrossovers),
    bottomPatternTransitions: arr<BottomPatternTransitionEvent>(row.bottomPatternTransitions),
  };
}
