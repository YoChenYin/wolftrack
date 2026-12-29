import { prisma } from "@/lib/prisma";
import { EARNINGS_WINDOW_DAYS, REPORT_WINDOW_DAYS, type StockAttention } from "./types";

/** 同一季常連開好幾場（各券商邀請），隔這麼久才算「上一季」，拿來判斷語氣有沒有轉正 */
const PREVIOUS_QUARTER_GAP_DAYS = 45;
const DAY_MS = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

export async function queryStockAttention(stockIds: number[]): Promise<Map<number, StockAttention>> {
  const result = new Map<number, StockAttention>();
  if (stockIds.length === 0) return result;
  const ids = [...new Set(stockIds)];
  const now = Date.now();

  const [mentions, calls] = await Promise.all([
    prisma.institutionalReportMention.findMany({
      where: { stockId: { in: ids }, article: { publishDate: { gte: new Date(now - REPORT_WINDOW_DAYS * DAY_MS) } } },
      select: { stockId: true, articleId: true, sentiment: true, article: { select: { title: true, publishDate: true } } },
      orderBy: { article: { publishDate: "desc" } },
    }),
    prisma.earningsCallAnalysis.findMany({
      where: { stockId: { in: ids }, signal: { not: null }, conferenceDate: { gte: new Date(now - 2 * EARNINGS_WINDOW_DAYS * DAY_MS) } },
      select: { stockId: true, conferenceDate: true, signal: true },
      orderBy: { conferenceDate: "desc" },
    }),
  ]);

  const entry = (id: number) => {
    const e = result.get(id) ?? { reports: null, earnings: null };
    result.set(id, e);
    return e;
  };

  const counted = new Set<string>(); // 同一篇文章重複點名同一檔只算一次
  for (const m of mentions) {
    const key = `${m.stockId}:${m.articleId}`;
    if (counted.has(key)) continue;
    counted.add(key);
    const e = entry(m.stockId!);
    e.reports ??= { count: 0, bullish: 0, bearish: 0, latestDate: iso(m.article.publishDate), latestTitle: m.article.title };
    e.reports.count++;
    if (m.sentiment === "bullish") e.reports.bullish++;
    if (m.sentiment === "bearish") e.reports.bearish++;
  }

  const callsByStock = new Map<number, typeof calls>();
  for (const c of calls) callsByStock.set(c.stockId, [...(callsByStock.get(c.stockId) ?? []), c]);
  for (const [stockId, list] of callsByStock) {
    const latest = list[0];
    if (now - latest.conferenceDate.getTime() > EARNINGS_WINDOW_DAYS * DAY_MS) continue;
    const previous = list.find((c) => latest.conferenceDate.getTime() - c.conferenceDate.getTime() >= PREVIOUS_QUARTER_GAP_DAYS * DAY_MS);
    entry(stockId).earnings = {
      date: iso(latest.conferenceDate),
      signal: latest.signal!,
      turnedPositive: latest.signal === "positive" && previous !== undefined && previous.signal !== "positive",
    };
  }
  return result;
}
