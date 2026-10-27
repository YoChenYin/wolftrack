/**
 * 2026-10-27：0050 ＋ 正2（00631L 元大台灣50正2）再平衡策略回測，結果寫進
 * src/data/rebalanceBacktest.json，/tw/rebalance 頁面直接讀這個檔案（回測只需要每天收盤後
 * 很少變動的歷史資料，沒必要每次頁面載入重算）。
 *
 * 資料（FinMind，快取在 .cache/rebalance/）：
 * - 0050：2003-06-30上市至今，含息報酬（除息日把現金股利加回），2025-06-18 一拆四
 * - 00631L：2014-10-31上市，不配息，2026-03-31 一拆二十二
 * - 正2上市前（2003~2014）沒有真實資料，用「加權報酬指數日報酬×2 − 年化成本」模擬。00631L名字是
 *   台灣50正2，但槓桿部位主要是台指期，實測逐年報酬貼近「加權指數×2」而不是「0050×2」（例如2024
 *   年0050含息+48.7%、加權+28.5%，00631L實際+59%）。成本用上市後真實00631L校準（讓模擬的年化報酬
 *   等於真實的），2014-11之後一律用真實00631L。成本假設（期貨轉倉/利息/管理費）在不同利率環境會不一樣，
 *   另外跑±1%敏感度。
 * - 交易日以加權報酬指數為準；ETF分割期間會暫停交易好幾天（0050 2025-06-11~17、00631L 2026-03-25~30），
 *   停牌日報酬視為0、復牌第一天的報酬涵蓋整段停牌期間（停牌時本來就無法交易）。
 *
 * 用法：npx tsx scripts/backtest-rebalance.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  computeMetrics,
  simulate,
  strategyLabel,
  type DailyReturn,
  type Metrics,
  type RebalanceRule,
  type SimulationResult,
  type Strategy,
} from "../src/lib/rebalance/simulate";

const CACHE_DIR = path.join(process.cwd(), ".cache", "rebalance");
const OUTPUT = path.join(process.cwd(), "src", "data", "rebalanceBacktest.json");
const FINMIND = "https://api.finmindtrade.com/api/v4/data";

/** 官方公告的分割：新股數 = 舊股數 × ratio */
const SPLITS: Record<string, Record<string, number>> = {
  "0050": { "2025-06-18": 4 },
  "00631L": { "2026-03-31": 22 },
};

interface PriceRow {
  date: string;
  close: number;
}

async function loadCached<T>(name: string, url: string): Promise<T[]> {
  mkdirSync(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, name);
  if (!existsSync(file)) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    writeFileSync(file, await res.text());
  }
  const body = JSON.parse(readFileSync(file, "utf8")) as { status: number; msg: string; data: T[] };
  if (body.status !== 200) throw new Error(`${name}: ${body.msg}`);
  return body.data;
}

/** 加權報酬指數（含息），2003-01-02起 */
async function loadTaiexTotalReturn(): Promise<Map<string, number>> {
  const rows = await loadCached<{ date: string; price: number }>(
    "taiex_total_return.json",
    `${FINMIND}?dataset=TaiwanStockTotalReturnIndex&data_id=TAIEX&start_date=2003-01-01`
  );
  const returns = new Map<string, number>();
  for (let i = 1; i < rows.length; i++) returns.set(rows[i].date, rows[i].price / rows[i - 1].price - 1);
  return returns;
}

async function loadReturns(ticker: string): Promise<Map<string, number>> {
  const prices = (await loadCached<PriceRow>(`price_${ticker}.json`, `${FINMIND}?dataset=TaiwanStockPrice&data_id=${ticker}&start_date=2003-01-01`)).filter(
    (p) => p.close > 0
  );
  const dividends = await loadCached<{ date: string; stock_and_cache_dividend: number }>(
    `div_${ticker}.json`,
    `${FINMIND}?dataset=TaiwanStockDividendResult&data_id=${ticker}&start_date=2003-01-01`
  );
  const dividendByDate = new Map(dividends.map((d) => [d.date, d.stock_and_cache_dividend]));
  const splits = SPLITS[ticker] ?? {};
  const returns = new Map<string, number>();
  for (let i = 1; i < prices.length; i++) {
    const prevClose = prices[i - 1].close / (splits[prices[i].date] ?? 1);
    const dividend = dividendByDate.get(prices[i].date) ?? 0;
    returns.set(prices[i].date, (prices[i].close + dividend) / prevClose - 1);
  }
  return returns;
}

function cagr(returns: number[]): number {
  const growth = returns.reduce((acc, r) => acc * (1 + r), 1);
  return growth ** (252 / returns.length) - 1;
}

/** 二分搜尋：找讓「0050×2 − drag」年化報酬等於真實00631L的年化成本 */
function calibrateDrag(baseReturns: number[], levReturns: number[]): number {
  const target = cagr(levReturns);
  let lo = -0.05;
  let hi = 0.1;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    const synthetic = cagr(baseReturns.map((r) => 2 * r - mid / 252));
    if (synthetic > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function round(v: number, digits = 2): number {
  return Math.round(v * 10 ** digits) / 10 ** digits;
}

function roundMetrics(m: Metrics): Metrics {
  return {
    ...m,
    cagrPct: round(m.cagrPct),
    totalReturnPct: round(m.totalReturnPct, 0),
    volPct: round(m.volPct),
    sharpe: round(m.sharpe, 3),
    maxDrawdownPct: round(m.maxDrawdownPct),
    calmar: round(m.calmar, 3),
    worstYearPct: round(m.worstYearPct),
    bestYearPct: round(m.bestYearPct),
    turnoverPerYear: round(m.turnoverPerYear, 3),
  };
}

function buildStrategies(): Strategy[] {
  const weights = Array.from({ length: 11 }, (_, i) => i / 10);
  const rules: RebalanceRule[] = [
    { kind: "none" },
    { kind: "calendar", months: 1 },
    { kind: "calendar", months: 3 },
    { kind: "calendar", months: 6 },
    { kind: "calendar", months: 12 },
    { kind: "band", bandPct: 5 },
    { kind: "band", bandPct: 10 },
    { kind: "band", bandPct: 20 },
  ];
  const strategies: Strategy[] = [];
  for (const w of weights) for (const rule of rules) strategies.push({ family: "static", levWeight: w, rule });
  for (const maDays of [120, 200]) {
    for (const [onWeight, offWeight] of [
      [1, 0],
      [1, 0.5],
      [0.8, 0.2],
      [0.6, 0],
      [0.5, 0],
      [0.5, 0.2],
    ]) {
      strategies.push({ family: "trend", maDays, onWeight, offWeight });
    }
  }
  for (const baseWeight of [0, 0.2, 0.3, 0.5]) {
    for (const ddPct of [20, 30]) {
      for (const dipWeight of [0.6, 1]) {
        if (dipWeight > baseWeight) strategies.push({ family: "dip", baseWeight, ddPct, dipWeight });
      }
    }
  }
  return strategies;
}

function strategyId(s: Strategy): string {
  if (s.family === "static") {
    const r = s.rule.kind === "none" ? "hold" : s.rule.kind === "band" ? `band${s.rule.bandPct}` : `m${s.rule.months}`;
    return `static-${Math.round(s.levWeight * 100)}-${r}`;
  }
  if (s.family === "trend") return `trend-${s.maDays}-${Math.round(s.onWeight * 100)}-${Math.round(s.offWeight * 100)}`;
  return `dip-${Math.round(s.baseWeight * 100)}-${s.ddPct}-${Math.round(s.dipWeight * 100)}`;
}

/** 權益曲線每週取一點，控制JSON大小 */
function weeklyCurve(result: SimulationResult): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = [];
  for (let i = 0; i < result.dates.length; i++) {
    const isLast = i === result.dates.length - 1;
    if (i % 5 === 0 || isLast) out.push({ date: result.dates[i], value: round(result.equity[i], 4) });
  }
  return out;
}

async function main() {
  const base = await loadReturns("0050");
  const lev = await loadReturns("00631L");
  const taiex = await loadTaiexTotalReturn();

  // 分割日檢查：調整後的正2當天報酬應該接近0050的2倍，差太多代表分割比例錯了
  for (const [ticker, splits] of Object.entries(SPLITS)) {
    for (const date of Object.keys(splits)) {
      const r = (ticker === "0050" ? base : lev).get(date);
      const ref = ticker === "0050" ? lev.get(date) : base.get(date);
      console.log(`分割檢查 ${ticker} ${date}：調整後報酬 ${((r ?? NaN) * 100).toFixed(2)}%，對照 ${((ref ?? NaN) * 100).toFixed(2)}%`);
      if (r === undefined || Math.abs(r) > 0.15) throw new Error(`${ticker} ${date} 分割比例看起來不對`);
    }
  }

  // 交易日：0050上市後第一個交易日起的加權報酬指數交易日
  const baseStart = [...base.keys()][0];
  const levStart = [...lev.keys()][0];
  const tradingDays = [...taiex.keys()].filter((d) => d >= baseStart);
  const overlap = tradingDays.filter((d) => d >= levStart);
  // 停牌日報酬0，復牌日報酬涵蓋整段（loadReturns是對前一個有成交的收盤算報酬，本來就是這樣）
  const levOn = (d: string) => lev.get(d) ?? 0;
  const baseOn = (d: string) => base.get(d) ?? 0;
  const drag = calibrateDrag(
    overlap.map((d) => taiex.get(d)!),
    overlap.map(levOn)
  );

  // 真實vs模擬的逐年報酬，給頁面顯示模擬品質
  const calibrationYears: { year: number; actualPct: number; syntheticPct: number }[] = [];
  for (const year of [...new Set(overlap.map((d) => Number(d.slice(0, 4))))]) {
    const days = overlap.filter((d) => d.startsWith(String(year)));
    const actual = days.reduce((acc, d) => acc * (1 + levOn(d)), 1) - 1;
    const synthetic = days.reduce((acc, d) => acc * (1 + 2 * taiex.get(d)! - drag / 252), 1) - 1;
    calibrationYears.push({ year, actualPct: round(actual * 100), syntheticPct: round(synthetic * 100) });
  }
  const diffs = overlap.map((d) => levOn(d) - (2 * taiex.get(d)! - drag / 252));
  const meanDiff = diffs.reduce((a, b) => a + b, 0) / diffs.length;
  const trackingErrorPct = Math.sqrt(diffs.reduce((a, b) => a + (b - meanDiff) ** 2, 0) / diffs.length) * Math.sqrt(252) * 100;
  console.log(`校準：正2年化成本 ${(drag * 100).toFixed(2)}%，年化追蹤誤差 ${trackingErrorPct.toFixed(2)}%（${levStart} 起 ${overlap.length} 天）`);

  function buildDays(dragForSynthetic: number, useActualAfterListing: boolean): DailyReturn[] {
    return tradingDays.map((date) => ({
      date,
      base: baseOn(date),
      lev: useActualAfterListing && date >= levStart ? levOn(date) : 2 * taiex.get(date)! - dragForSynthetic / 252,
    }));
  }
  const days = buildDays(drag, true);
  const splitIndex = days.findIndex((d) => d.date >= levStart);

  const strategies = buildStrategies();
  const results = strategies.map((s) => {
    const sim = simulate(days, s);
    const full = computeMetrics(sim);
    const synthetic = computeMetrics(sim, 0, splitIndex - 1);
    const real = computeMetrics(sim, splitIndex);
    // 敏感度：正2成本±1%（只影響模擬期間）
    const lowCost = computeMetrics(simulate(buildDays(drag - 0.01, true), s));
    const highCost = computeMetrics(simulate(buildDays(drag + 0.01, true), s));
    return { s, sim, full, synthetic, real, lowCost, highCost };
  });

  // 排名：全期、模擬期、真實期各自依CAGR排名，看最好的策略在兩段是否都穩定
  const rankBy = (key: "full" | "synthetic" | "real") => {
    const sorted = [...results].sort((a, b) => b[key].cagrPct - a[key].cagrPct);
    return new Map(sorted.map((r, i) => [r, i + 1]));
  };
  const rankFull = rankBy("full");
  const rankSynthetic = rankBy("synthetic");
  const rankReal = rankBy("real");

  const byCagr = [...results].sort((a, b) => b.full.cagrPct - a.full.cagrPct);
  const bySharpe = [...results].sort((a, b) => b.full.sharpe - a.full.sharpe);
  const byCalmar = [...results].sort((a, b) => b.full.calmar - a.full.calmar);
  const find = (id: string) => results.find((r) => strategyId(r.s) === id)!;
  const featuredIds = [
    ...new Set([
      "static-0-hold",
      "static-100-hold",
      strategyId(byCagr[0].s),
      strategyId(bySharpe[0].s),
      strategyId(byCalmar[0].s),
      "static-50-m12",
    ]),
  ];

  const output = {
    generatedAt: new Date().toISOString().slice(0, 10),
    dataFrom: days[0].date,
    dataTo: days[days.length - 1].date,
    years: round(days.length / 252, 1),
    levListedFrom: levStart,
    calibration: {
      annualDragPct: round(drag * 100),
      trackingErrorPct: round(trackingErrorPct),
      years: calibrationYears,
    },
    costs: { buyPct: 0.1425, sellPct: 0.2425 },
    strategies: results.map((r) => ({
      id: strategyId(r.s),
      family: r.s.family,
      label: strategyLabel(r.s),
      levWeight: r.s.family === "static" ? r.s.levWeight : null,
      rule: r.s.family === "static" ? r.s.rule : null,
      full: roundMetrics(r.full),
      synthetic: { cagrPct: round(r.synthetic.cagrPct), maxDrawdownPct: round(r.synthetic.maxDrawdownPct), sharpe: round(r.synthetic.sharpe, 3) },
      real: { cagrPct: round(r.real.cagrPct), maxDrawdownPct: round(r.real.maxDrawdownPct), sharpe: round(r.real.sharpe, 3) },
      costSensitivity: { lowCagrPct: round(r.lowCost.cagrPct), highCagrPct: round(r.highCost.cagrPct) },
      rank: { full: rankFull.get(r)!, synthetic: rankSynthetic.get(r)!, real: rankReal.get(r)! },
    })),
    featured: featuredIds.map((id) => {
      const r = find(id);
      return { id, label: strategyLabel(r.s), curve: weeklyCurve(r.sim), yearly: r.sim.yearly.map((y) => ({ year: y.year, returnPct: round(y.returnPct) })) };
    }),
    best: {
      cagr: strategyId(byCagr[0].s),
      sharpe: strategyId(bySharpe[0].s),
      calmar: strategyId(byCalmar[0].s),
    },
  };

  mkdirSync(path.dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, JSON.stringify(output));
  console.log(`寫入 ${OUTPUT}（${(JSON.stringify(output).length / 1024).toFixed(0)} KB），${results.length} 個策略，${output.dataFrom} ~ ${output.dataTo}（${output.years} 年）\n`);

  const line = (r: (typeof results)[number]) =>
    `${strategyLabel(r.s).padEnd(34)} CAGR ${r.full.cagrPct.toFixed(2).padStart(6)}%  MDD ${r.full.maxDrawdownPct.toFixed(1).padStart(6)}%  Sharpe ${r.full.sharpe.toFixed(2)}  Calmar ${r.full.calmar.toFixed(2)}  模擬期 ${r.synthetic.cagrPct.toFixed(1).padStart(5)}%(#${rankSynthetic.get(r)})  真實期 ${r.real.cagrPct.toFixed(1).padStart(5)}%(#${rankReal.get(r)})  成本±1% ${r.highCost.cagrPct.toFixed(1)}~${r.lowCost.cagrPct.toFixed(1)}%`;
  console.log("=== 年化報酬前15 ===");
  byCagr.slice(0, 15).forEach((r) => console.log(line(r)));
  console.log("\n=== Sharpe前10 ===");
  bySharpe.slice(0, 10).forEach((r) => console.log(line(r)));
  console.log("\n=== Calmar前10 ===");
  byCalmar.slice(0, 10).forEach((r) => console.log(line(r)));
  console.log("\n=== 對照 ===");
  ["static-0-hold", "static-100-hold", "static-50-m12", "static-50-band10"].forEach((id) => console.log(line(find(id))));
  console.log("\n=== 動態策略 ===");
  results.filter((r) => r.s.family !== "static").sort((a, b) => b.full.cagrPct - a.full.cagrPct).forEach((r) => console.log(line(r)));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
