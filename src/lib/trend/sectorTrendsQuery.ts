import { prisma } from "@/lib/prisma";
import { queryStockAttention } from "@/lib/attention/queryStockAttention";
import type { StockAttention } from "@/lib/attention/types";
import type { TrendStatus, Market } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import {
  findIndustryThemeByName,
  findIndustryThemesForTicker,
  getAllThemedTickers,
  UNCATEGORIZED_THEME_CODE,
} from "@/lib/valuation/groupConfig";
import { calculateValuationPercentile } from "@/lib/valuation/calculateValuationPercentile";
import { sma } from "@/lib/trend/indicators";
import { calculateSupportResistance } from "@/lib/trend/tw/supportResistance";
import { calculateInstitutionalCostBasis } from "@/lib/trend/tw/institutionalCostBasis";
import { analyzeLatestBollingerDay } from "@/lib/trend/bollinger/analyze";
import { computeRevenueMomentum, momentumAsOf } from "@/lib/trend/tw/revenueMomentum";
import type { BollingerSignalType, BollingerTrend } from "@/lib/trend/bollinger/types";
import type { OhlcvBar } from "@/lib/trend/types";

/**
 * 戰術面板顯示的狀態。刻意用明確列舉（不是 Exclude<TrendStatus, "limitMove"> 這種衍生型別）——
 * limitMove 是特殊狀態不算戰術分類，chipLeading/entry/exit 是舊版台股邏輯留下的歷史狀態，
 * 改版後不再產生新資料。
 *
 * 2026-08-17：美股維持三段式（reversal/pullback/bullish），台股改成多空五段式
 * （trustTurnBuy/combinedBuy/buyDip 多方，trustTurnSell/combinedSell 空方，見
 * src/lib/trend/types.ts 的 TrendStatus 說明）。UI（SectorTrendsBoard.tsx）用多方/空方
 * tab切換要顯示哪幾欄，這裡的型別跟 tacticalStatusesForMarket() 只負責「這個market
 * 合法的狀態有哪些」，不管tab怎麼分組。
 *
 * 2026-08-20新增"bottomPattern"（底部出現，見detectBottomPattern.ts）——這個「分類」比較
 * 特殊：不是對應daily_trend_signals.status的某個值（DB裡沒有這個status），而是「這列的
 * bottomPatternStage不是null」，因為底部型態是獨立於籌碼流的訊號來源，一檔股票可能同時符合
 * buyDip又在走頭肩底。fetchSectorTrendsForMode/fetchSectorTrendsGrouped內部對這個值要走
 * 不同的過濾條件（用bottomPatternStage不是status），不能只套用一般的「status===mode」邏輯，
 * 呼叫端（TrendTable等）不需要知道這個差異，一樣當成6選1的tab用。
 */
export type TacticalStatus =
  | "reversal"
  | "pullback"
  | "bullish"
  | "trustTurnBuy"
  | "combinedBuy"
  | "buyDip"
  | "trustTurnSell"
  | "combinedSell"
  | "bottomPattern";

const US_TACTICAL_STATUSES: TacticalStatus[] = ["reversal", "pullback", "bullish"];
const TW_TACTICAL_STATUSES: TacticalStatus[] = [
  "trustTurnBuy",
  "combinedBuy",
  "buyDip",
  "bottomPattern",
  "trustTurnSell",
  "combinedSell",
];
/** 兩個市場實際用的詞彙不同（見上方TacticalStatus說明），依market選對應那一組 */
export function tacticalStatusesForMarket(market: Market): TacticalStatus[] {
  return market === "TW" ? TW_TACTICAL_STATUSES : US_TACTICAL_STATUSES;
}

/** 2026-08-19：從10調到30——改成表格版之後單頁能舒服顯示更多列，且實測單一分類（如投信轉買）
 * 常態就有30+檔符合條件，原本的10很容易讓使用者誤以為「符合條件的股票變少了」，其實只是被
 * 這個上限擋掉沒顯示 */
export const DEFAULT_LIMIT = 30;
export const MAX_LIMIT = 50;
/** 籌碼領先是觀察名單性質，給比主要三欄更寬的預設筆數 */
export const CHIP_LEADING_LIMIT = 20;
/** 2026-12-29：台股選股表改成「伺服器回傳整個分類、前端自己篩選排序」（見TrendTable的篩選列），
 * 每個分類最多回傳這麼多檔，避免極端日子單一分類上百檔時查詢量失控。前端預設只顯示前30檔。 */
export const TW_MAX_PER_STATUS = 200;

/** 選股表上的營收動能標記（見revenueMomentum.ts），只放UI需要的欄位 */
export interface RevenueMomentumBadge {
  /** 最新已公布的營收月份，YYYY-MM */
  month: string;
  yoy3Pct: number | null;
  yoy12Pct: number | null;
  accelerating: boolean;
  decelerating: boolean;
  allTimeHigh: boolean;
  sameMonthHigh: boolean;
}

export interface SectorTrendItem {
  ticker: string;
  companyName: string;
  sector: { code: string; name: string; nameZh: string | null };
  themes: { code: string; nameZh: string | null }[];
  status: TrendStatus;
  coreScore: number;
  /** TW 版才有值：技術面/籌碼面拆分分數 */
  technicalScore: number | null;
  chipScore: number | null;
  /** TW 版才有值：技術面 vs 籌碼面交叉驗證徽章 */
  chipBadge: "confirmed" | "divergence" | null;
  /** 反轉點：最近一次 MA20/50 交叉日期 */
  signalDate: string | null;
  /** 為什麼今天還被分類進這個狀態，用當下實際數值描述，TW限定，見 classifyChipFlow.ts */
  triggerReason: string | null;
  /** 反轉點距今天數（日曆天） */
  daysSinceSignal: number | null;
  priceAtSignal: number | null;
  priceNow: number;
  /** 訊號後漲跌幅 = (priceNow - priceAtSignal) / priceAtSignal * 100 */
  changePctSinceSignal: number | null;
  /** 當天(最新交易日)漲跌幅 = (今天收盤 - 前一天收盤) / 前一天收盤 * 100，只有1筆歷史資料時是null */
  todayChangePct: number | null;
  /** 訊號後波動率：從訊號日(reversalPointDate)到今天，每日漲跌幅的標準差(%)。
   * 沒有reversalPointDate就用能查到的全部歷史，資料不足3天時是null */
  volatilitySinceSignal: number | null;
  /** 2026-07-11：最新一期月營收年增率(%)，TW限定，沒有資料是 null（見 monthlyRevenueClient.ts） */
  revenueYoyGrowthPct: number | null;
  /** 該筆月營收所屬月份，YYYY-MM，方便顯示「這是幾月的資料」 */
  revenueMonth: string | null;
  /** 2026-12-29：近期法人報告提及＋法說會訊號，只有fetchSectorTrendsGrouped()的TW分類會填 */
  attention: StockAttention | null;
  /** 2026-10-14新增：營收動能（加速/減速/歷史新高/同期新高），TW限定，null=營收歷史不足或資料過舊 */
  revenueMomentum: RevenueMomentumBadge | null;
  /** 近20個交易日收盤價，給表格內的迷你走勢圖用；沿用computeVolatilityStats已經抓好的90日歷史，不多打一次查詢 */
  sparkline: number[] | null;
  /**
   * 2026-09-08改版：布林通道完整訊號分析（見 src/lib/trend/bollinger），取代原本單純比較
   * %b高低/帶寬的簡化版邏輯——會判斷「突破/跌破的行為」跟「趨勢方向」，不是單純碰到軌道
   * 就當作訊號。null=近90個交易日資料不足(不到 Bollinger period + 暖身用的歷史)。
   */
  bollingerSignal: BollingerSignalType | null;
  bollingerTrend: BollingerTrend | null;
  /** Signal Score(-2~+2)，UI用來決定徽章顏色（沿用既有的漲紅跌綠/漲綠跌紅 changeColorClass） */
  bollingerScore: number | null;
  /** UI hover顯示用完整說明，例如 "強勢多頭｜站上月線（分數+2）%b=0.92，帶寬2.1%" */
  bollingerDetail: string | null;
  /** 當天(最新交易日)漲跌金額 = 今天收盤 - 前一天收盤，TW表格版要顯示金額不只是% */
  todayChangeAmount: number | null;
  /** MA5>MA10>MA20 是否成立（多頭排列），資料不足時是null，TW表格版用 */
  maAligned: boolean | null;
  /** 2026-08-18新增：當天外資+投信合計買賣超金額，單位百萬元（張數×1000股/張×收盤價÷1,000,000）。
   * 沒有當天籌碼資料時是null，跟chipConcentration5/10/20一樣是TW限定的表格欄位 */
  netBuySellAmountMillions: number | null;
  /** 當天外資+投信合計買賣超張數（原始單位，netBuySellAmountMillions是換算成金額後的版本），
   * 新鮮度門檻跟netBuySellAmountMillions一致 */
  netBuySellLots: number | null;
  /** 2026-08-19新增：投信單獨（不含外資）的當日買賣超張數——投信轉買/轉賣是純投信訊號，
   * 原本的買賣超張數/百萬是外資+投信合計，容易誤會成「外資投信一起在買」，這裡拆出投信
   * 自己的數字，跟netBuySellLots新鮮度門檻一致 */
  trustNetBuyLots: number | null;
  /** 目前這個狀態連續成立幾個「交易日」（不是daysSinceSignal的日曆天，會被週末灌水）——
   * 例如「投信外資合買」連續3個交易日，這裡就是3。單日型訊號（轉買/轉賣定義上只會成立1天）
   * 這欄通常是1。用signalPointDate對照series裡的交易日直接數，跟classifyChipFlow.ts
   * 內部算「第幾天」用的是同一個概念，只是這裡在查詢層重算一次给表格用，不用改觸發文字的格式 */
  signalStreakTradingDays: number | null;
  /** 最新一筆籌碼集中度(5/10/20日，投信+外資買超佔量能比例)，直接來自daily_trend_signals
   * 既有欄位（每天批次都會算），不用額外查詢 */
  chipConcentration5: number | null;
  chipConcentration10: number | null;
  chipConcentration20: number | null;
  /** 2026-08-19新增：近60個交易日（不含當天）支撐/壓力參考價，見supportResistance.ts。
   * 建議進場點＝support、建議停利點＝resistance（同一組數字，UI標籤自己標明用途，
   * 不重複多存兩個欄位），null=歷史資料不足60個交易日 */
  support: number | null;
  resistance: number | null;
  /** 今天收盤價相對支撐/壓力區間的位置，見supportResistance.ts說明 */
  priceStatus: "aboveResistance" | "belowSupport" | "withinRange" | null;
  /** 外資/投信近60個交易日持續買超部位的加權平均成本價，見institutionalCostBasis.ts，
   * null=這個窗口內該法人淨部位從未轉正 */
  foreignCostBasis: number | null;
  trustCostBasis: number | null;
  /** 2026-08-20新增：底部反轉型態偵測，見detectBottomPattern.ts，獨立於status，null=沒有
   * 偵測到型態（不代表股票不好，只是沒有符合頭肩底/N字底這兩種特定圖形） */
  bottomPatternType: "headShoulders" | "nShape" | null;
  bottomPatternStage: "nearBreakout" | "confirmed" | null;
  bottomPatternDescription: string | null;
  bottomPatternTargetPrice: number | null;
  /** 2026-12-29：近20個交易日平均成交值（收盤×成交股數），單位百萬元——基金看的是「這檔股票
   * 吃得下多少部位」，成交值太低的訊號再好也買不進去。資料不足5天是null */
  avgTurnover20dMillions: number | null;
  /** 最新一筆本益比（TWSE BWIBBU / FinMind），虧損或沒資料是null */
  pe: number | null;
  /** 在同族群裡的PE百分位（0＝最便宜、100＝最貴），族群＝group_config第一個收錄它的題材，
   * 沒被任何題材收錄就用TWSE官方產業別。族群內有效PE不到3檔時是null（百分位沒意義） */
  pePeerPercentile: number | null;
  /** 拿來比較的族群名稱，UI tooltip顯示「在XX族群裡排第幾」用 */
  pePeerGroup: string | null;
}

export interface SectorTrendsGrouped {
  asOfDate: string | null;
  market: Market;
  sector: string;
  theme: string;
  groups: Record<TacticalStatus, SectorTrendItem[]>;
  /** 籌碼領先觀察名單（TW限定，見 calculateTwDailySignal.ts 的 isChipLeadingCandidate），依 chipScore 排序 */
  chipLeading: SectorTrendItem[];
}

type SignalRow = {
  stockId: number;
  coreScore: unknown;
  technicalScore: unknown;
  chipScore: unknown;
  chipBadge: "confirmed" | "divergence" | null;
  status: TrendStatus;
  reversalPointDate: Date | null;
  priceAtSignal: unknown;
  triggerReason: string | null;
  closePrice: unknown;
  tradeDate: Date;
  /** TW限定，已經是daily_trend_signals的既有欄位（每天批次都會算），美股版永遠是null */
  chipConcentration5: unknown;
  chipConcentration10: unknown;
  chipConcentration20: unknown;
  bottomPatternType: "headShoulders" | "nShape" | null;
  bottomPatternStage: "nearBreakout" | "confirmed" | null;
  bottomPatternDescription: string | null;
  bottomPatternTargetPrice: unknown;
  stock: {
    ticker: string;
    companyName: string;
    sector: { sectorCode: string; sectorName: string; sectorNameZh: string | null };
    themes: { theme: { themeCode: string; themeNameZh: string | null } }[];
  };
};

const SPARKLINE_POINTS = 20;

export interface VolatilityStats {
  todayChangePct: number | null;
  todayChangeAmount: number | null;
  volatilitySinceSignal: number | null;
  sparkline: number[] | null;
  bollingerSignal: BollingerSignalType | null;
  bollingerTrend: BollingerTrend | null;
  bollingerScore: number | null;
  bollingerDetail: string | null;
  maAligned: boolean | null;
  netBuySellAmountMillions: number | null;
  netBuySellLots: number | null;
  trustNetBuyLots: number | null;
  signalStreakTradingDays: number | null;
  support: number | null;
  resistance: number | null;
  priceStatus: "aboveResistance" | "belowSupport" | "withinRange" | null;
  foreignCostBasis: number | null;
  trustCostBasis: number | null;
  revenueMomentum: RevenueMomentumBadge | null;
  /** 最新一期月營收 */
  revenueYoyGrowthPct: number | null;
  revenueMonth: string | null;
  avgTurnover20dMillions: number | null;
}

const BOLLINGER_TREND_LABEL_ZH: Record<BollingerTrend, string> = {
  strongBullish: "強勢多頭",
  bullish: "多頭排列",
  bearish: "空頭排列",
  rangeBound: "區間盤整",
  neutral: "中性",
};

const BOLLINGER_SIGNAL_LABEL_ZH: Record<BollingerSignalType, string> = {
  buyOversold: "超跌反彈",
  buyMa20Breakout: "站上月線",
  sellOverbought: "過熱拉回",
  sellMa20Breakdown: "跌破月線",
  squeezeBullishBreakout: "收斂後向上突破",
  squeezeBearishBreakout: "收斂後向下跌破",
  squeezeWatch: "通道收斂待變盤",
  hold: "無明顯訊號",
};

/**
 * 完整布林通道分析（見 src/lib/trend/bollinger），取代舊版單純比較 %b 高低/帶寬的
 * classifyBollinger()——會判斷突破/跌破的行為序列跟趨勢方向，不是碰到軌道就當訊號。
 * bars 需要完整 OHLCV（不能只有收盤價），因為 Signal A/C 的止跌/反轉K線判斷要用到高低點。
 */
function classifyBollinger(bars: OhlcvBar[]): {
  signal: BollingerSignalType | null;
  trend: BollingerTrend | null;
  score: number | null;
  detail: string | null;
} {
  const result = analyzeLatestBollingerDay(bars);
  if (!result.bands) return { signal: null, trend: null, score: null, detail: null };

  const scoreLabel = result.score > 0 ? `+${result.score}` : `${result.score}`;
  const detail = `${BOLLINGER_TREND_LABEL_ZH[result.trend]}｜${BOLLINGER_SIGNAL_LABEL_ZH[result.signal]}（分數${scoreLabel}）%b=${result.bands.percentB.toFixed(2)}，帶寬${(result.bands.bandwidth * 100).toFixed(1)}%`;

  return { signal: result.signal, trend: result.trend, score: result.score, detail };
}

function toItem(row: SignalRow, stats?: VolatilityStats, peerPe?: PeerPe, attention?: StockAttention): SectorTrendItem {
  const coreScore = Number(row.coreScore);
  const priceAtSignal = row.priceAtSignal !== null ? Number(row.priceAtSignal) : null;
  const priceNow = Number(row.closePrice);
  const changePctSinceSignal =
    priceAtSignal !== null && priceAtSignal !== 0 ? ((priceNow - priceAtSignal) / priceAtSignal) * 100 : null;
  const daysSinceSignal = row.reversalPointDate
    ? Math.round((row.tradeDate.getTime() - row.reversalPointDate.getTime()) / 86_400_000)
    : null;
  return {
    ticker: row.stock.ticker,
    companyName: row.stock.companyName,
    sector: {
      code: row.stock.sector.sectorCode,
      name: row.stock.sector.sectorName,
      nameZh: row.stock.sector.sectorNameZh,
    },
    themes: row.stock.themes.map((t) => ({ code: t.theme.themeCode, nameZh: t.theme.themeNameZh })),
    status: row.status,
    coreScore,
    technicalScore: row.technicalScore !== null ? Number(row.technicalScore) : null,
    chipScore: row.chipScore !== null ? Number(row.chipScore) : null,
    chipBadge: row.chipBadge,
    signalDate: row.reversalPointDate ? row.reversalPointDate.toISOString().slice(0, 10) : null,
    triggerReason: row.triggerReason,
    daysSinceSignal,
    priceAtSignal,
    priceNow,
    changePctSinceSignal,
    todayChangePct: stats?.todayChangePct ?? null,
    volatilitySinceSignal: stats?.volatilitySinceSignal ?? null,
    bollingerSignal: stats?.bollingerSignal ?? null,
    bollingerTrend: stats?.bollingerTrend ?? null,
    bollingerScore: stats?.bollingerScore ?? null,
    bollingerDetail: stats?.bollingerDetail ?? null,
    todayChangeAmount: stats?.todayChangeAmount ?? null,
    maAligned: stats?.maAligned ?? null,
    netBuySellAmountMillions: stats?.netBuySellAmountMillions ?? null,
    netBuySellLots: stats?.netBuySellLots ?? null,
    trustNetBuyLots: stats?.trustNetBuyLots ?? null,
    signalStreakTradingDays: stats?.signalStreakTradingDays ?? null,
    chipConcentration5: row.chipConcentration5 !== null && row.chipConcentration5 !== undefined ? Number(row.chipConcentration5) : null,
    chipConcentration10: row.chipConcentration10 !== null && row.chipConcentration10 !== undefined ? Number(row.chipConcentration10) : null,
    chipConcentration20: row.chipConcentration20 !== null && row.chipConcentration20 !== undefined ? Number(row.chipConcentration20) : null,
    revenueYoyGrowthPct: stats?.revenueYoyGrowthPct ?? null,
    revenueMonth: stats?.revenueMonth ?? null,
    attention: attention ?? null,
    revenueMomentum: stats?.revenueMomentum ?? null,
    sparkline: stats?.sparkline ?? null,
    support: stats?.support ?? null,
    resistance: stats?.resistance ?? null,
    priceStatus: stats?.priceStatus ?? null,
    foreignCostBasis: stats?.foreignCostBasis ?? null,
    trustCostBasis: stats?.trustCostBasis ?? null,
    bottomPatternType: row.bottomPatternType,
    bottomPatternStage: row.bottomPatternStage,
    bottomPatternDescription: row.bottomPatternDescription,
    bottomPatternTargetPrice: row.bottomPatternTargetPrice !== null ? Number(row.bottomPatternTargetPrice) : null,
    avgTurnover20dMillions: stats?.avgTurnover20dMillions ?? null,
    pe: peerPe?.pe ?? null,
    pePeerPercentile: peerPe?.percentile ?? null,
    pePeerGroup: peerPe?.group ?? null,
  };
}

/** 成交值取最近幾個交易日平均 */
const TURNOVER_WINDOW = 20;
const MIN_TURNOVER_DAYS = 5;
/** 族群內有效PE少於這個數就不算百分位——2檔互比的「百分位」只是誰比較貴，沒有統計意義 */
const MIN_PEER_PE_COUNT = 3;

interface PeerPe {
  pe: number | null;
  percentile: number | null;
  group: string | null;
}

/**
 * 2026-12-29：選股表的「族群內PE百分位」。原本PE百分位只在個股頁／選了板塊時才看得到
 * （computeGroupValuation，一次一個族群），選股表要對每一檔都算，所以這裡一次撈全部台股
 * 最新PE，在記憶體裡分組排名，不逐族群打查詢。
 */
async function computePeerPe(stockIds: number[]): Promise<Map<number, PeerPe>> {
  const result = new Map<number, PeerPe>();
  if (stockIds.length === 0) return result;

  const [universe, latestFundamentals] = await Promise.all([
    prisma.stock.findMany({
      where: { market: "TW", isActive: true, ticker: { not: "TAIEX" }, NOT: { industry: { contains: "ETF" } } },
      select: { id: true, ticker: true, sector: { select: { sectorNameZh: true, sectorName: true } } },
    }),
    // 不用findMany+distinct：Prisma的distinct是把整張歷史表撈回來再去重，正式站每次要好幾秒。
    // LATERAL走(stock_id, trade_date)索引，每檔只讀最新一筆
    prisma.$queryRaw<{ stockId: number; pe: Prisma.Decimal | null }[]>`
      SELECT s.id AS "stockId", f.pe
      FROM stocks s
      CROSS JOIN LATERAL (
        SELECT pe FROM tw_stock_fundamentals WHERE stock_id = s.id ORDER BY trade_date DESC LIMIT 1
      ) f
      WHERE s.market = 'TW'`,
  ]);

  const peById = new Map<number, number>();
  for (const f of latestFundamentals) {
    const pe = f.pe !== null ? Number(f.pe) : null;
    if (pe !== null && pe > 0) peById.set(f.stockId, pe);
  }
  const idByTicker = new Map(universe.map((s) => [s.ticker, s.id]));
  const sectorMembers = new Map<string, number[]>();
  for (const s of universe) {
    const name = s.sector.sectorNameZh ?? s.sector.sectorName;
    const list = sectorMembers.get(name) ?? [];
    list.push(s.id);
    sectorMembers.set(name, list);
  }
  const stockById = new Map(universe.map((s) => [s.id, s]));

  // 同一個族群只排名一次
  const rankCache = new Map<string, Map<number, number | null>>();
  function rankWithin(group: string, memberIds: number[]): Map<number, number | null> {
    const cached = rankCache.get(group);
    if (cached) return cached;
    const members = memberIds.map((id) => ({ ticker: String(id), pe: peById.get(id) ?? null, pb: null }));
    const validCount = members.filter((m) => m.pe !== null).length;
    const ranks = new Map<number, number | null>();
    if (validCount >= MIN_PEER_PE_COUNT) {
      for (const r of calculateValuationPercentile(members)) ranks.set(Number(r.ticker), r.pePercentile);
    }
    rankCache.set(group, ranks);
    return ranks;
  }

  for (const stockId of new Set(stockIds)) {
    const stock = stockById.get(stockId);
    if (!stock) continue;
    const theme = findIndustryThemesForTicker(stock.ticker)[0];
    let group: string;
    let memberIds: number[];
    if (theme) {
      group = theme.theme_name;
      memberIds = [...new Set([...theme.members, ...theme.leader])]
        .map((t) => idByTicker.get(t))
        .filter((id): id is number => id !== undefined);
    } else {
      group = stock.sector.sectorNameZh ?? stock.sector.sectorName;
      memberIds = sectorMembers.get(group) ?? [];
    }
    const percentile = rankWithin(group, memberIds).get(stockId) ?? null;
    result.set(stockId, { pe: peById.get(stockId) ?? null, percentile, group });
  }
  return result;
}

/** 抓寬鬆一點的歷史窗口，涵蓋大多數reversalPointDate的情況（沒有訊號日的就用能查到的全部） */
const VOLATILITY_LOOKBACK_DAYS = 90;

/** 買賣超金額只需要最新一天的三大法人資料，跟找「昨天」的turn訊號用同一套新鮮度概念——
 * 太舊的資料就不顯示金額，不要拿舊資料湊數字誤導使用者（見classifyChipFlow.ts的
 * MAX_INSTITUTIONAL_DATA_GAP_DAYS說明，這裡沿用同樣的5天門檻但獨立宣告避免跨模組耦合） */
const MAX_INSTITUTIONAL_DATA_GAP_DAYS = 5;

/**
 * 批次算「當天漲跌幅/金額」+「訊號後波動率」+「布林通道位置」+「MA5>10>20排列」+
 * 「當天外資投信合計買賣超金額」，只對最終要顯示的那一小批(已經slice過limit)股票查詢，
 * 不對整個板塊全部股票算——這幾個指標都需要額外抓每檔股票的歷史序列，對還沒篩選過的
 * 全板塊（可能300+檔）逐一算會是不必要的查詢量。
 *
 * ⚠️2026-08-16修正：原本這裡查 daily_trend_signals 當「歷史收盤序列」，但那張表只有「當天status
 * 不是none」才會寫一筆（見 runTwDailyBatch.ts），是稀疏的訊號事件記錄，不是連續交易日序列——
 * 例如2330最近查到的紀錄是7/8跳到8/4，中間缺了快一個月的交易日。拿這個當波動率/迷你走勢圖/
 * 布林通道的資料源，等於用有缺口的資料算「逐日報酬率」，缺口那幾天會被誤算成單日暴漲暴跌。
 * 改查 tw_daily_price，那張表才是每個交易日都會有一筆的連續OHLCV歷史。
 */
export async function computeVolatilityStats(
  rows: Pick<SignalRow, "stockId" | "reversalPointDate">[]
): Promise<Map<number, VolatilityStats>> {
  if (rows.length === 0) return new Map();

  const stockIds = [...new Set(rows.map((r) => r.stockId))];
  const cutoff = new Date(Date.now() - VOLATILITY_LOOKBACK_DAYS * 86_400_000);
  const [history, institutionalDailyHistory, revenueHistory] = await Promise.all([
    prisma.twDailyPrice.findMany({
      where: { stockId: { in: stockIds }, tradeDate: { gte: cutoff } },
      orderBy: [{ stockId: "asc" }, { tradeDate: "asc" }],
      select: { stockId: true, tradeDate: true, open: true, high: true, low: true, close: true, volume: true },
    }),
    // 2026-08-19新增：外資/投信成本價（institutionalCostBasis.ts）需要完整每日序列；
    // 「最新一天」的買賣超也從這份取最後一筆，不另外查。受VOLATILITY_LOOKBACK_DAYS窗口限制（跟支撐/壓力用同一個90日窗口，內部各自的60交易日邏輯自己再切）
    prisma.twInstitutionalTrading.findMany({
      where: { stockId: { in: stockIds }, tradeDate: { gte: cutoff } },
      orderBy: [{ stockId: "asc" }, { tradeDate: "asc" }],
      select: { stockId: true, tradeDate: true, foreignNetBuyShares: true, investTrustNetBuyShares: true },
    }),
    // 2026-10-14新增：營收動能要完整歷史（「歷史新高」要跟全部過去月份比、近12月年增率要24個月），
    // 只查最終要顯示的這一小批股票，跟上面幾個查詢同一個考量
    prisma.twMonthlyRevenue.findMany({
      where: { stockId: { in: stockIds } },
      orderBy: [{ stockId: "asc" }, { revenueMonth: "asc" }],
      select: { stockId: true, revenueMonth: true, revenue: true, yoyGrowthPct: true },
    }),
  ]);

  const revenueMomentumByStock = new Map<number, RevenueMomentumBadge | null>();
  {
    const seriesByStock = new Map<number, { month: string; revenue: number }[]>();
    for (const r of revenueHistory) {
      const list = seriesByStock.get(r.stockId) ?? [];
      list.push({ month: r.revenueMonth.toISOString().slice(0, 10), revenue: Number(r.revenue) });
      seriesByStock.set(r.stockId, list);
    }
    const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
    for (const [stockId, series] of seriesByStock) {
      const m = momentumAsOf(computeRevenueMomentum(series), today);
      revenueMomentumByStock.set(
        stockId,
        m && {
          month: m.month.slice(0, 7),
          yoy3Pct: m.yoy3Pct,
          yoy12Pct: m.yoy12Pct,
          accelerating: m.accelerating,
          decelerating: m.decelerating,
          allTimeHigh: m.allTimeHigh,
          sameMonthHigh: m.sameMonthHigh,
        }
      );
    }
  }

  const institutionalSeriesByStock = new Map<number, { tradeDate: Date; foreignNetBuyShares: number; investTrustNetBuyShares: number }[]>();
  for (const h of institutionalDailyHistory) {
    const list = institutionalSeriesByStock.get(h.stockId) ?? [];
    list.push({
      tradeDate: h.tradeDate,
      foreignNetBuyShares: Number(h.foreignNetBuyShares),
      investTrustNetBuyShares: Number(h.investTrustNetBuyShares),
    });
    institutionalSeriesByStock.set(h.stockId, list);
  }

  const seriesByStock = new Map<
    number,
    { tradeDate: Date; open: number; high: number; low: number; close: number; volume: number }[]
  >();
  for (const h of history) {
    const list = seriesByStock.get(h.stockId) ?? [];
    list.push({
      tradeDate: h.tradeDate,
      open: Number(h.open),
      high: Number(h.high),
      low: Number(h.low),
      close: Number(h.close),
      volume: Number(h.volume),
    });
    seriesByStock.set(h.stockId, list);
  }
  // 兩份都依日期由舊到新排，Map後寫的蓋掉前面的，留下來的就是最新一筆
  const latestInstitutionalByStock = new Map(institutionalDailyHistory.map((h) => [h.stockId, h]));
  const latestRevenueByStock = new Map(revenueHistory.map((r) => [r.stockId, r]));
  const reversalDateByStock = new Map(rows.map((r) => [r.stockId, r.reversalPointDate]));

  const result = new Map<number, VolatilityStats>();
  for (const [stockId, series] of seriesByStock) {
    let todayChangePct: number | null = null;
    let todayChangeAmount: number | null = null;
    if (series.length >= 2) {
      const prev = series[series.length - 2].close;
      const curr = series[series.length - 1].close;
      if (prev !== 0) todayChangePct = Math.round(((curr - prev) / prev) * 10000) / 100;
      todayChangeAmount = Math.round((curr - prev) * 100) / 100;
    }

    const reversalDate = reversalDateByStock.get(stockId);
    const sinceSignalSeries = reversalDate
      ? series.filter((s) => s.tradeDate.getTime() >= reversalDate.getTime())
      : series;

    let volatilitySinceSignal: number | null = null;
    if (sinceSignalSeries.length >= 3) {
      const dailyReturns: number[] = [];
      for (let i = 1; i < sinceSignalSeries.length; i++) {
        const prev = sinceSignalSeries[i - 1].close;
        const curr = sinceSignalSeries[i].close;
        if (prev !== 0) dailyReturns.push(((curr - prev) / prev) * 100);
      }
      if (dailyReturns.length >= 2) {
        const mean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
        const variance = dailyReturns.reduce((a, b) => a + (b - mean) ** 2, 0) / dailyReturns.length;
        volatilitySinceSignal = Math.round(Math.sqrt(variance) * 100) / 100;
      }
    }

    const closes = series.map((s) => s.close);
    const sparkline = series.length >= 2 ? closes.slice(-SPARKLINE_POINTS) : null;
    const bars: OhlcvBar[] = series.map((s) => ({
      date: s.tradeDate.toISOString().slice(0, 10),
      open: s.open,
      high: s.high,
      low: s.low,
      close: s.close,
      volume: s.volume,
    }));
    const {
      signal: bollingerSignal,
      trend: bollingerTrend,
      score: bollingerScore,
      detail: bollingerDetail,
    } = classifyBollinger(bars);

    let maAligned: boolean | null = null;
    if (closes.length >= 20) {
      const ma5 = sma(closes, 5);
      const ma10 = sma(closes, 10);
      const ma20 = sma(closes, 20);
      const last = closes.length - 1;
      const m5 = ma5[last];
      const m10 = ma10[last];
      const m20 = ma20[last];
      if (m5 !== null && m10 !== null && m20 !== null) maAligned = m5 > m10 && m10 > m20;
    }

    let netBuySellAmountMillions: number | null = null;
    let netBuySellLots: number | null = null;
    let trustNetBuyLots: number | null = null;
    const latestInstitutional = latestInstitutionalByStock.get(stockId);
    const latestClose = series.length > 0 ? series[series.length - 1].close : null;
    if (latestInstitutional && latestClose !== null) {
      const daysStale = Math.abs(Date.now() - latestInstitutional.tradeDate.getTime()) / 86_400_000;
      if (daysStale <= MAX_INSTITUTIONAL_DATA_GAP_DAYS) {
        trustNetBuyLots = Number(latestInstitutional.investTrustNetBuyShares);
        netBuySellLots = Number(latestInstitutional.foreignNetBuyShares) + trustNetBuyLots;
        netBuySellAmountMillions = Math.round(((netBuySellLots * latestClose) / 1000) * 100) / 100;
      }
    }

    // sinceSignalSeries已經是「reversalPointDate(含)到今天」的交易日序列，長度就是這個狀態
    // 連續成立的交易日數——跟classifyChipFlow.ts內部算「合買/合賣第幾天」是同一個概念
    const signalStreakTradingDays = reversalDate ? sinceSignalSeries.length : null;

    const latestRevenue = latestRevenueByStock.get(stockId);
    const turnoverWindow = series.slice(-TURNOVER_WINDOW);
    const avgTurnover20dMillions =
      turnoverWindow.length >= MIN_TURNOVER_DAYS
        ? Math.round((turnoverWindow.reduce((sum, s) => sum + s.close * s.volume, 0) / turnoverWindow.length / 1_000_000) * 10) / 10
        : null;

    // 2026-08-19新增：支撐/壓力（見supportResistance.ts）純粹用收盤價序列，不需要額外join
    const supportResistance = calculateSupportResistance(closes);

    // 外資/投信成本價（見institutionalCostBasis.ts）需要把三大法人序列跟收盤價序列依日期
    // 對齊——兩張表理論上都是同一批交易日，用Map查表比雙迴圈快，缺對應收盤價的那天直接跳過
    const closeByDateKey = new Map(series.map((s) => [s.tradeDate.getTime(), s.close]));
    const institutionalSeries = institutionalSeriesByStock.get(stockId) ?? [];
    const costBasisDays = institutionalSeries
      .map((d) => {
        const close = closeByDateKey.get(d.tradeDate.getTime());
        return close === undefined
          ? null
          : { closePrice: close, foreignNetBuyShares: d.foreignNetBuyShares, investTrustNetBuyShares: d.investTrustNetBuyShares };
      })
      .filter((d): d is { closePrice: number; foreignNetBuyShares: number; investTrustNetBuyShares: number } => d !== null);
    const foreignCostBasis = calculateInstitutionalCostBasis(
      costBasisDays.map((d) => ({ closePrice: d.closePrice, netBuyShares: d.foreignNetBuyShares }))
    ).costBasis;
    const trustCostBasis = calculateInstitutionalCostBasis(
      costBasisDays.map((d) => ({ closePrice: d.closePrice, netBuyShares: d.investTrustNetBuyShares }))
    ).costBasis;

    result.set(stockId, {
      todayChangePct,
      todayChangeAmount,
      volatilitySinceSignal,
      sparkline,
      bollingerSignal,
      bollingerTrend,
      bollingerScore,
      bollingerDetail,
      maAligned,
      netBuySellAmountMillions,
      netBuySellLots,
      trustNetBuyLots,
      signalStreakTradingDays,
      support: supportResistance?.support ?? null,
      resistance: supportResistance?.resistance ?? null,
      priceStatus: supportResistance?.priceStatus ?? null,
      foreignCostBasis,
      trustCostBasis,
      revenueMomentum: revenueMomentumByStock.get(stockId) ?? null,
      revenueYoyGrowthPct: latestRevenue && latestRevenue.yoyGrowthPct !== null ? Number(latestRevenue.yoyGrowthPct) : null,
      revenueMonth: latestRevenue ? latestRevenue.revenueMonth.toISOString().slice(0, 7) : null,
      avgTurnover20dMillions,
    });
  }
  return result;
}

export function clampLimit(raw: number | string | null | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(n), MAX_LIMIT);
}

/**
 * TW 版首頁「板塊」篩選 2026-07-09 改用 group_config.json 的 theme_name（比 TWSE 官方產業別更貼近
 * 使用者實際想篩的供應鏈/概念族群），sectorCode 參數這時候傳的其實是 theme_name（或特殊值
 * UNCATEGORIZED_THEME_CODE）。US 版沒有 group_config theme，維持原本用 sector_mapping 篩選。
 */
async function buildStockFilter(
  market: Market,
  sectorCode: string | null,
  themeCode: string | null
): Promise<Prisma.DailyTrendSignalWhereInput> {
  // isActive: true 排除掉軟移除的股票（例如 2026-07-09 收斂成科技+金融股後排除的傳統產業）——
  // 只有批次計算（runTwDailyBatch/runUsDailyBatch）會跳過非 active 股票，但這裡如果不篩，
  // 舊的、剛好還沒過期的 daily_trend_signal 歷史紀錄還是會被撈出來顯示，等於軟移除沒生效。
  //
  // 2026-08-29：排除ETF（industry含"ETF"，見backfill-tw-etfs.ts的三種FinMind分類）——ETF的
  // 法人買賣超反映造市商申贖套利，不是股票挑選的邏輯，跟backtestSummary.ts/
  // scenarioBacktestSummary.ts排除ETF算勝率是同一個理由。413檔ETF目前大多數還沒回填價格
  // 歷史，混在主選股表裡是未爆彈——之後回填完會突然大量冒出來、又用不適合ETF的邏輯分類，
  // 已經改用/tw/etf獨立整理。
  const stockWhere: Prisma.StockWhereInput = { market, isActive: true, NOT: { industry: { contains: "ETF" } } };

  if (sectorCode && market === "TW") {
    if (sectorCode === UNCATEGORIZED_THEME_CODE) {
      const themed = getAllThemedTickers();
      stockWhere.ticker = { notIn: [...themed] };
    } else {
      const theme = findIndustryThemeByName(sectorCode);
      stockWhere.ticker = { in: theme?.members ?? [] };
    }
  } else if (sectorCode) {
    stockWhere.sector = { sectorCode };
  }

  if (themeCode) stockWhere.themes = { some: { theme: { themeCode } } };
  return { stock: stockWhere };
}

const SIGNAL_INCLUDE = {
  stock: {
    include: {
      sector: true,
      themes: { include: { theme: true } },
    },
  },
} satisfies Prisma.DailyTrendSignalInclude;

/** 該 market 底下「最新一個有資料的交易日」，US/TW 各自獨立（美股 ET 收盤、台股 09:00-13:30，資料日期不會同步） */
async function latestTradeDate(market: Market, stockFilter: Prisma.DailyTrendSignalWhereInput): Promise<Date | null> {
  const latest = await prisma.dailyTrendSignal.aggregate({
    where: stockFilter,
    _max: { tradeDate: true },
  });
  return latest._max.tradeDate;
}

/**
 * TWSE 逐檔查詢天生就會有日期落差（同一批次裡不同股票「最新可查到的交易日」可能差 1-2 天，
 * 已經在 progress-status.md 記錄過好幾次），股票池擴到 300+ 檔後，只要有 1 檔股票日期比其他
 * 股票新，用「嚴格等於全域最新日期」篩選會讓其餘幾百檔全部消失（親眼在 production 看到：
 * 320 檔裡只有 1 檔日期對得上，整個面板幾乎全空）。改成「每檔股票自己最新一筆訊號」，
 * 只要求在 RECENCY_WINDOW_DAYS 天內（排除真的斷更很久、資料可能有問題的股票），
 * 不要求跟其他股票完全同一天。
 */
const RECENCY_WINDOW_DAYS = 7;

async function fetchLatestSignalPerStock(
  stockFilter: Prisma.DailyTrendSignalWhereInput,
  globalMaxDate: Date
): Promise<SignalRow[]> {
  const cutoff = new Date(globalMaxDate.getTime() - RECENCY_WINDOW_DAYS * 86_400_000);
  return prisma.dailyTrendSignal.findMany({
    where: { ...stockFilter, tradeDate: { gte: cutoff } },
    orderBy: [{ stockId: "asc" }, { tradeDate: "desc" }],
    distinct: ["stockId"],
    include: SIGNAL_INCLUDE,
  });
}

/**
 * 依市場/板塊/題材/狀態撈「最新一個有資料的交易日」排行榜。
 * 給 API route（/api/sector-trends）和首頁 Server Component 首次渲染共用，避免邏輯重複。
 */
export async function fetchSectorTrendsGrouped(options: {
  market: Market;
  sectorCode?: string | null;
  themeCode?: string | null;
  limit?: number;
}): Promise<SectorTrendsGrouped> {
  const { market } = options;
  const sectorCode = options.sectorCode && options.sectorCode !== "all" ? options.sectorCode : null;
  const themeCode = options.themeCode && options.themeCode !== "all" ? options.themeCode : null;
  const limit = clampLimit(options.limit);

  const stockFilter = await buildStockFilter(market, sectorCode, themeCode);
  const asOfDate = await latestTradeDate(market, stockFilter);

  const emptyGroups: Record<TacticalStatus, SectorTrendItem[]> = {
    reversal: [],
    pullback: [],
    bullish: [],
    trustTurnBuy: [],
    combinedBuy: [],
    buyDip: [],
    bottomPattern: [],
    trustTurnSell: [],
    combinedSell: [],
  };

  if (!asOfDate) {
    return {
      asOfDate: null,
      market,
      sector: sectorCode ?? "all",
      theme: themeCode ?? "all",
      groups: emptyGroups,
      chipLeading: [],
    };
  }

  const marketStatuses = tacticalStatusesForMarket(market);
  const latestPerStock = await fetchLatestSignalPerStock(stockFilter, asOfDate);
  const groups: Record<TacticalStatus, SignalRow[]> = {
    reversal: [],
    pullback: [],
    bullish: [],
    trustTurnBuy: [],
    combinedBuy: [],
    buyDip: [],
    bottomPattern: [],
    trustTurnSell: [],
    combinedSell: [],
  };
  const chipLeadingRows: SignalRow[] = [];
  for (const row of latestPerStock) {
    if (marketStatuses.includes(row.status as TacticalStatus)) {
      groups[row.status as TacticalStatus].push(row);
    } else if (row.status === "chipLeading") {
      chipLeadingRows.push(row);
    }
    // bottomPattern獨立於status判斷（見TacticalStatus型別說明），一列資料可能同時進status
    // 對應的分類又進bottomPattern，兩者不互斥
    if (row.bottomPatternStage !== null && marketStatuses.includes("bottomPattern")) {
      groups.bottomPattern.push(row);
    }
  }
  // 台股：整個分類都回傳（上限TW_MAX_PER_STATUS），讓前端可以用成交值/營收/估值自己篩選排序——
  // 先切30檔再篩選的話，篩掉的只會是「分數前30名裡」的股票，分數排第31名以後但符合條件的會永遠看不到
  const perStatusCap = market === "TW" ? TW_MAX_PER_STATUS : limit;
  for (const status of marketStatuses) {
    groups[status].sort((a, b) => Number(b.coreScore) - Number(a.coreScore));
    groups[status] = groups[status].slice(0, perStatusCap);
  }
  chipLeadingRows.sort((a, b) => Number(b.chipScore) - Number(a.chipScore));
  const slicedChipLeading = chipLeadingRows.slice(0, CHIP_LEADING_LIMIT);

  const displayedRows = [...marketStatuses.flatMap((status) => groups[status]), ...slicedChipLeading];
  const [statsByStockId, peerPeByStockId, attentionByStockId] = await Promise.all([
    computeVolatilityStats(displayedRows),
    market === "TW" ? computePeerPe(displayedRows.map((r) => r.stockId)) : Promise.resolve(new Map<number, PeerPe>()),
    market === "TW" ? queryStockAttention(displayedRows.map((r) => r.stockId)) : Promise.resolve(new Map<number, StockAttention>()),
  ]);

  const populatedGroups = { ...emptyGroups };
  for (const status of marketStatuses) {
    populatedGroups[status] = groups[status].map((r) =>
      toItem(r, statsByStockId.get(r.stockId), peerPeByStockId.get(r.stockId), attentionByStockId.get(r.stockId)),
    );
  }

  return {
    asOfDate: asOfDate.toISOString().slice(0, 10),
    market,
    sector: sectorCode ?? "all",
    theme: themeCode ?? "all",
    groups: populatedGroups,
    chipLeading: slicedChipLeading.map((r) => toItem(r, statsByStockId.get(r.stockId), peerPeByStockId.get(r.stockId))),
  };
}

export async function fetchSectorTrendsForMode(options: {
  market: Market;
  sectorCode?: string | null;
  themeCode?: string | null;
  mode: TacticalStatus;
  limit?: number;
}): Promise<{
  asOfDate: string | null;
  market: Market;
  sector: string;
  theme: string;
  mode: TacticalStatus;
  items: SectorTrendItem[];
}> {
  const { market } = options;
  const sectorCode = options.sectorCode && options.sectorCode !== "all" ? options.sectorCode : null;
  const themeCode = options.themeCode && options.themeCode !== "all" ? options.themeCode : null;
  const limit = clampLimit(options.limit);

  const stockFilter = await buildStockFilter(market, sectorCode, themeCode);
  const asOfDate = await latestTradeDate(market, stockFilter);
  if (!asOfDate) {
    return { asOfDate: null, market, sector: sectorCode ?? "all", theme: themeCode ?? "all", mode: options.mode, items: [] };
  }

  const latestPerStock = await fetchLatestSignalPerStock(stockFilter, asOfDate);
  // bottomPattern不是真正的status值（見TacticalStatus型別說明），過濾條件要看
  // bottomPatternStage，不是status===mode
  const rows = latestPerStock
    .filter((row) => (options.mode === "bottomPattern" ? row.bottomPatternStage !== null : row.status === options.mode))
    .sort((a, b) => Number(b.coreScore) - Number(a.coreScore))
    .slice(0, limit);

  const [statsByStockId, peerPeByStockId] = await Promise.all([
    computeVolatilityStats(rows),
    market === "TW" ? computePeerPe(rows.map((r) => r.stockId)) : Promise.resolve(new Map<number, PeerPe>()),
  ]);

  return {
    asOfDate: asOfDate.toISOString().slice(0, 10),
    market,
    sector: sectorCode ?? "all",
    theme: themeCode ?? "all",
    mode: options.mode,
    items: rows.map((r) => toItem(r, statsByStockId.get(r.stockId), peerPeByStockId.get(r.stockId))),
  };
}
