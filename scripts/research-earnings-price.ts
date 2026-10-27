/**
 * 2026-10-27：財報 × 股價走勢相關性研究，回答三個問題：
 *
 * A. 股價會不會「先反應」財報？財報公布前（該季開始→法定公布期限）的超額報酬，跟這季EPS年增率
 *    的相關性。相關性高＝市場在財報出來前就已經知道了，財報公布本身沒什麼新資訊。
 * B. 財報出來之後股價還會不會繼續走（post-earnings announcement drift）？公布期限後進場，
 *    依EPS年增率分組看之後20/60日超額報酬。
 * C. 選股策略裡的用法：「財報很好但股價還沒反應」vs「財報很好、股價也已經漲了」之後誰表現好；
 *    以及平台進場訊號出現時，最近一季財報成長/衰退的訊號表現差多少。
 *
 * 時間點（不偷看未來）：FinMind只給季底日期，沒有逐檔公布日，所以用法定公布期限當「已知日」：
 * Q1→5/15、Q2→8/14、Q3→11/14、Q4（年報）→隔年3/31。多數公司比期限早公布，所以「公布前」的窗口
 * 其實包含部分公布後的反應，這會讓A的相關性偏高（保守地高估市場先知道的程度）。
 *
 * 資料：價格＋財報從FinMind抓（本機DB多數股票只有~2年價格，不夠驗證多空頭），存在
 * .cache/research-earnings/（gitignore）；加權指數用DB的TAIEX。價格未還原除權息——除息會讓
 * 個股報酬偏低幾%，但加權指數本身也是價格指數，扣大盤後偏差不大，且對各組影響相同。
 * 平台進場訊號（C的第二部分）需要三大法人資料，只能用DB有的期間。
 *
 * 用法：
 *   npx tsx scripts/research-earnings-price.ts --fetch   # 下載/補齊快取（FinMind免費300次/小時，全部約2.5小時，中斷後重跑會從快取接續）
 *   npx tsx scripts/research-earnings-price.ts           # 用快取跑分析（缺快取的股票跳過）
 */
import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/prisma";
import {
  fetchFinMindQuarterlyFinancials,
  fetchFinMindStockPrice,
  type FinMindQuarterlyFinancials,
} from "../src/lib/marketData/finmindClient";
import { buildSignalDays, loadInstitutionalDays, loadPriceBars } from "../src/lib/trend/tw/historicalSignals";
import { entrySignalOf } from "../src/lib/trend/tw/trackRecordSim";
import type { OhlcvBar } from "../src/lib/trend/types";

const CACHE_DIR = path.join(process.cwd(), ".cache", "research-earnings");
const START_DATE = "2015-01-01";
/** FinMind免費300次/小時，留一點餘裕 */
const REQUEST_INTERVAL_MS = 12_500;
const RATE_LIMIT_BACKOFF_MS = 10 * 60_000;
const HORIZONS = [20, 60] as const;
/** EPS年增率的分母太小時（去年同季EPS接近0）百分比沒有意義 */
const MIN_BASE_EPS = 0.1;
/** 依進場日期切train/test */
const TRAIN_TEST_SPLIT = "2022-01-01";

interface CachedStock {
  ticker: string;
  prices: OhlcvBar[];
  financials: FinMindQuarterlyFinancials[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 法定公布期限：Q1→5/15、Q2→8/14、Q3→11/14、Q4→隔年3/31 */
export function reportDeadline(quarterEnd: string): string {
  const year = Number(quarterEnd.slice(0, 4));
  const month = quarterEnd.slice(5, 7);
  if (month === "03") return `${year}-05-15`;
  if (month === "06") return `${year}-08-14`;
  if (month === "09") return `${year}-11-14`;
  return `${year + 1}-03-31`;
}

function quarterStart(quarterEnd: string): string {
  const year = quarterEnd.slice(0, 4);
  const month = Number(quarterEnd.slice(5, 7));
  return `${year}-${String(month - 2).padStart(2, "0")}-01`;
}

function sameQuarterLastYear(quarterEnd: string): string {
  return `${Number(quarterEnd.slice(0, 4)) - 1}${quarterEnd.slice(4)}`;
}

// ---------------------------------------------------------------- 下載快取

let lastRequestAt = 0;

async function fetchWithRateLimit<T>(label: string, fn: () => Promise<T>): Promise<T> {
  for (;;) {
    // 以「請求開始時間」間隔控速：FinMind單次回應就要好幾秒，回應後再固定sleep會讓速度慢一倍
    await sleep(Math.max(0, lastRequestAt + REQUEST_INTERVAL_MS - Date.now()));
    lastRequestAt = Date.now();
    try {
      const result = await fn();
      return result;
    } catch (err) {
      const message = (err as Error).message;
      // FinMind超過額度時回傳status 402與「upper limit」訊息，等一段時間再試
      if (/upper limit|402/i.test(message)) {
        console.log(`  ${label}: 額度用完，等${RATE_LIMIT_BACKOFF_MS / 60_000}分鐘`);
        await sleep(RATE_LIMIT_BACKOFF_MS);
        continue;
      }
      throw err;
    }
  }
}

async function fetchAll(tickers: string[]) {
  mkdirSync(CACHE_DIR, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  let done = 0;
  for (const ticker of tickers) {
    done++;
    const file = path.join(CACHE_DIR, `${ticker}.json`);
    if (existsSync(file)) continue;
    try {
      const prices = await fetchWithRateLimit(ticker, () => fetchFinMindStockPrice(ticker, START_DATE, today));
      const financials = await fetchWithRateLimit(ticker, () => fetchFinMindQuarterlyFinancials(ticker, START_DATE));
      const cached: CachedStock = { ticker, prices, financials };
      writeFileSync(file, JSON.stringify(cached));
      console.log(`[${done}/${tickers.length}] ${ticker}: ${prices.length}天價格、${financials.length}季財報`);
    } catch (err) {
      console.log(`[${done}/${tickers.length}] ${ticker}: 失敗 ${(err as Error).message}`);
    }
  }
}

function loadCache(ticker: string): CachedStock | null {
  const file = path.join(CACHE_DIR, `${ticker}.json`);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as CachedStock;
}

// ---------------------------------------------------------------- 分析工具

/** 回傳第一個日期 >= date 的交易日index，找不到回傳-1 */
function indexOnOrAfter(bars: { date: string }[], date: string): number {
  let lo = 0;
  let hi = bars.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].date >= date) {
      found = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return found;
}

/** 回傳最後一個日期 <= date 的交易日index */
function indexOnOrBefore(bars: { date: string }[], date: string): number {
  const i = indexOnOrAfter(bars, date);
  if (i === -1) return bars.length - 1;
  return bars[i].date === date ? i : i - 1;
}

function pct(a: number, b: number): number {
  return (a / b - 1) * 100;
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function ranks(xs: number[]): number[] {
  const order = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(xs.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) r[order[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}

function spearman(xs: number[], ys: number[]): number {
  const rx = ranks(xs);
  const ry = ranks(ys);
  const mx = mean(rx);
  const my = mean(ry);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (rx[i] - mx) * (ry[i] - my);
    dx += (rx[i] - mx) ** 2;
    dy += (ry[i] - my) ** 2;
  }
  return num / Math.sqrt(dx * dy);
}

const fmt = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}%`.padStart(8);

// ---------------------------------------------------------------- 事件

interface EarningsEvent {
  ticker: string;
  quarterEnd: string;
  deadline: string;
  epsYoy: number;
  /** 由虧轉盈/由盈轉虧這種沒辦法算百分比的情況另外標 */
  turnaround: "toProfit" | "toLoss" | null;
  /** 該季開始→公布期限的超額報酬（扣加權指數） */
  preExcess: number;
  /** 公布期限後第一個交易日開盤進場，N日後收盤的報酬／超額報酬 */
  post: Record<number, { ret: number; excess: number } | null>;
  /** 進場日加權指數在200日均線之上 */
  bull: boolean | null;
}

function buildEvents(stock: CachedStock, taiex: OhlcvBar[], taiexMa200: (number | null)[]): EarningsEvent[] {
  const bars = stock.prices.filter((b) => b.close > 0 && b.open > 0);
  if (bars.length < 250) return [];
  const epsByQuarter = new Map(stock.financials.filter((f) => f.eps !== null).map((f) => [f.quarterEnd, f.eps as number]));
  const events: EarningsEvent[] = [];

  for (const [quarterEnd, eps] of epsByQuarter) {
    const lastYear = epsByQuarter.get(sameQuarterLastYear(quarterEnd));
    if (lastYear === undefined) continue;

    let epsYoy: number;
    let turnaround: EarningsEvent["turnaround"] = null;
    if (lastYear <= 0 && eps > 0) {
      turnaround = "toProfit";
      epsYoy = 100;
    } else if (lastYear > 0 && eps <= 0) {
      turnaround = "toLoss";
      epsYoy = -100;
    } else if (Math.abs(lastYear) < MIN_BASE_EPS) {
      continue;
    } else {
      epsYoy = ((eps - lastYear) / Math.abs(lastYear)) * 100;
    }

    const deadline = reportDeadline(quarterEnd);
    const startIdx = indexOnOrAfter(bars, quarterStart(quarterEnd));
    const deadlineIdx = indexOnOrBefore(bars, deadline);
    const entryIdx = deadlineIdx + 1;
    if (startIdx === -1 || deadlineIdx <= startIdx || entryIdx >= bars.length) continue;

    const tStart = indexOnOrAfter(taiex, bars[startIdx].date);
    const tDeadline = indexOnOrBefore(taiex, bars[deadlineIdx].date);
    const tEntry = indexOnOrAfter(taiex, bars[entryIdx].date);
    if (tStart === -1 || tEntry === -1 || tDeadline < tStart) continue;

    const preExcess = pct(bars[deadlineIdx].close, bars[startIdx].close) - pct(taiex[tDeadline].close, taiex[tStart].close);

    const post: EarningsEvent["post"] = {};
    for (const h of HORIZONS) {
      const exitIdx = entryIdx + h - 1;
      const tExit = tEntry + h - 1;
      if (exitIdx >= bars.length || tExit >= taiex.length || tEntry < 1) {
        post[h] = null;
        continue;
      }
      const ret = pct(bars[exitIdx].close, bars[entryIdx].open);
      // 加權指數只有收盤可靠（DB裡的合成序列），用進場前一天收盤當起點
      const tRet = pct(taiex[tExit].close, taiex[tEntry - 1].close);
      post[h] = { ret, excess: ret - tRet };
    }

    const ma = taiexMa200[tEntry];
    events.push({
      ticker: stock.ticker,
      quarterEnd,
      deadline,
      epsYoy,
      turnaround,
      preExcess,
      post,
      bull: ma === null ? null : taiex[tEntry].close > ma,
    });
  }
  return events;
}

function epsBucket(e: EarningsEvent): string {
  if (e.turnaround === "toProfit") return "由虧轉盈";
  if (e.turnaround === "toLoss") return "由盈轉虧";
  if (e.epsYoy >= 50) return "大幅成長≥50%";
  if (e.epsYoy >= 15) return "成長15~50%";
  if (e.epsYoy > -15) return "持平±15%";
  if (e.epsYoy > -50) return "衰退15~50%";
  return "大幅衰退≤-50%";
}
const BUCKET_ORDER = ["大幅成長≥50%", "成長15~50%", "持平±15%", "衰退15~50%", "大幅衰退≤-50%", "由虧轉盈", "由盈轉虧"];

function postLine(label: string, events: EarningsEvent[], h: number): string {
  const xs = events.map((e) => e.post[h]).filter((x): x is { ret: number; excess: number } => x !== null);
  if (xs.length === 0) return `  ${label.padEnd(16)} N=     0`;
  const win = (xs.filter((x) => x.excess > 0).length / xs.length) * 100;
  return `  ${label.padEnd(16)} N=${String(xs.length).padStart(5)} 報酬${fmt(mean(xs.map((x) => x.ret)))} 超額平均${fmt(mean(xs.map((x) => x.excess)))} 超額中位數${fmt(median(xs.map((x) => x.excess)))} 跑贏大盤${win.toFixed(0).padStart(3)}%`;
}

// ---------------------------------------------------------------- main

async function main() {
  const stocks = await prisma.stock.findMany({
    where: { market: "TW", isActive: true, industry: { not: { contains: "ETF" } } },
    select: { id: true, ticker: true },
    orderBy: { ticker: "asc" },
  });
  // 只研究普通股（4碼代號），排除TAIEX/TPEX等合成序列與特別股
  const universe = stocks.filter((s) => /^\d{4}$/.test(s.ticker));

  if (process.argv.includes("--fetch")) {
    await fetchAll(universe.map((s) => s.ticker));
    return;
  }

  const taiexStock = await prisma.stock.findFirst({ where: { market: "TW", ticker: "TAIEX" } });
  if (!taiexStock) throw new Error("找不到TAIEX");
  const taiex = await loadPriceBars(taiexStock.id);
  const taiexMa200 = taiex.map((_, i) => (i < 199 ? null : mean(taiex.slice(i - 199, i + 1).map((b) => b.close))));

  const events: EarningsEvent[] = [];
  let cachedStocks = 0;
  for (const s of universe) {
    const cached = loadCache(s.ticker);
    if (!cached) continue;
    cachedStocks++;
    events.push(...buildEvents(cached, taiex, taiexMa200));
  }
  if (events.length === 0) {
    console.log("沒有快取資料，先跑 --fetch");
    return;
  }
  const quarters = [...new Set(events.map((e) => e.quarterEnd))].sort();
  console.log(`${cachedStocks}/${universe.length} 檔有快取，${events.length} 個財報事件（${quarters[0]} ~ ${quarters.at(-1)}），train/test 分界 ${TRAIN_TEST_SPLIT}（依公布期限）\n`);

  // A. 股價先反應：公布前超額報酬 vs EPS年增率（排除轉虧轉盈這種沒有實際百分比的）
  console.log("========== A. 股價會不會先反應財報（公布前超額報酬 vs EPS年增率，Spearman）==========");
  const ranked = events.filter((e) => e.turnaround === null);
  const corrOf = (xs: EarningsEvent[]) => (xs.length < 30 ? NaN : spearman(xs.map((e) => e.epsYoy), xs.map((e) => e.preExcess)));
  console.log(`  全期 ${corrOf(ranked).toFixed(3)}（N=${ranked.length}）  train ${corrOf(ranked.filter((e) => e.deadline < TRAIN_TEST_SPLIT)).toFixed(3)}  test ${corrOf(ranked.filter((e) => e.deadline >= TRAIN_TEST_SPLIT)).toFixed(3)}`);
  const years = [...new Set(ranked.map((e) => e.deadline.slice(0, 4)))].sort();
  console.log(`  逐年 ${years.map((y) => `${y}:${corrOf(ranked.filter((e) => e.deadline.startsWith(y))).toFixed(2)}`).join("  ")}`);
  console.log("  公布前超額報酬（依EPS年增率分組）：");
  for (const b of BUCKET_ORDER) {
    const xs = events.filter((e) => epsBucket(e) === b);
    if (xs.length > 0) console.log(`    ${b.padEnd(14)} N=${String(xs.length).padStart(5)} 平均${fmt(mean(xs.map((e) => e.preExcess)))} 中位數${fmt(median(xs.map((e) => e.preExcess)))}`);
  }

  // B. 公布後漂移
  for (const h of HORIZONS) {
    console.log(`\n========== B. 公布期限後進場 ${h}日（依EPS年增率分組）==========`);
    for (const b of BUCKET_ORDER) {
      const xs = events.filter((e) => epsBucket(e) === b);
      console.log(postLine(`${b}`, xs, h));
      console.log(postLine(`  └ train`, xs.filter((e) => e.deadline < TRAIN_TEST_SPLIT), h));
      console.log(postLine(`  └ test`, xs.filter((e) => e.deadline >= TRAIN_TEST_SPLIT), h));
      console.log(postLine(`  └ 大盤空頭`, xs.filter((e) => e.bull === false), h));
    }
    console.log(postLine("全部（對照）", events, h));
  }

  // C1. 財報好但股價還沒反應 vs 已經反應
  console.log("\n========== C1. 財報成長≥15%（含由虧轉盈）× 公布前股價有沒有反應 ==========");
  const good = events.filter((e) => e.epsYoy >= 15);
  const reacted = (e: EarningsEvent) => e.preExcess >= 10;
  const muted = (e: EarningsEvent) => e.preExcess < 0;
  for (const h of HORIZONS) {
    console.log(`  --- ${h}日 ---`);
    for (const [label, xs] of [
      ["已大漲(公布前超額≥10%)", good.filter(reacted)],
      ["沒反應(公布前跑輸大盤)", good.filter(muted)],
    ] as const) {
      console.log(postLine(label, xs, h));
      console.log(postLine(`  └ train`, xs.filter((e) => e.deadline < TRAIN_TEST_SPLIT), h));
      console.log(postLine(`  └ test`, xs.filter((e) => e.deadline >= TRAIN_TEST_SPLIT), h));
    }
  }
  console.log("\n  對照：財報衰退≤-15%（含由盈轉虧）× 公布前股價");
  const bad = events.filter((e) => e.epsYoy <= -15);
  for (const h of HORIZONS) {
    console.log(postLine(`${h}日 公布前已大跌(≤-10%)`, bad.filter((e) => e.preExcess <= -10), h));
    console.log(postLine(`${h}日 公布前還在漲(>0)`, bad.filter((e) => e.preExcess > 0), h));
  }

  // C2. 平台進場訊號 × 最近一季已公布的財報（只用DB有三大法人資料的期間）
  console.log("\n========== C2. 平台進場訊號 × 訊號當天最近一季已公布財報（DB資料期間）==========");
  const eventsByTicker = new Map<string, EarningsEvent[]>();
  for (const e of events) {
    const list = eventsByTicker.get(e.ticker) ?? [];
    list.push(e);
    eventsByTicker.set(e.ticker, list);
  }
  const signalRows: { bucket: string; signal: string; excess20: number; date: string }[] = [];
  for (const s of universe) {
    const stockEvents = eventsByTicker.get(s.ticker);
    if (!stockEvents) continue;
    stockEvents.sort((a, b) => a.deadline.localeCompare(b.deadline));
    const bars = await loadPriceBars(s.id);
    if (bars.length < 260) continue;
    const institutional = await loadInstitutionalDays(s.id);
    const days = buildSignalDays(bars, institutional);
    let prevSignal: string | null = null;
    for (let i = 0; i < bars.length; i++) {
      const signal = entrySignalOf(days.get(bars[i].date));
      const isNew = signal !== null && signal !== prevSignal;
      prevSignal = signal;
      if (!isNew || i + 20 >= bars.length) continue;
      // 訊號當天之前已經過了公布期限的最近一季
      const known = stockEvents.filter((e) => e.deadline < bars[i].date).at(-1);
      if (!known) continue;
      const entry = bars[i + 1];
      const exit = bars[i + 20];
      const tEntry = indexOnOrAfter(taiex, entry.date);
      const tExit = indexOnOrBefore(taiex, exit.date);
      if (tEntry < 1 || tExit < tEntry) continue;
      const ret = pct(exit.close, entry.open);
      signalRows.push({
        bucket: known.epsYoy >= 15 ? "財報成長" : known.epsYoy <= -15 ? "財報衰退" : "財報持平",
        signal,
        excess20: ret - pct(taiex[tExit].close, taiex[tEntry - 1].close),
        date: bars[i].date,
      });
    }
  }
  if (signalRows.length === 0) {
    console.log("  沒有訊號事件（DB沒有三大法人資料，或快取不足）");
  } else {
    const range = signalRows.map((r) => r.date).sort();
    console.log(`  訊號事件 ${signalRows.length} 筆（${range[0]} ~ ${range.at(-1)}），20日超額報酬：`);
    for (const signal of [...new Set(signalRows.map((r) => r.signal))].sort()) {
      const parts = ["財報成長", "財報持平", "財報衰退"].map((b) => {
        const xs = signalRows.filter((r) => r.signal === signal && r.bucket === b).map((r) => r.excess20);
        return xs.length === 0 ? `${b} N=0` : `${b} N=${xs.length} 平均${fmt(mean(xs)).trim()} 中位數${fmt(median(xs)).trim()}`;
      });
      console.log(`  ${signal.padEnd(14)} ${parts.join("  |  ")}`);
    }
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
