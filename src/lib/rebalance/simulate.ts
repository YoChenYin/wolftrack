/**
 * 2026-10-27：0050 ＋ 正2（00631L）兩檔標的的再平衡策略回測（純函式，資料準備見
 * scripts/backtest-rebalance.ts）。每天用兩檔的「含息日報酬」推進部位，依策略規則決定目標權重，
 * 偏離時在收盤價調整並扣交易成本。
 */

export interface DailyReturn {
  date: string;
  /** 0050 含息日報酬 */
  base: number;
  /** 正2 日報酬 */
  lev: number;
}

/** 台股ETF交易成本：手續費0.1425%（買賣都收，未計券商折扣）、證交稅0.1%（只有賣出收） */
export const BUY_COST = 0.001425;
export const SELL_COST = 0.001425 + 0.001;

export type RebalanceRule =
  | { kind: "none" }
  | { kind: "calendar"; months: 1 | 3 | 6 | 12 }
  | { kind: "band"; bandPct: number };

export type Strategy =
  /** 固定權重：正2佔 levWeight，其餘0050 */
  | { family: "static"; levWeight: number; rule: RebalanceRule }
  /** 趨勢切換：每月底看0050含息指數是否在 maDays 日均線之上，之上用 onWeight、之下用 offWeight */
  | { family: "trend"; maDays: number; onWeight: number; offWeight: number }
  /** 跌深加碼：平常 baseWeight；0050含息指數從前高回檔超過 ddPct 時改成 dipWeight，創新高後回到 baseWeight；每月底檢查 */
  | { family: "dip"; baseWeight: number; ddPct: number; dipWeight: number };

export interface Metrics {
  cagrPct: number;
  totalReturnPct: number;
  volPct: number;
  /** (CAGR - 無風險利率) / 年化波動 */
  sharpe: number;
  maxDrawdownPct: number;
  maxDrawdownPeak: string;
  maxDrawdownTrough: string;
  /** 回到前高最久花了幾個交易日（含最後還沒回到前高的那段） */
  longestUnderwaterDays: number;
  /** CAGR / |MDD| */
  calmar: number;
  worstYearPct: number;
  bestYearPct: number;
  /** 年平均換手率（交易金額 / 平均資產） */
  turnoverPerYear: number;
  tradeCount: number;
}

export interface SimulationResult {
  equity: number[];
  dates: string[];
  levWeights: number[];
  yearly: { year: number; returnPct: number }[];
  tradeCount: number;
  turnover: number;
}

const RISK_FREE = 0.01;

function isPeriodEnd(dates: string[], i: number, months: number): boolean {
  if (i + 1 >= dates.length) return false;
  const cur = dates[i].slice(0, 7);
  const next = dates[i + 1].slice(0, 7);
  if (cur === next) return false;
  const month = Number(dates[i].slice(5, 7));
  return month % months === 0;
}

export function simulate(days: DailyReturn[], strategy: Strategy): SimulationResult {
  const dates = days.map((d) => d.date);
  // 0050含息指數，給趨勢/回檔判斷用（只用當天以前的資料）
  const baseIndex: number[] = [];
  let idx = 1;
  for (const d of days) {
    idx *= 1 + d.base;
    baseIndex.push(idx);
  }
  let peak = 0;
  let inDip = false;

  const initialWeight =
    strategy.family === "static" ? strategy.levWeight : strategy.family === "trend" ? strategy.onWeight : strategy.baseWeight;
  let target = initialWeight;
  // 第一天買進也要付手續費
  let lev = initialWeight * (1 - BUY_COST);
  let base = (1 - initialWeight) * (1 - BUY_COST);
  let tradeCount = 1;
  let turnover = 1;

  const equity: number[] = [];
  const levWeights: number[] = [];
  let maSum = 0;

  for (let i = 0; i < days.length; i++) {
    lev *= 1 + days[i].lev;
    base *= 1 + days[i].base;
    // 正2理論上可能單日跌超過50%（實際有漲跌幅限制），避免出現負值
    lev = Math.max(lev, 0);
    let total = lev + base;

    const weight = total > 0 ? lev / total : 0;
    let shouldTrade = false;
    if (strategy.family === "static") {
      const rule = strategy.rule;
      if (rule.kind === "calendar") shouldTrade = isPeriodEnd(dates, i, rule.months);
      else if (rule.kind === "band") shouldTrade = Math.abs(weight - target) * 100 >= rule.bandPct;
    } else {
      // 動態策略：目標權重改變時調整，平常每季把漂移拉回目標
      shouldTrade = Math.abs(weight - target) > 0.0001 && (isPeriodEnd(dates, i, 3) || Math.abs(weight - target) >= 0.05);
    }

    if (shouldTrade && total > 0 && Math.abs(weight - target) > 0.0001) {
      const desiredLev = total * target;
      const delta = desiredLev - lev;
      // 賣出的一邊付賣出成本、買進的一邊付買進成本，近似成交易金額 × 兩邊成本
      const cost = Math.abs(delta) * (SELL_COST + BUY_COST);
      total -= cost;
      lev = total * target;
      base = total * (1 - target);
      tradeCount++;
      turnover += Math.abs(delta) / (lev + base);
    }
    equity.push(lev + base);
    levWeights.push(lev + base > 0 ? lev / (lev + base) : 0);

    // 動態策略的訊號用今天收盤判斷，從下一個交易日收盤才開始調整（不能用同一個收盤價又判斷又成交）
    if (strategy.family === "trend") {
      maSum += baseIndex[i];
      if (i >= strategy.maDays) maSum -= baseIndex[i - strategy.maDays];
      if (i >= strategy.maDays - 1 && isPeriodEnd(dates, i, 1)) {
        const ma = maSum / strategy.maDays;
        target = baseIndex[i] > ma ? strategy.onWeight : strategy.offWeight;
      }
    } else if (strategy.family === "dip") {
      peak = Math.max(peak, baseIndex[i]);
      const dd = 1 - baseIndex[i] / peak;
      if (isPeriodEnd(dates, i, 1)) {
        if (!inDip && dd >= strategy.ddPct / 100) inDip = true;
        else if (inDip && dd < 0.0001) inDip = false;
        target = inDip ? strategy.dipWeight : strategy.baseWeight;
      }
    }
  }

  const yearly: { year: number; returnPct: number }[] = [];
  let prevEnd = 1;
  for (let i = 0; i < dates.length; i++) {
    const isYearEnd = i === dates.length - 1 || dates[i + 1].slice(0, 4) !== dates[i].slice(0, 4);
    if (isYearEnd) {
      yearly.push({ year: Number(dates[i].slice(0, 4)), returnPct: (equity[i] / prevEnd - 1) * 100 });
      prevEnd = equity[i];
    }
  }
  return { equity, dates, levWeights, yearly, tradeCount, turnover };
}

export function computeMetrics(result: SimulationResult, from = 0, to = result.equity.length - 1): Metrics {
  const eq = result.equity.slice(from, to + 1);
  const dates = result.dates.slice(from, to + 1);
  const start = from === 0 ? 1 : result.equity[from - 1];
  const years = eq.length / 252;
  const cagr = (eq[eq.length - 1] / start) ** (1 / years) - 1;

  const rets = eq.map((v, i) => v / (i === 0 ? start : eq[i - 1]) - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length) * Math.sqrt(252);

  let peakValue = start;
  let peakIdx = -1;
  let mdd = 0;
  let mddPeak = dates[0];
  let mddTrough = dates[0];
  let underwaterStart = -1;
  let longestUnderwater = 0;
  for (let i = 0; i < eq.length; i++) {
    if (eq[i] >= peakValue) {
      if (underwaterStart >= 0) longestUnderwater = Math.max(longestUnderwater, i - underwaterStart);
      underwaterStart = -1;
      peakValue = eq[i];
      peakIdx = i;
    } else {
      if (underwaterStart < 0) underwaterStart = i;
      const dd = 1 - eq[i] / peakValue;
      if (dd > mdd) {
        mdd = dd;
        mddPeak = peakIdx >= 0 ? dates[peakIdx] : dates[0];
        mddTrough = dates[i];
      }
    }
  }
  if (underwaterStart >= 0) longestUnderwater = Math.max(longestUnderwater, eq.length - underwaterStart);

  const fromYear = Number(dates[0].slice(0, 4));
  const toYear = Number(dates[dates.length - 1].slice(0, 4));
  // 頭尾不完整的年份不列入最好/最差年
  const fullYears = result.yearly.filter((y) => y.year > fromYear && y.year < toYear);
  const yearlyPcts = (fullYears.length > 0 ? fullYears : result.yearly).map((y) => y.returnPct);

  return {
    cagrPct: cagr * 100,
    totalReturnPct: (eq[eq.length - 1] / start - 1) * 100,
    volPct: vol * 100,
    sharpe: vol > 0 ? (cagr - RISK_FREE) / vol : 0,
    maxDrawdownPct: -mdd * 100,
    maxDrawdownPeak: mddPeak,
    maxDrawdownTrough: mddTrough,
    longestUnderwaterDays: longestUnderwater,
    calmar: mdd > 0 ? cagr / mdd : 0,
    worstYearPct: Math.min(...yearlyPcts),
    bestYearPct: Math.max(...yearlyPcts),
    turnoverPerYear: result.turnover / (result.equity.length / 252),
    tradeCount: result.tradeCount,
  };
}

export function ruleLabel(rule: RebalanceRule): string {
  if (rule.kind === "none") return "不再平衡";
  if (rule.kind === "band") return `偏離±${rule.bandPct}%`;
  return { 1: "每月", 3: "每季", 6: "每半年", 12: "每年" }[rule.months];
}

export function strategyLabel(s: Strategy): string {
  if (s.family === "static") return `正2 ${Math.round(s.levWeight * 100)}%・${ruleLabel(s.rule)}`;
  if (s.family === "trend") return `趨勢：站上${s.maDays}日線 正2 ${Math.round(s.onWeight * 100)}%／跌破 ${Math.round(s.offWeight * 100)}%`;
  return `跌深加碼：平常正2 ${Math.round(s.baseWeight * 100)}%，回檔≥${s.ddPct}% 改 ${Math.round(s.dipWeight * 100)}%`;
}
