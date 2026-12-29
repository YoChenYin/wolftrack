import { prisma } from "@/lib/prisma";
import { stripCompanySuffix } from "@/lib/formatCompanyName";
import { REPORT_WINDOW_DAYS } from "./types";

/**
 * 2026-12-29：「法人在看什麼」——把近30天的法人報告彙整成三件事：最常點名哪些股票、在等什麼條件發生、
 * 反覆出現的關鍵字；再跟外資投信近20個交易日實際買賣超放在一起，看說的跟做的是不是同一個方向。
 * 只整理事實，不做推薦。
 */
const FLOW_TRADING_DAYS = 20;
const MAX_STOCKS = 12;
const MAX_FLOW_STOCKS = 8;
const MAX_CONDITIONS = 6;
const MAX_TAGS = 14;

export interface FlowStock {
  ticker: string;
  name: string;
  /** 近20個交易日淨買賣超金額，單位億元 */
  foreign: number;
  trust: number;
}
export interface FocusStock extends Omit<FlowStock, "foreign" | "trust"> {
  count: number;
  bullish: number;
  bearish: number;
  role: string | null;
  latestDate: string;
  flow: { foreign: number; trust: number } | null;
}
export interface WatchCondition {
  postId: string;
  date: string;
  theme: string;
  sourceUrl: string;
  /** 報告認為要看到什麼才算成立 */
  trigger: string | null;
  bottleneck: string | null;
}
export interface MarketFocus {
  articleCount: number;
  flowAsOf: string | null;
  stocks: FocusStock[];
  conditions: WatchCondition[];
  tags: { tag: string; count: number }[];
  topBuys: (FlowStock & { mentioned: boolean })[];
}

export async function queryMarketFocus(): Promise<MarketFocus> {
  const cutoff = new Date(Date.now() - REPORT_WINDOW_DAYS * 86_400_000);
  const [articles, flows] = await Promise.all([
    prisma.institutionalReportArticle.findMany({
      where: { publishDate: { gte: cutoff }, signal: { not: null } },
      orderBy: { publishDate: "desc" },
      include: { mentions: { include: { stock: { select: { ticker: true, companyName: true } } } } },
    }),
    // 欄位名叫shares但存的是「張」：張數×1000股×收盤價÷1億＝億元
    prisma.$queryRaw<{ ticker: string; name: string; foreign: number; trust: number; asof: Date }[]>`
      WITH days AS (
        SELECT DISTINCT trade_date FROM tw_institutional_trading
        WHERE trade_date >= (SELECT MAX(trade_date) FROM tw_institutional_trading) - 60 ORDER BY trade_date DESC LIMIT ${FLOW_TRADING_DAYS}
      )
      SELECT s.ticker, s.company_name AS name, MAX(i.trade_date) AS asof,
             (SUM(i.foreign_net_buy_shares * p.close) / 100000)::float AS foreign,
             (SUM(i.invest_trust_net_buy_shares * p.close) / 100000)::float AS trust
      FROM tw_institutional_trading i
      JOIN days d ON d.trade_date = i.trade_date
      JOIN tw_daily_price p ON p.stock_id = i.stock_id AND p.trade_date = i.trade_date
      JOIN stocks s ON s.id = i.stock_id
      WHERE s.market = 'TW' AND s.is_active AND s.industry NOT LIKE '%ETF%'
      GROUP BY s.id`,
  ]);
  const flowByTicker = new Map(flows.map((f) => [f.ticker, f]));

  const stocks = new Map<string, FocusStock>();
  const tagCounts = new Map<string, number>();
  for (const a of articles) {
    for (const tag of new Set(Array.isArray(a.tags) ? (a.tags as string[]) : [])) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    const seen = new Set<string>();
    for (const m of a.mentions) {
      if (!m.stock || seen.has(m.stock.ticker)) continue;
      seen.add(m.stock.ticker);
      const flow = flowByTicker.get(m.stock.ticker);
      const s = stocks.get(m.stock.ticker) ?? {
        ticker: m.stock.ticker,
        name: stripCompanySuffix(m.stock.companyName),
        count: 0,
        bullish: 0,
        bearish: 0,
        role: null,
        latestDate: a.publishDate.toISOString().slice(0, 10),
        flow: flow ? { foreign: flow.foreign, trust: flow.trust } : null,
      };
      s.count++;
      if (m.sentiment === "bullish") s.bullish++;
      if (m.sentiment === "bearish") s.bearish++;
      s.role ??= m.role;
      stocks.set(m.stock.ticker, s);
    }
  }

  return {
    articleCount: articles.length,
    flowAsOf: flows.length ? new Date(Math.max(...flows.map((f) => f.asof.getTime()))).toISOString().slice(0, 10) : null,
    stocks: [...stocks.values()].sort((a, b) => b.count - a.count || b.latestDate.localeCompare(a.latestDate)).slice(0, MAX_STOCKS),
    conditions: articles
      .filter((a) => a.industryTheme && (a.bullTrigger || a.bearBottleneck))
      .slice(0, MAX_CONDITIONS)
      .map((a) => ({
        postId: a.postId,
        date: a.publishDate.toISOString().slice(0, 10),
        theme: a.industryTheme!,
        sourceUrl: a.sourceUrl,
        trigger: a.bullTrigger,
        bottleneck: a.bearBottleneck,
      })),
    tags: [...tagCounts]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_TAGS)
      .map(([tag, count]) => ({ tag, count })),
    topBuys: flows
      .filter((f) => f.foreign + f.trust > 0)
      .sort((a, b) => b.foreign + b.trust - (a.foreign + a.trust))
      .slice(0, MAX_FLOW_STOCKS)
      .map((f) => ({ ticker: f.ticker, name: stripCompanySuffix(f.name), foreign: f.foreign, trust: f.trust, mentioned: stocks.has(f.ticker) })),
  };
}
