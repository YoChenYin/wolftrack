import { prisma } from "@/lib/prisma";
import { fetchKrCreditBalance, fetchKrIndex, getDataGoKrServiceKey } from "./dataGoKrClient";

/** 第一次同步往回抓到這天（API實際可回溯範圍可能更短，抓不到的日期就是沒有） */
const BACKFILL_START = "2016-01-01";
/** 增量同步時多往回抓幾天，補前一次同步時還沒更新的日期 */
const RESYNC_OVERLAP_DAYS = 10;
/** 信用融資餘額原始單位假設是百萬韓元（見 dataGoKrClient.ts） */
const MARGIN_UNIT_WON = 1_000_000;
/** KOSPI融資餘額/上市市值的合理範圍（%），歷史上大約0.3~1.5%；超出代表單位假設錯了 */
const PLAUSIBLE_RATIO_PCT: [number, number] = [0.05, 10];

export interface KrLeverageSyncResult {
  skipped?: string;
  written: number;
  latestDate: string | null;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * 同步韓股槓桿水位資料（信用融資餘額＋KOSPI/KOSDAQ指數與市值）到 kr_market_daily。
 * 第一次跑會回補到 BACKFILL_START，之後只補最新一筆之後的增量。沒有設定 DATA_GO_KR_SERVICE_KEY
 * 時直接跳過（不算失敗），讓總經排程裡其他序列照常同步。
 */
export async function syncKrLeverage(): Promise<KrLeverageSyncResult> {
  if (!getDataGoKrServiceKey()) return { skipped: "沒有設定 DATA_GO_KR_SERVICE_KEY", written: 0, latestDate: null };

  const latest = await prisma.krMarketDaily.findFirst({ where: { marginKospi: { not: null } }, orderBy: { tradeDate: "desc" } });
  const begin = latest ? addDays(latest.tradeDate.toISOString().slice(0, 10), -RESYNC_OVERLAP_DAYS) : BACKFILL_START;
  const end = new Date().toISOString().slice(0, 10);

  const [credit, kospi, kosdaq] = await Promise.all([
    fetchKrCreditBalance(begin, end),
    fetchKrIndex("코스피", begin, end),
    fetchKrIndex("코스닥", begin, end),
  ]);

  const kospiByDate = new Map(kospi.map((d) => [d.date, d]));
  const kosdaqByDate = new Map(kosdaq.map((d) => [d.date, d]));

  // 單位檢查：用最新一個兩邊都有資料的日期
  const check = [...credit].reverse().find((c) => kospiByDate.get(c.date)?.marketCap);
  if (check) {
    const cap = kospiByDate.get(check.date)!.marketCap!;
    const ratioPct = ((check.marginKospi * MARGIN_UNIT_WON) / cap) * 100;
    if (ratioPct < PLAUSIBLE_RATIO_PCT[0] || ratioPct > PLAUSIBLE_RATIO_PCT[1]) {
      throw new Error(
        `[kr-leverage] 單位檢查失敗：${check.date} KOSPI融資餘額原始值 ${check.marginKospi}、上市市值 ${cap}，換算比例 ${ratioPct.toFixed(4)}% 不在合理範圍，確認 MARGIN_UNIT_WON 的單位假設`
      );
    }
  }

  const dates = [...new Set([...credit.map((c) => c.date), ...kospi.map((d) => d.date), ...kosdaq.map((d) => d.date)])].sort();
  const creditByDate = new Map(credit.map((c) => [c.date, c]));
  let written = 0;
  for (const date of dates) {
    const c = creditByDate.get(date);
    const k = kospiByDate.get(date);
    const q = kosdaqByDate.get(date);
    const data = {
      ...(c ? { marginKospi: BigInt(Math.round(c.marginKospi * MARGIN_UNIT_WON)), marginKosdaq: BigInt(Math.round(c.marginKosdaq * MARGIN_UNIT_WON)) } : {}),
      ...(k ? { kospiClose: k.close, kospiMarketCap: k.marketCap !== null ? BigInt(Math.round(k.marketCap)) : null } : {}),
      ...(q ? { kosdaqClose: q.close, kosdaqMarketCap: q.marketCap !== null ? BigInt(Math.round(q.marketCap)) : null } : {}),
    };
    await prisma.krMarketDaily.upsert({
      where: { tradeDate: new Date(date) },
      update: data,
      create: { tradeDate: new Date(date), ...data },
    });
    written++;
  }
  return { written, latestDate: dates.at(-1) ?? null };
}
