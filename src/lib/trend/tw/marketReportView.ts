import type {
  BottomPatternTransitionEvent,
  BreakoutEvent,
  CategoryStreak,
  CategoryTransition,
  CostBasisCrossoverEvent,
} from "./dailyMarketDiff";

/**
 * 2026-12-29：全市場今日異動頁（/tw/report）的資料整理。純函式：把tw_daily_market_report的
 * JSON欄位分成「偏多／偏空／其他」三欄，頁面只負責畫。
 *
 * 用語規則沿用每日異動報告：只描述客觀狀態變化，不寫建議、不預測。
 * JSON欄位沒有schema強制，舊報告可能缺欄位或缺price，這裡統一容錯。
 */

export interface ReportRow {
  key: string;
  ticker: string;
  name: string;
  detail: string;
  /** hover看的補充說明（觸發原因、型態細節） */
  note: string | null;
  price: number | null;
}

export interface ReportSection {
  id: "transitions" | "breakouts" | "costBasis" | "bottomPattern" | "streaks";
  up: { label: string; rows: ReportRow[] };
  down: { label: string; rows: ReportRow[] };
  /** 沒有多空方向的事件（移出分類、型態失效）；null＝這類事件沒有這一欄 */
  other: { label: string; rows: ReportRow[] } | null;
}

const CATEGORY_LABEL: Record<string, string> = {
  trustTurnBuy: "投信轉買",
  combinedBuy: "投信外資合買",
  buyDip: "逢低布局",
  bottomPattern: "底部出現",
  trustTurnSell: "投信轉賣",
  combinedSell: "投信外資合賣",
};
const SELL_SIDE = new Set(["trustTurnSell", "combinedSell"]);

const categoryLabel = (c: string) => CATEGORY_LABEL[c] ?? c;
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const fmt = (v: unknown) => num(v)?.toFixed(2) ?? "—";

export function buildReportSections(report: {
  categoryTransitions: unknown;
  breakouts: unknown;
  costBasisCrossovers: unknown;
  bottomPatternTransitions: unknown;
  categoryStreaks: unknown;
}): ReportSection[] {
  const transitions: ReportSection = {
    id: "transitions",
    up: { label: "進入多方分類", rows: [] },
    down: { label: "進入法人賣超分類", rows: [] },
    other: { label: "移出分類", rows: [] },
  };
  for (const t of list<CategoryTransition>(report.categoryTransitions)) {
    const row = {
      key: `${t.ticker}-${t.fromCategory}-${t.toCategory}`,
      ticker: t.ticker,
      name: t.name,
      note: t.triggerReason ?? null,
      price: num(t.price),
    };
    if (t.toCategory === null) {
      transitions.other!.rows.push({ ...row, detail: `移出${t.fromCategory ? categoryLabel(t.fromCategory) : "分類"}` });
    } else {
      const detail = t.fromCategory ? `${categoryLabel(t.fromCategory)} → ${categoryLabel(t.toCategory)}` : `新進${categoryLabel(t.toCategory)}`;
      transitions[SELL_SIDE.has(t.toCategory) ? "down" : "up"].rows.push({ ...row, detail });
    }
  }

  const breakouts: ReportSection = {
    id: "breakouts",
    up: { label: "站上近60日壓力", rows: [] },
    down: { label: "跌破近60日支撐", rows: [] },
    other: null,
  };
  for (const b of list<BreakoutEvent>(report.breakouts)) {
    const up = b.direction === "aboveResistance";
    breakouts[up ? "up" : "down"].rows.push({
      key: `${b.ticker}-${b.direction}`,
      ticker: b.ticker,
      name: b.name,
      detail: `${up ? "壓力" : "支撐"} ${fmt(b.level)}`,
      note: null,
      price: num(b.price),
    });
  }

  const costBasis: ReportSection = {
    id: "costBasis",
    up: { label: "站上法人成本", rows: [] },
    down: { label: "跌破法人成本", rows: [] },
    other: null,
  };
  for (const c of list<CostBasisCrossoverEvent>(report.costBasisCrossovers)) {
    costBasis[c.direction === "priceAboveCost" ? "up" : "down"].rows.push({
      key: `${c.ticker}-${c.who}`,
      ticker: c.ticker,
      name: c.name,
      detail: `${c.who === "foreign" ? "外資" : "投信"}成本 ${fmt(c.costBasis)}`,
      note: null,
      price: num(c.price),
    });
  }

  // 底部型態只有「成形／突破」跟「失效」，沒有偏空的對應事件，失效放右欄
  const bottomPattern: ReportSection = {
    id: "bottomPattern",
    up: { label: "接近突破或突破確認", rows: [] },
    down: { label: "型態失效", rows: [] },
    other: null,
  };
  for (const p of list<BottomPatternTransitionEvent>(report.bottomPatternTransitions)) {
    const pattern = p.patternType === "headShoulders" ? "頭肩底" : "N字底";
    const stage = p.toStage === null ? "失效" : p.toStage === "confirmed" ? "突破確認" : "接近突破";
    bottomPattern[p.toStage === null ? "down" : "up"].rows.push({
      key: `${p.ticker}-${p.patternType}`,
      ticker: p.ticker,
      name: p.name,
      detail: `${pattern}${stage}`,
      note: p.description ?? null,
      price: num(p.price),
    });
  }

  const streaks: ReportSection = {
    id: "streaks",
    up: { label: "多方分類持續中", rows: [] },
    down: { label: "法人賣超持續中", rows: [] },
    other: null,
  };
  for (const s of list<CategoryStreak>(report.categoryStreaks).sort((a, b) => b.streakDays - a.streakDays)) {
    streaks[SELL_SIDE.has(s.category) ? "down" : "up"].rows.push({
      key: s.ticker,
      ticker: s.ticker,
      name: s.name,
      detail: `${categoryLabel(s.category)} 第${s.streakDays}天`,
      note: null,
      price: null,
    });
  }

  return [transitions, breakouts, costBasis, bottomPattern, streaks];
}
