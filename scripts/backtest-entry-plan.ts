/**
 * 2026-12-29：條件式進場計畫回測（路線圖第22項）。比較「隔天開盤無條件買」跟各種條件式進場。
 * 只讀資料庫，不寫入任何資料。
 *
 * 用法：npx tsx scripts/backtest-entry-plan.ts        （對正式站：先設好DATABASE_URL環境變數）
 *
 * 做法：
 * - 訊號用正式環境的分類邏輯回溯重算（historicalSignals.ts），出場用績效驗證頁現行規則
 * - 每個訊號各自獨立評估，不管當時是否已持有，所有規則面對的是同一批訊號
 * - 條件式進場一定會漏掉一些訊號，只看買到的會有偏差，所以同時列：成交率、買到的平均報酬、
 *   沒買到的那些「如果開盤買」的報酬、以及沒買到算0%的每訊號平均
 * - 依訊號日期切前後兩段：用前段（train）選規則，後段（test）只用來檢查，不回頭調整
 * - 同一天的訊號高度相關，信賴區間用「整個月」為單位重抽，不把每筆當獨立樣本
 *
 * 限制：價格沒有還原除權息（除息日開低會被當成跳空）；存活者偏差（只有現在還在追蹤的股票）。
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { buildSignalDays, loadInstitutionalDays, loadPriceBars, SIGNAL_WARMUP_DAYS } from "../src/lib/trend/tw/historicalSignals";
import { entrySignalOf, evaluatePosition, type SimBar } from "../src/lib/trend/tw/trackRecordSim";
import { ENTRY_SIGNAL_LABEL, ROUND_TRIP_COST_PCT, TRACK_RECORD_EXIT_RULE as EXIT, type EntrySignal } from "../src/lib/trend/tw/trackRecordMeta";
import { calculateSupportResistance } from "../src/lib/trend/tw/supportResistance";
import { calculateInstitutionalCostBasis } from "../src/lib/trend/tw/institutionalCostBasis";
import { BUY_AT_OPEN, buildEntryZone, resolveEntry, type EntryRule, type EntryZone, type ZoneSpec } from "../src/lib/trend/tw/entryPlan";

const COST_PCT = ROUND_TRIP_COST_PCT;
/** 開盤跟前一天收盤差超過這個%，是除權／分割／減資，不是市場跳空，排除 */
const MAX_VALID_GAP_PCT = 10.5;
const MIN_FILL_RATE = 0.5;
const BOOTSTRAP_RUNS = 1000;

interface Result {
  ret: number;
  excess: number | null;
}
interface SignalEvent {
  date: string;
  signal: EntrySignal;
  gapPct: number;
  belowSupport: boolean;
  /** 底部型態、開盤還沒過突破價 */
  beforeBreakout: boolean;
  /** 隔天開盤相對各種進場區間（ZONES）的位置，null＝那天算不出區間 */
  zonePosition: ("above" | "inside" | "below" | null)[];
  /** 各規則的結果，null＝沒買到 */
  byRule: (Result | null)[];
}

const ZONES: ZoneSpec[] = [
  ...[1, 10].flatMap((lookbackDays) => [1.5, 2].map((minVolumeRatio) => ({ source: "volumeBar" as const, lookbackDays, minVolumeRatio }))),
  ...(["trustCost", "foreignCost"] as const).flatMap((source) => [3, 5, 10].map((bandPct) => ({ source, bandPct }))),
];
const zoneLabel = (z: ZoneSpec) =>
  z.source === "volumeBar"
    ? `${z.lookbackDays === 1 ? "訊號日" : `近${z.lookbackDays}日`}${z.minVolumeRatio}倍量K棒`
    : `${z.source === "trustCost" ? "投信" : "外資"}成本±${z.bandPct}%`;

function buildRules(): EntryRule[] {
  const ups: Partial<EntryRule>[] = [{}];
  for (const maxGapUpPct of [0, 1, 2, 3, 5])
    for (const gapUpAction of ["skip", "limitClose", "limitCap"] as const) {
      if (maxGapUpPct === 0 && gapUpAction === "limitCap") continue; // 上限0%時跟limitClose相同
      ups.push({ maxGapUpPct, gapUpAction });
    }
  const downs: Partial<EntryRule>[] = [{}];
  for (const maxGapDownPct of [1, 2, 3])
    for (const gapDownAction of ["skip", "reclaimClose"] as const) downs.push({ maxGapDownPct, gapDownAction });
  const rules: EntryRule[] = [];
  for (const up of ups)
    for (const down of downs)
      for (const skipBelowSupport of [false, true])
        for (const waitForBreakout of [false, true]) rules.push({ ...BUY_AT_OPEN, ...up, ...down, skipBelowSupport, waitForBreakout });
  // 進場區間單獨測，不跟上面的條件相乘，避免組合太多、挑到運氣好的
  for (const zone of ZONES)
    for (const aboveZone of ["skip", "limitTop"] as const)
      for (const belowZone of ["skip", "allow"] as const) rules.push({ ...BUY_AT_OPEN, zone, aboveZone, belowZone });
  return rules; // 第一個就是BUY_AT_OPEN
}

function label(r: EntryRule): string {
  const parts: string[] = [];
  if (r.maxGapUpPct !== null) {
    const act = { skip: "放棄", limitClose: "掛昨收等拉回", limitCap: "掛上限價等拉回" }[r.gapUpAction];
    parts.push(`開高>${r.maxGapUpPct}%${act}`);
  }
  if (r.maxGapDownPct !== null) parts.push(`開低>${r.maxGapDownPct}%${r.gapDownAction === "skip" ? "放棄" : "漲回昨收才買"}`);
  if (r.skipBelowSupport) parts.push("破支撐放棄");
  if (r.waitForBreakout) parts.push("型態等突破");
  if (r.zone) parts.push(`${zoneLabel(r.zone)}：高於區間${r.aboveZone === "skip" ? "放棄" : "掛上緣等拉回"}、低於區間${r.belowZone === "skip" ? "放棄" : "照買"}`);
  return parts.join("、") || "開盤直接買（現行）";
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
const pct = (v: number) => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(2)}%` : "—").padStart(8);
const excessOf = (rs: Result[]) => rs.flatMap((r) => (r.excess === null ? [] : [r.excess]));

function summarize(events: SignalEvent[], ri: number) {
  const filled: Result[] = [];
  const missedBaseline: Result[] = [];
  for (const e of events) {
    const r = e.byRule[ri];
    if (r) filled.push(r);
    else if (e.byRule[0]) missedBaseline.push(e.byRule[0]);
  }
  const fillRate = events.length ? filled.length / events.length : 0;
  const rets = filled.map((r) => r.ret);
  return {
    n: filled.length,
    fillRate,
    avg: mean(rets),
    median: [...rets].sort((a, b) => a - b)[Math.floor(rets.length / 2)] ?? NaN,
    win: rets.length ? (rets.filter((v) => v > 0).length / rets.length) * 100 : NaN,
    excess: mean(excessOf(filled)),
    missedExcess: mean(excessOf(missedBaseline)),
    perSignal: mean(rets) * fillRate,
  };
}
type Summary = ReturnType<typeof summarize>;
const line = (s: Summary) =>
  `買到${String(s.n).padStart(6)}筆(${(s.fillRate * 100).toFixed(0).padStart(3)}%) 平均${pct(s.avg)} 中位${pct(s.median)} 勝率${s.win.toFixed(1).padStart(5)}% 超額${pct(s.excess)} ｜沒買到的超額${pct(s.missedExcess)} ｜每訊號${pct(s.perSignal)}`;

/** 規則「買到的平均超額」減現行的差距，以月為單位重抽的95%區間 */
function improvementCi(events: SignalEvent[], ri: number): [number, number] {
  const months = new Map<string, [number, number, number, number]>();
  for (const e of events) {
    const m = months.get(e.date.slice(0, 7)) ?? [0, 0, 0, 0];
    const rule = e.byRule[ri]?.excess;
    const base = e.byRule[0]?.excess;
    if (rule != null) {
      m[0] += rule;
      m[1]++;
    }
    if (base != null) {
      m[2] += base;
      m[3]++;
    }
    months.set(e.date.slice(0, 7), m);
  }
  const blocks = [...months.values()];
  let seed = 42; // 固定種子，重跑結果一致
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const diffs: number[] = [];
  for (let k = 0; k < BOOTSTRAP_RUNS; k++) {
    const t = [0, 0, 0, 0];
    for (let i = 0; i < blocks.length; i++) blocks[Math.floor(rand() * blocks.length)].forEach((v, j) => (t[j] += v));
    if (t[1] && t[3]) diffs.push(t[0] / t[1] - t[2] / t[3]);
  }
  diffs.sort((a, b) => a - b);
  return [diffs[Math.floor(diffs.length * 0.025)] ?? NaN, diffs[Math.floor(diffs.length * 0.975)] ?? NaN];
}

async function main() {
  const rules = buildRules();
  const stocks = await prisma.stock.findMany({
    where: { market: "TW", isActive: true, ticker: { not: "TAIEX" }, NOT: { industry: { contains: "ETF" } } },
    select: { id: true },
    orderBy: { ticker: "asc" },
  });
  const taiex = await prisma.stock.findUnique({ where: { market_ticker: { market: "TW", ticker: "TAIEX" } }, select: { id: true } });
  const taiexByDate = new Map((taiex ? await loadPriceBars(taiex.id) : []).map((b) => [b.date, b]));

  const events: SignalEvent[] = [];
  let used = 0;
  let seen = 0;
  for (const stock of stocks) {
    if (++seen % 50 === 0) console.error(`...${seen}/${stocks.length} 檔`);
    const bars = await loadPriceBars(stock.id);
    if (bars.length < SIGNAL_WARMUP_DAYS + 40) continue;
    const institutional = await loadInstitutionalDays(stock.id);
    if (institutional.length === 0) continue;
    used++;

    const days = buildSignalDays(bars, institutional);
    const closes = bars.map((b) => b.close);
    const instByDate = new Map(institutional.map((d) => [d.date, d]));
    const costAt = (i: number, key: "foreignNetBuyShares" | "investTrustNetBuyShares") =>
      calculateInstitutionalCostBasis(
        bars.slice(Math.max(0, i - 59), i + 1).map((b) => ({ closePrice: b.close, netBuyShares: instByDate.get(b.date)?.[key] ?? 0 })),
      ).costBasis;
    let prev: EntrySignal | null = null;
    // 訊號之後要有完整的最長持有期。不能只排除「還沒出場」的：近期訊號裡已經出場的多半是
    // 很快獲利觸發移動停利的，只留它們會高估近期表現
    for (let i = SIGNAL_WARMUP_DAYS; i + 1 + EXIT.maxHoldingDays < bars.length; i++) {
      const day = days.get(bars[i].date);
      const signal = entrySignalOf(day);
      const isNew = signal !== null && signal !== prev;
      prev = signal;
      if (!isNew || !day) continue;

      const next = bars[i + 1];
      const signalClose = closes[i];
      if (!(signalClose > 0) || !(next.open > 0) || !(next.low > 0)) continue;
      const gapPct = ((next.open - signalClose) / signalClose) * 100;
      if (Math.abs(gapPct) > MAX_VALID_GAP_PCT) continue;

      const isPattern = signal === "bottomPattern";
      const target = isPattern && EXIT.patternTakeProfit ? day.bottomPatternTargetPrice : null;
      const breakoutLevel = isPattern ? (day.bottomPatternBreakoutLevel ?? null) : null;
      const support = calculateSupportResistance(closes.slice(Math.max(0, i - 60), i + 1))?.support ?? null;

      const history = bars.slice(Math.max(0, i - 40), i + 1);
      const cost = { trust: costAt(i, "investTrustNetBuyShares"), foreign: costAt(i, "foreignNetBuyShares") };
      const zones = new Map<ZoneSpec, EntryZone | null>(ZONES.map((z) => [z, buildEntryZone(z, history, cost)]));

      // 只留算移動停利均線、最長持有期需要的範圍
      const from = Math.max(0, i + 1 - (EXIT.trailingMa ?? 0));
      const window = bars.slice(from, i + 1 + EXIT.maxHoldingDays + 1);
      const outcome = (price: number, at: "open" | "intraday"): Result | "unfinished" => {
        // 盤中才買到時，當天最高價可能發生在買進之前，不能拿來算停利
        const w: SimBar[] =
          at === "open" ? window : window.map((b, k) => (k === i + 1 - from ? { ...b, high: Math.max(price, b.close) } : b));
        const ev = evaluatePosition(w, next.date, price, EXIT, target, null);
        if (!ev.exit || ev.exit.price === null || ev.exit.fillDate === null) return "unfinished";
        const ret = ((ev.exit.price - price) / price) * 100 - COST_PCT;
        const tIn = taiexByDate.get(next.date);
        const tOut = taiexByDate.get(ev.exit.fillDate);
        return { ret, excess: tIn && tOut ? ret - ((tOut.close - tIn.open) / tIn.open) * 100 : null };
      };

      // 正常不會有沒走完的（上面已保留完整持有期），保險起見遇到就整筆排除，不只排除某些規則
      const cache = new Map<string, Result | "unfinished">();
      let unfinished = false;
      const byRule = rules.map((rule) => {
        const fill = resolveEntry(rule, { signalClose, support, breakoutLevel, zone: rule.zone ? zones.get(rule.zone) : null }, next);
        if (!fill) return null;
        const key = `${fill.at}:${fill.price}`;
        let r = cache.get(key);
        if (!r) cache.set(key, (r = outcome(fill.price, fill.at)));
        if (r === "unfinished") {
          unfinished = true;
          return null;
        }
        return r;
      });
      if (unfinished || !byRule[0]) continue;
      events.push({
        date: bars[i].date,
        signal,
        gapPct,
        belowSupport: support !== null && next.open < support,
        beforeBreakout: breakoutLevel !== null && next.open < breakoutLevel,
        zonePosition: ZONES.map((z) => {
          const zone = zones.get(z);
          return !zone ? null : next.open > zone.high ? "above" : next.open < zone.low ? "below" : "inside";
        }),
        byRule,
      });
    }
  }
  if (events.length < 100) {
    console.log(`只有 ${events.length} 筆訊號，資料不足，無法比較`);
    return;
  }

  events.sort((a, b) => a.date.localeCompare(b.date));
  const split = events[Math.floor(events.length / 2)].date;
  const train = events.filter((e) => e.date < split);
  const test = events.filter((e) => e.date >= split);
  console.log(`股票 ${used} 檔，訊號 ${events.length} 筆（${events[0].date} ~ ${events.at(-1)!.date}），報酬已扣成本 ${COST_PCT}%`);
  console.log(`train ${train.length} 筆 / test ${test.length} 筆，分界 ${split}；共比較 ${rules.length} 種規則`);

  console.log("\n=== 1. 隔天開盤的位置，跟「開盤直接買」後來的報酬有沒有關係 ===");
  const buckets: [string, (e: SignalEvent) => boolean][] = [
    ["開低超過3%", (e) => e.gapPct < -3],
    ["開低1~3%", (e) => e.gapPct >= -3 && e.gapPct < -1],
    ["平盤±1%", (e) => e.gapPct >= -1 && e.gapPct <= 1],
    ["開高1~3%", (e) => e.gapPct > 1 && e.gapPct <= 3],
    ["開高3~5%", (e) => e.gapPct > 3 && e.gapPct <= 5],
    ["開高超過5%", (e) => e.gapPct > 5],
    ["開盤破支撐", (e) => e.belowSupport],
    ["型態未突破", (e) => e.beforeBreakout],
  ];
  const signals = Object.keys(ENTRY_SIGNAL_LABEL) as EntrySignal[];
  for (const signal of [null, ...signals]) {
    console.log(`\n[${signal ? ENTRY_SIGNAL_LABEL[signal] : "全部訊號"}]`);
    for (const [name, match] of buckets) {
      const cells = [train, test].map((part) => {
        const x = excessOf(part.filter((e) => (!signal || e.signal === signal) && match(e)).map((e) => e.byRule[0]!));
        return `N=${String(x.length).padStart(5)} 超額${pct(mean(x))}`;
      });
      console.log(`  ${name.padEnd(8, "　")} train ${cells[0]}   test ${cells[1]}`);
    }
  }

  console.log("\n=== 1b. 開盤在進場區間的上面／裡面／下面，後來的報酬有沒有差（開盤直接買）===");
  console.log("要支持「超過區間不追高」，「上面」的超額應該在train跟test都明顯比「裡面」差");
  ZONES.forEach((z, zi) => {
    const has = events.filter((e) => e.zonePosition[zi] !== null).length;
    console.log(`\n[${zoneLabel(z)}] 有區間的訊號 ${((has / events.length) * 100).toFixed(0)}%`);
    for (const [pos, name] of [["above", "上面"], ["inside", "裡面"], ["below", "下面"]] as const) {
      const cells = [train, test].map((part) => {
        const x = excessOf(part.filter((e) => e.zonePosition[zi] === pos).map((e) => e.byRule[0]!));
        return `N=${String(x.length).padStart(5)} 超額${pct(mean(x))}`;
      });
      console.log(`  ${name} train ${cells[0]}   test ${cells[1]}`);
    }
  });

  console.log("\n=== 2. 單一條件的效果（其他維持開盤直接買）===");
  const single = rules
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => [r.maxGapUpPct !== null, r.maxGapDownPct !== null, r.skipBelowSupport, r.waitForBreakout, r.zone !== null].filter(Boolean).length <= 1);
  for (const { r, i } of single) {
    console.log(`\n${label(r)}\n  train ${line(summarize(train, i))}\n  test  ${line(summarize(test, i))}`);
  }

  console.log(`\n=== 3. 用train選規則、test驗證（成交率至少${MIN_FILL_RATE * 100}%，以買到的平均超額排名）===`);
  for (const signal of [null, ...signals]) {
    const pick = (part: SignalEvent[]) => (signal ? part.filter((e) => e.signal === signal) : part);
    const [tr, te] = [pick(train), pick(test)];
    console.log(`\n[${signal ? ENTRY_SIGNAL_LABEL[signal] : "全部訊號"}] train ${tr.length} / test ${te.length}`);
    if (tr.length < 200 || te.length < 200) {
      console.log("  前後段任一不到200筆，不選規則");
      continue;
    }
    console.log(`  現行\n    train ${line(summarize(tr, 0))}\n    test  ${line(summarize(te, 0))}`);
    const ranked = rules
      .map((r, i) => ({ r, i, s: summarize(tr, i) }))
      .filter((x) => x.i !== 0 && x.s.fillRate >= MIN_FILL_RATE)
      .sort((a, b) => b.s.excess - a.s.excess);
    ranked.slice(0, 3).forEach(({ r, i, s }, k) => {
      const t = summarize(te, i);
      const [lo, hi] = improvementCi(te, i);
      const verdict = lo > 0 && t.perSignal > 0 ? "test仍優於現行" : hi < 0 ? "test比現行差" : "test看不出差別";
      console.log(`  train第${k + 1}名：${label(r)}\n    train ${line(s)}\n    test  ${line(t)}\n    test超額比現行多 ${pct(t.excess - summarize(te, 0).excess)}，95%區間 ${pct(lo)} ~ ${pct(hi)} → ${verdict}`);
    });
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
