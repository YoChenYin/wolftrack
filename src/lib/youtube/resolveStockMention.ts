import { prisma } from "@/lib/prisma";
import { fetchFinMindStockInfo } from "@/lib/marketData/finmindClient";
import { fetchTwCompanyShortNames } from "@/lib/marketData/twCompanyNames";
import { stripCompanySuffix } from "@/lib/formatCompanyName";

const TICKER_PATTERN = /^[0-9]{4,6}[A-Z]?$/;
/** 找不到對應SectorMapping.sectorNameZh時的保底分類（已在seedTw.ts驗證存在，不用新建） */
const FALLBACK_SECTOR_CODE = "TW20";

/**
 * 拆開「昇達科（3491）」「萊德光電-KY-(7717)」這種名稱＋代號寫在一起的提及。2026-12-29：玉山的文章
 * 全部這樣寫，原本整串拿去比對名稱或代號都不會中，正式站的法人報告因此沒有任何一檔連到個股。
 */
export function splitNameAndTicker(raw: string): { name: string; ticker: string | null } {
  const text = raw.trim();
  if (TICKER_PATTERN.test(text)) return { name: text, ticker: text };
  const m = text.match(/^(.*?)[-\s]*[(（]\s*([0-9]{4,6}[A-Z]?)(?:\.TWO?)?\s*[)）]$/) ?? null;
  return m ? { name: m[1].trim(), ticker: m[2] } : { name: text, ticker: null };
}

/** 只比對已追蹤的台股，代號優先；找不到回傳null */
export function matchTrackedTwStock(raw: string, stocks: { id: number; ticker: string; companyName: string }[]): number | null {
  const { name, ticker } = splitNameAndTicker(raw);
  if (ticker) return stocks.find((s) => s.ticker === ticker)?.id ?? null;
  return stocks.find((s) => stripCompanySuffix(s.companyName) === name)?.id ?? null;
}

export interface ResolvedMention {
  stockId: number | null;
  isNewStock: boolean;
  resolutionNote: string | null;
}

let finMindRegistryCache: Awaited<ReturnType<typeof fetchFinMindStockInfo>> | null = null;

async function getFinMindRegistry() {
  if (!finMindRegistryCache) {
    finMindRegistryCache = await fetchFinMindStockInfo();
  }
  return finMindRegistryCache;
}

/** 2026-07-26：TWSE/TPEx官方簡稱，比FinMind全名更貼近平常講的名字，見 twCompanyNames.ts */
let shortNameCache: Map<string, string> | null = null;

async function getShortNames() {
  if (!shortNameCache) {
    shortNameCache = await fetchTwCompanyShortNames();
  }
  return shortNameCache;
}

/**
 * 把LLM從逐字稿抽出的原始個股名稱/代號解析成內部stockId。刻意保守：只有「唯一明確匹配」
 * 才自動insert新股，模糊/多筆候選一律留白（stockId=null + resolutionNote）交由人工比對，
 * 不做fuzzy match硬猜（呼應這個專案「不能盲目相信爬到的ticker/name」的既有原則）。
 * US個股提及只比對已追蹤清單，絕不自動新增。
 */
export async function resolveStockMention(
  rawNameOrTicker: string,
  market: "TW" | "US" | "unknown"
): Promise<ResolvedMention> {
  const raw = rawNameOrTicker.trim();

  if (market === "US") {
    const stock = await prisma.stock.findFirst({ where: { market: "US", ticker: raw } });
    return stock
      ? { stockId: stock.id, isNewStock: false, resolutionNote: null }
      : { stockId: null, isNewStock: false, resolutionNote: "US個股，且不在已追蹤清單中，不自動新增" };
  }

  // market === "TW" || "unknown"：視同TW（絕大多數情況）
  const existingTwStocks = await prisma.stock.findMany({
    where: { market: "TW" },
    select: { id: true, ticker: true, companyName: true },
  });
  const trackedId = matchTrackedTwStock(raw, existingTwStocks);
  if (trackedId !== null) return { stockId: trackedId, isNewStock: false, resolutionNote: null };

  const registry = await getFinMindRegistry();
  const { name, ticker } = splitNameAndTicker(raw);
  const candidates = registry.filter((r) => (ticker ? r.ticker === ticker : r.name === name));

  if (candidates.length === 0) {
    return { stockId: null, isNewStock: false, resolutionNote: `FinMind註冊資料查無「${raw}」，需人工確認` };
  }
  if (candidates.length > 1) {
    const tickers = candidates.map((c) => c.ticker).join(", ");
    return {
      stockId: null,
      isNewStock: false,
      resolutionNote: `FinMind比對到${candidates.length}筆候選（${tickers}），無法自動判定，需人工確認`,
    };
  }

  const candidate = candidates[0];
  const sector = await prisma.sectorMapping.findFirst({
    where: { market: "TW", sectorNameZh: candidate.industryCategory },
  });
  const fallbackSector = sector ?? (await prisma.sectorMapping.findFirst({
    where: { market: "TW", sectorCode: FALLBACK_SECTOR_CODE },
  }));
  if (!fallbackSector) {
    return {
      stockId: null,
      isNewStock: false,
      resolutionNote: `找到唯一FinMind候選(${candidate.ticker})但無法解析sector，需人工確認`,
    };
  }

  const shortNames = await getShortNames();
  const newStock = await prisma.stock.create({
    data: {
      market: "TW",
      ticker: candidate.ticker,
      companyName: shortNames.get(candidate.ticker) ?? candidate.name,
      sectorId: fallbackSector.id,
      industry: candidate.industryCategory,
      isActive: true,
    },
  });

  return { stockId: newStock.id, isNewStock: true, resolutionNote: null };
}
