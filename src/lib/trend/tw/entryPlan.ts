import type { SimBar } from "./trackRecordSim";

/**
 * 2026-12-29：條件式進場計畫（路線圖第22項）。訊號在收盤後出現，這裡回答「隔天出現什麼情況、
 * 用什麼價格進場、什麼情況不進場」。純函式，回測（scripts/backtest-entry-plan.ts）跟之後的
 * UI共用，確保網站寫的規則就是回測過的規則。
 *
 * 只有日K，看不到盤中先後順序，成交判斷一律取保守假設：
 * - 限價買：最低價要「低於」限價才算成交（剛好碰到不算，不一定排得到）
 * - 突破買：最高價要「高於」觸發價才算成交，用觸發價成交
 * - 開盤就漲停鎖死（全天只有一個價位）買不到
 */

export interface EntryRule {
  /** 開盤比訊號日收盤高超過這個%就不用開盤價追；null＝不限制 */
  maxGapUpPct: number | null;
  /** 開高超過上限時：skip＝當天放棄；limitClose＝掛訊號日收盤價等拉回；limitCap＝掛上限價等拉回 */
  gapUpAction: "skip" | "limitClose" | "limitCap";
  /** 開盤比訊號日收盤低超過這個%就不直接買；null＝不限制 */
  maxGapDownPct: number | null;
  /** 開低超過上限時：skip＝當天放棄；reclaimClose＝漲回訊號日收盤價才買 */
  gapDownAction: "skip" | "reclaimClose";
  /** 開盤跌破近60日支撐就放棄 */
  skipBelowSupport: boolean;
  /** 底部型態還沒突破時，要漲過突破價才買 */
  waitForBreakout: boolean;
  /** 進場區間，見buildEntryZone()；null＝不用區間。訊號日算不出區間時這個條件不適用，照其他條件走 */
  zone: ZoneSpec | null;
  /** 開盤高於區間上緣＝追高：skip＝當天放棄；limitTop＝掛上緣價等拉回 */
  aboveZone: "skip" | "limitTop";
  /** 開盤低於區間下緣：skip＝當天放棄；allow＝照買 */
  belowZone: "skip" | "allow";
}

/**
 * 區間的來源：
 * - volumeBar：近lookbackDays天（含訊號日）最近一根大量K棒的最低～最高價，大量＝成交量達前20日均量的minVolumeRatio倍
 * - trustCost／foreignCost：法人近60日成本 ±bandPct%
 */
export type ZoneSpec =
  | { source: "volumeBar"; lookbackDays: number; minVolumeRatio: number }
  | { source: "trustCost" | "foreignCost"; bandPct: number };
export interface EntryZone {
  low: number;
  high: number;
}

const VOLUME_AVG_DAYS = 20;

/** bars到訊號日為止（最後一根＝訊號日），只用收盤後就知道的資料 */
export function buildEntryZone(
  spec: ZoneSpec,
  bars: (SimBar & { volume: number })[],
  cost: { trust: number | null; foreign: number | null },
): EntryZone | null {
  if (spec.source !== "volumeBar") {
    const c = spec.source === "trustCost" ? cost.trust : cost.foreign;
    return c === null || c <= 0 ? null : { low: c * (1 - spec.bandPct / 100), high: c * (1 + spec.bandPct / 100) };
  }
  for (let i = bars.length - 1; i >= Math.max(VOLUME_AVG_DAYS, bars.length - spec.lookbackDays); i--) {
    const before = bars.slice(i - VOLUME_AVG_DAYS, i);
    const avg = before.reduce((sum, b) => sum + b.volume, 0) / VOLUME_AVG_DAYS;
    const { low, high, volume } = bars[i];
    // 一價到底（漲跌停鎖死）的K棒沒有區間
    if (avg > 0 && low > 0 && high > low && volume >= avg * spec.minVolumeRatio) return { low, high };
  }
  return null;
}

/** 目前績效驗證頁的做法：隔天開盤無條件買進 */
export const BUY_AT_OPEN: EntryRule = {
  maxGapUpPct: null,
  gapUpAction: "skip",
  maxGapDownPct: null,
  gapDownAction: "skip",
  skipBelowSupport: false,
  waitForBreakout: false,
  zone: null,
  aboveZone: "skip",
  belowZone: "allow",
};

export interface EntryContext {
  signalClose: number;
  /** 近60日支撐，訊號日收盤後就知道的值 */
  support: number | null;
  /** 底部型態突破價；不是底部型態訊號時是null */
  breakoutLevel: number | null;
  /** rule.zone算出來的區間；規則沒用區間或算不出來時是null */
  zone?: EntryZone | null;
}

export type EntryFill = { price: number; at: "open" | "intraday" };

/** 隔天這根K棒照規則買不買得到、用什麼價格買到；null＝當天沒進場 */
export function resolveEntry(rule: EntryRule, ctx: EntryContext, next: SimBar): EntryFill | null {
  if (next.high === next.low && next.open >= ctx.signalClose * 1.095) return null;

  const limitBuy = (limit: number): EntryFill | null =>
    next.open <= limit ? { price: next.open, at: "open" } : next.low < limit ? { price: limit, at: "intraday" } : null;
  const breakoutBuy = (trigger: number): EntryFill | null =>
    next.open >= trigger ? { price: next.open, at: "open" } : next.high > trigger ? { price: trigger, at: "intraday" } : null;

  if (rule.skipBelowSupport && ctx.support !== null && next.open < ctx.support) return null;

  if (rule.zone && ctx.zone) {
    if (next.open > ctx.zone.high) return rule.aboveZone === "skip" ? null : limitBuy(ctx.zone.high);
    if (next.open < ctx.zone.low && rule.belowZone === "skip") return null;
  }

  const gapPct = ((next.open - ctx.signalClose) / ctx.signalClose) * 100;
  if (rule.maxGapUpPct !== null && gapPct > rule.maxGapUpPct) {
    if (rule.gapUpAction === "skip") return null;
    return limitBuy(rule.gapUpAction === "limitClose" ? ctx.signalClose : ctx.signalClose * (1 + rule.maxGapUpPct / 100));
  }
  if (rule.waitForBreakout && ctx.breakoutLevel !== null && next.open < ctx.breakoutLevel) return breakoutBuy(ctx.breakoutLevel);
  if (rule.maxGapDownPct !== null && gapPct < -rule.maxGapDownPct) {
    return rule.gapDownAction === "skip" ? null : breakoutBuy(ctx.signalClose);
  }
  return { price: next.open, at: "open" };
}
