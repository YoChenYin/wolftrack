import { prisma } from "@/lib/prisma";
import { matchTrackedTwStock } from "@/lib/youtube/resolveStockMention";
import { EARNINGS_TEXT_FIELDS, LEAK_MARKERS, PLACEHOLDER_VALUES, repairEarningsFields } from "./repairEarningsCall";

/**
 * 2026-12-29：修復已經存進DB的解析結果，不重新呼叫LLM。接在各自的排程前面跑，修過的不會再被選到
 * （連不到的個股提及除外，之後新增追蹤那檔股票時就能補上）。
 */

/** 法說會欄位外漏／佔位字，見repairEarningsCall.ts */
export async function repairStoredEarningsCalls(): Promise<number> {
  const rows = await prisma.earningsCallAnalysis.findMany({
    where: {
      signal: { not: null },
      OR: EARNINGS_TEXT_FIELDS.flatMap((f) => [...LEAK_MARKERS.map((m) => ({ [f]: { contains: m } })), { [f]: { in: PLACEHOLDER_VALUES } }]),
    },
  });
  let fixed = 0;
  for (const row of rows) {
    const next = repairEarningsFields(row);
    if (next.signal === row.signal && EARNINGS_TEXT_FIELDS.every((f) => next[f] === row[f])) continue;
    await prisma.earningsCallAnalysis.update({ where: { id: row.id }, data: next });
    fixed++;
  }
  return fixed;
}

/** 法人報告提及個股沒連到stockId的（多半是「昇達科（3491）」這種寫法），只比對已追蹤的股票、不新增 */
export async function relinkReportMentions(): Promise<number> {
  const rows = await prisma.institutionalReportMention.findMany({
    where: { stockId: null },
    select: { id: true, rawNameOrTicker: true },
  });
  if (rows.length === 0) return 0;
  const stocks = await prisma.stock.findMany({ where: { market: "TW" }, select: { id: true, ticker: true, companyName: true } });
  let linked = 0;
  for (const row of rows) {
    const stockId = matchTrackedTwStock(row.rawNameOrTicker, stocks);
    if (stockId === null) continue;
    await prisma.institutionalReportMention.update({ where: { id: row.id }, data: { stockId, resolutionNote: null } });
    linked++;
  }
  return linked;
}
