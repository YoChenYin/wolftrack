import Link from "next/link";
import {
  CircleAlert,
  CheckCircle2,
  ArrowUp,
  ArrowDown,
  ArrowUpToLine,
  ArrowDownToLine,
  Globe,
  Landmark,
  Waves,
  Droplets,
  Scale,
} from "lucide-react";
import type { RevenueMomentumBadge, SectorTrendItem, TacticalStatus } from "@/lib/trend/sectorTrendsQuery";
import type { BadgeStats } from "@/lib/trend/tw/backtestSummary";
import { ROUND_TRIP_COST_PCT } from "@/lib/trend/tw/trackRecordMeta";
import type { RegimeBacktestStats, RegimeSideStats } from "@/lib/trend/tw/marketRegime";
import { trustCostDistancePct } from "@/lib/trend/screenerFilters";
import { TACTICAL_STATUS_META } from "@/lib/trend/tacticalStatusMeta";
import { getBollingerBadgeMeta } from "@/lib/trend/bollingerBadgeMeta";
import { stripCompanySuffix } from "@/lib/formatCompanyName";
import { InfoTooltip } from "./InfoTooltip";
import { AttentionTags } from "./tw/AttentionTags";
import { SignalEvidence } from "./tw/SignalEvidence";
import { Card } from "./ui/Card";
import { SectionHeader } from "./ui/SectionHeader";

/** TW慣例紅漲綠跌，這個表格只給TW用（美股維持TrendColumn卡片版），不用像TrendColumn那樣依market切換 */
function changeColorClass(value: number | null): string {
  if (value === null) return "text-zinc-400 dark:text-zinc-500";
  if (value > 0) return "text-red-600 dark:text-red-400";
  if (value < 0) return "text-emerald-600 dark:text-emerald-400";
  return "text-zinc-500 dark:text-zinc-400";
}

function formatConcentration(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)}%`;
}

function formatLots(value: number | null): string {
  if (value === null) return "—";
  const sign = value >= 0 ? "+" : "";
  return `${sign}${Math.round(value).toLocaleString()}張`;
}

function formatAmount(value: number | null): string {
  if (value === null) return "—";
  const sign = value >= 0 ? "+" : "";
  return `${sign}${value.toLocaleString(undefined, { maximumFractionDigits: 1 })}`;
}

function formatStreakDays(value: number | null): string {
  return value === null ? "—" : `${value}天`;
}

function formatPrice(value: number | null): string {
  return value === null ? "—" : value.toFixed(2);
}

/** 支撐/壓力（近60個交易日高低點，見supportResistance.ts）——壓力=建議停利參考、
 * 支撐=建議進場參考，用圖示直接標明用途（壓力=上緣、支撐=下緣）取代文字標籤，縮成緊湊的
 * icon+數字兩行，不用像文字標籤那樣佔橫向空間。今天如果已經站上壓力或跌破支撐，用顏色+
 * 粗體標出來（不再另外多一行文字），滑鼠停留看完整說明 */
function SupportResistanceCell({
  support,
  resistance,
  priceStatus,
}: {
  support: number | null;
  resistance: number | null;
  priceStatus: SectorTrendItem["priceStatus"];
}) {
  if (support === null || resistance === null) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  const aboveResistance = priceStatus === "aboveResistance";
  const belowSupport = priceStatus === "belowSupport";
  return (
    <div className="flex flex-col items-end gap-1 text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
      <span
        className={`inline-flex items-center gap-1 ${aboveResistance ? "font-semibold text-red-600 dark:text-red-400" : ""}`}
        title={aboveResistance ? "已站上近60日壓力價" : "壓力價（近60日高點）"}
      >
        <ArrowUpToLine className="h-3 w-3 shrink-0" strokeWidth={2.25} />
        {formatPrice(resistance)}
      </span>
      <span
        className={`inline-flex items-center gap-1 ${belowSupport ? "font-semibold text-emerald-600 dark:text-emerald-400" : ""}`}
        title={belowSupport ? "已跌破近60日支撐價" : "支撐價（近60日低點）"}
      >
        <ArrowDownToLine className="h-3 w-3 shrink-0" strokeWidth={2.25} />
        {formatPrice(support)}
      </span>
    </div>
  );
}

/** 外資/投信近60個交易日持續買超部位的加權平均成本，見institutionalCostBasis.ts——用圖示
 * 區分兩種法人（地球=外資、建物=投信）取代文字標籤，跟支撐/壓力欄位同樣的緊湊排法 */
function CostBasisCell({ foreignCostBasis, trustCostBasis }: { foreignCostBasis: number | null; trustCostBasis: number | null }) {
  if (foreignCostBasis === null && trustCostBasis === null) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  return (
    <div className="flex flex-col items-end gap-1 text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
      <span className="inline-flex items-center gap-1" title="外資近60日加權平均成本價">
        <Globe className="h-3 w-3 shrink-0 text-blue-500 dark:text-blue-400" strokeWidth={2.25} />
        {formatPrice(foreignCostBasis)}
      </span>
      <span className="inline-flex items-center gap-1" title="投信近60日加權平均成本價">
        <Landmark className="h-3 w-3 shrink-0 text-violet-500 dark:text-violet-400" strokeWidth={2.25} />
        {formatPrice(trustCostBasis)}
      </span>
    </div>
  );
}

/** 底部反轉型態（頭肩底/N字底，見detectBottomPattern.ts）——獨立於status，其他5個分頁的股票
 * 也可能剛好有值（型態跟籌碼流是不同來源的訊號，不互斥），順便讓使用者發現額外的訊號重疊。
 * 完整描述（含突破價位/目標價）放title，滑鼠停留看，欄位本身只放型態名稱+階段，維持緊湊 */
function BottomPatternCell({
  type,
  stage,
  description,
}: {
  type: SectorTrendItem["bottomPatternType"];
  stage: SectorTrendItem["bottomPatternStage"];
  description: string | null;
}) {
  if (type === null) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  const label = type === "headShoulders" ? "頭肩底" : "N字底";
  const confirmed = stage === "confirmed";
  return (
    <div className="flex flex-col items-end gap-1 text-xs text-zinc-600 dark:text-zinc-300" title={description ?? undefined}>
      <span className="inline-flex items-center gap-1">
        <Waves className="h-3 w-3 shrink-0" strokeWidth={2.25} />
        {label}
      </span>
      <span className={confirmed ? "font-semibold text-red-600 dark:text-red-400" : "text-amber-600 dark:text-amber-400"}>
        {confirmed ? "已突破確認" : "即將突破"}
      </span>
    </div>
  );
}

/** 漲跌用上下箭頭取代文字+/-，金額在上、%在下——一眼就能分辨方向，不用先讀符號再讀數字 */
function ChangeCell({ amount, pct }: { amount: number | null; pct: number | null }) {
  if (amount === null) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  const Icon = amount > 0 ? ArrowUp : amount < 0 ? ArrowDown : null;
  return (
    <div className={`flex flex-col items-end ${changeColorClass(amount)}`}>
      <span className="inline-flex items-center gap-0.5 font-medium tabular-nums">
        {Icon && <Icon className="h-3 w-3" strokeWidth={2.5} />}
        {Math.abs(amount).toFixed(2)}
      </span>
      <span className="text-[11px] tabular-nums opacity-80">{pct !== null ? `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%` : ""}</span>
    </div>
  );
}

function MaAlignedIcon({ aligned }: { aligned: boolean | null }) {
  if (aligned === null) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  if (!aligned) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  return (
    <span className="inline-flex items-center gap-0.5 text-red-600 dark:text-red-400" title="MA5>MA10>MA20多頭排列">
      <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2.25} />
    </span>
  );
}

function formatSignedPct(v: number | null): string {
  return v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}

/**
 * 2026-10-14新增：營收動能標記（見revenueMomentum.ts）。只挑一個最強的狀態顯示（歷史新高 >
 * 營收加速 > 同期新高；減速另外標），其餘細節放title。顏色照台股慣例：正面=紅、負面=綠。
 * 依據scripts/backtest-revenue-chip.ts：單看營收公布，營收加速/歷史新高之後40日超額報酬在train/test
 * 都高於持平/減速；疊加在進場訊號上只有溫和加分（投信轉買最明顯，底部型態反而沒有），所以只當資訊
 * 標記，不當過濾條件。結論細節見docs/progress-status.md 2.35。
 */
function RevenueMomentumTag({ m }: { m: RevenueMomentumBadge | null }) {
  if (!m) return null;
  const label = m.allTimeHigh ? "營收創新高" : m.accelerating ? "營收加速" : m.sameMonthHigh ? "營收同期新高" : m.decelerating ? "營收減速" : null;
  if (!label) return null;
  const positive = label !== "營收減速";
  const flags = [m.allTimeHigh && "歷史新高", m.accelerating && "加速", m.sameMonthHigh && "同期新高", m.decelerating && "減速"].filter(Boolean).join("、");
  return (
    <span
      title={`${m.month} 月營收：近3月年增 ${formatSignedPct(m.yoy3Pct)}、近12月年增 ${formatSignedPct(m.yoy12Pct)}（${flags}）。加速＝近3月年增率為正且高於近12月5個百分點以上，減速反之`}
      className={`mt-0.5 inline-flex rounded px-1.5 py-px text-[10px] font-medium ${
        positive
          ? "bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-300"
          : "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300"
      }`}
    >
      {label}
    </span>
  );
}

function BollingerBadge({
  signal,
  trend,
  score,
  detail,
}: {
  signal: SectorTrendItem["bollingerSignal"];
  trend: SectorTrendItem["bollingerTrend"];
  score: SectorTrendItem["bollingerScore"];
  detail: string | null;
}) {
  const meta = getBollingerBadgeMeta(signal, trend);
  if (!meta) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  const Icon = meta.icon;
  return (
    <span className={`inline-flex items-center gap-0.5 whitespace-nowrap ${changeColorClass(score)}`} title={detail ?? undefined}>
      <Icon className="h-3.5 w-3.5" strokeWidth={2.25} />
      {meta.label}
    </span>
  );
}

/** 產業(TWSE官方產業別) + 對應板塊(group_config.json主題，如果有的話)——兩者是不同分類系統，
 * 板塊比較貼近使用者實際想看的供應鏈/概念族群，有的話一起顯示 */
function IndustryCell({ sector, themes }: { sector: SectorTrendItem["sector"]; themes: SectorTrendItem["themes"] }) {
  return (
    <div className="min-w-0">
      <div className="truncate">{sector.nameZh ?? sector.name}</div>
      {themes.length > 0 && (
        <div className="truncate text-[11px] text-zinc-400 dark:text-zinc-500">{themes.map((t) => t.nameZh ?? t.code).join("、")}</div>
      )}
    </div>
  );
}

function UnprovenBadge() {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-500 dark:bg-white/10 dark:text-zinc-400"
      title="用真實production資料回測過：這組條件本身沒有穩健正超額報酬，出現不代表歷史上會賺錢"
    >
      <CircleAlert className="h-3 w-3" strokeWidth={2.25} />
      效果未驗證
    </span>
  );
}


/** 20日均成交值：百萬元換成「億／萬」比較好讀 */
function formatTurnover(millions: number | null): string {
  if (millions === null) return "—";
  if (millions >= 100) return `${(millions / 100).toFixed(millions >= 1000 ? 0 : 1)}億`;
  return `${Math.round(millions * 100).toLocaleString()}萬`;
}

/** 成交值太低時用灰色提醒：1千萬以下對基金部位幾乎買不進去 */
function TurnoverCell({ millions }: { millions: number | null }) {
  const thin = millions !== null && millions < 10;
  return (
    <span
      className={`inline-flex items-center gap-1 tabular-nums ${thin ? "text-zinc-300 dark:text-zinc-600" : "text-zinc-600 dark:text-zinc-300"}`}
      title={thin ? "20日均成交值不到1千萬，流動性偏低" : "近20個交易日平均成交值"}
    >
      {thin && <Droplets className="h-3 w-3" strokeWidth={2.25} />}
      {formatTurnover(millions)}
    </span>
  );
}

function TrustCostDistanceCell({ item }: { item: SectorTrendItem }) {
  const d = trustCostDistancePct(item);
  if (d === null) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  return (
    <span className={`tabular-nums ${changeColorClass(d)}`} title={`收盤價 ${item.priceNow.toFixed(2)} vs 投信近60日成本 ${item.trustCostBasis?.toFixed(2)}`}>
      {d > 0 ? "+" : ""}
      {d.toFixed(1)}%
    </span>
  );
}

/** PE與族群內百分位：越低越便宜，前25%用紅色標出（台股慣例紅＝正面） */
function PeerPeCell({ item }: { item: SectorTrendItem }) {
  if (item.pe === null) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  const pct = item.pePeerPercentile;
  const cheap = pct !== null && pct <= 25;
  return (
    <div
      className="flex flex-col items-end text-xs tabular-nums"
      title={pct !== null ? `本益比 ${item.pe.toFixed(1)}，在「${item.pePeerGroup}」族群排第 ${Math.round(pct)} 百分位（0＝最便宜）` : `本益比 ${item.pe.toFixed(1)}（族群有效PE不足3檔，不排名）`}
    >
      <span className="text-zinc-600 dark:text-zinc-300">{item.pe.toFixed(1)}</span>
      <span className={cheap ? "font-semibold text-red-600 dark:text-red-400" : "text-zinc-400 dark:text-zinc-500"}>
        {pct !== null ? `P${Math.round(pct)}` : "—"}
      </span>
    </div>
  );
}

function regimeSideText(side: RegimeSideStats | null, isSellSide: boolean): string {
  if (!side || side.avgReturnPct === null) return "沒有樣本";
  const hit = isSellSide ? side.underperformRatePct : side.winRatePct;
  const hitLabel = isSellSide ? "跑輸大盤" : "勝率";
  return `平均${side.avgReturnPct >= 0 ? "+" : ""}${side.avgReturnPct.toFixed(1)}%・${hit?.toFixed(0) ?? "—"}%${hitLabel}・超額${
    side.excessReturnPct !== null ? `${side.excessReturnPct >= 0 ? "+" : ""}${side.excessReturnPct.toFixed(1)}%` : "—"
  }（N=${side.sampleSize.toLocaleString()}${side.reliable ? "" : "，樣本不足"}）`;
}

/**
 * 2026-12-29：訊號在多頭／空頭時各自的20日表現。目前環境那一側放前面、加粗，另一側淡化——
 * 使用者要看的是「現在這種環境下這個訊號歷史上怎麼樣」，不是被多頭樣本灌水的全期平均。
 */
function RegimeStatsLine({ stats, bull, status }: { stats: RegimeBacktestStats; bull: boolean | null; status: TacticalStatus }) {
  const isSellSide = SELL_SIDE_CATEGORIES.has(status);
  const sides: { key: "bull" | "bear"; label: string; side: RegimeSideStats | null }[] = [
    { key: "bull", label: "多頭時", side: stats.bull },
    { key: "bear", label: "空頭時", side: stats.bear },
  ];
  if (bull === false) sides.reverse();
  return (
    <div className="mt-1.5 flex flex-col gap-0.5 text-[11px] leading-relaxed sm:flex-row sm:flex-wrap sm:gap-x-4">
      {sides.map(({ key, label, side }) => {
        const current = bull !== null && (key === "bull") === bull;
        return (
          <span key={key} className={current ? "font-medium text-zinc-700 dark:text-zinc-200" : "text-zinc-400 dark:text-zinc-500"}>
            {current && <span className="mr-1 rounded bg-amber-100 px-1 py-px text-[10px] text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">目前</span>}
            {label}20日：{regimeSideText(side, isSellSide)}
          </span>
        );
      })}
    </div>
  );
}

/** 空方分類的「有效」定義跟多方相反——賣訊號後續跑輸大盤才是訊號本身有抓到東西，
 * 不是「報酬變成正的」才算過關 */
const SELL_SIDE_CATEGORIES = new Set(["trustTurnSell", "combinedSell"]);

/** 2026-08-21新增：拿walk-forward回測（backtestWalkForward.ts）算出的真實20日勝率/超額報酬
 * 取代靜態的「效果未驗證」——樣本數不足（見backtestSummary.ts的MIN_SAMPLE_SIZE_FOR_UI）的
 * 分類（目前是頭肩底，只有243筆事件）不會有這個badge，繼續顯示原本的UnprovenBadge。 */
function BacktestStatsBadge({ status, stats }: { status: TacticalStatus; stats: BadgeStats }) {
  const isSellSide = SELL_SIDE_CATEGORIES.has(status);
  // 賣方：之後平均還在漲就不能當賣出依據；買方：要贏過大盤超過一趟交易成本才算
  const confirms = isSellSide ? stats.avgReturnPct < 0 : stats.excessReturnPct > ROUND_TRIP_COST_PCT;
  /** 2026-09新增：badge主文字改成直接顯示「平均月報酬」本身（不是只顯示超額報酬）——
   * 使用者規劃部位/報酬目標時要看的是絕對數字，超額報酬只回答「有沒有比大盤好」，
   * 兩者都重要但絕對數字要放在最顯眼的位置，超額報酬/勝率的細節留在tooltip */
  const avgReturnLabel = `平均${stats.avgReturnPct >= 0 ? "+" : ""}${stats.avgReturnPct.toFixed(1)}%`;
  // 賣方訊號的命中＝之後跑輸大盤；winRatePct是「報酬>0」的比例，對賣方訊號是反過來的意思，不能沿用
  const hitRatePct = isSellSide ? stats.underperformRatePct : stats.winRatePct;
  const hitRateLabel = isSellSide ? "跑輸大盤" : "勝率";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
        confirms
          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-400"
          : "bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-400"
      }`}
      title={`用真實production資料回溯回測（樣本數N=${stats.sampleSize}）：訊號出現後20個交易日（約一個月），平均報酬${
        stats.avgReturnPct >= 0 ? "+" : ""
      }${stats.avgReturnPct.toFixed(1)}%，${hitRatePct.toFixed(0)}%的機率${isSellSide ? "股價比大盤同期表現差" : "報酬是正的"}，平均${
        isSellSide ? "跑輸" : "跑贏"
      }大盤(TAIEX)同期${Math.abs(stats.excessReturnPct).toFixed(1)}%。這是統計出來的歷史平均值，實際分布落差很大（多數樣本的中位數報酬遠低於平均值），不代表保證獲利，也不是投資建議。`}
    >
      <CircleAlert className="h-3 w-3" strokeWidth={2.25} />
      {avgReturnLabel}・{hitRatePct.toFixed(0)}%{hitRateLabel}
    </span>
  );
}

/**
 * 2026-08-18：台股版戰術面板改成表格（取代卡片版TrendColumn，美股不受影響）。
 *
 * 桌面版是完整表格；手機版2026-08-18再改版成堆疊卡片，不是表格橫向捲動——欄位增加到
 * 11欄之後，就算sticky第一欄，手機上還是要一直左右滑才看得到剩下的欄位，可讀性比堆疊
 * 卡片差。桌面版維持表格是因為欄位多、資訊密度高，適合掃描比較很多檔股票；手機螢幕窄，
 * 換成每檔股票一張卡、資訊用2欄grid排列，不用捲動就看得到全部欄位。
 */
export function TrendTable({
  status,
  items,
  loading,
  backtestStats,
  regimeBull = null,
  regimeStats,
  emptyHint,
}: {
  status: TacticalStatus;
  items: SectorTrendItem[];
  loading?: boolean;
  backtestStats?: BadgeStats;
  /** 目前大盤是否在200日線上，null＝不知道（資料不足） */
  regimeBull?: boolean | null;
  regimeStats?: RegimeBacktestStats;
  /** 篩選後沒有股票時，說明是被篩選條件擋掉的，不是分類本身沒股票 */
  emptyHint?: string;
}) {
  const meta = TACTICAL_STATUS_META[status];

  return (
    <Card className="!p-0 overflow-hidden">
      <div className="border-b border-zinc-100 px-4 py-3.5 dark:border-white/10">
        <SectionHeader
          icon={meta.icon}
          iconColor={meta.iconColor}
          title={meta.title}
          tooltip={<InfoTooltip>{meta.criteria}</InfoTooltip>}
        />
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{meta.subtitle}</p>
          {backtestStats ? (
            <BacktestStatsBadge status={status} stats={backtestStats} />
          ) : (
            meta.unproven && <UnprovenBadge />
          )}
        </div>
        {regimeStats && <RegimeStatsLine stats={regimeStats} bull={regimeBull} status={status} />}
        {backtestStats && <SignalEvidence stats={backtestStats} sellSide={SELL_SIDE_CATEGORIES.has(status)} />}
      </div>

      {loading ? (
        <div className="px-4 py-8 text-center text-sm text-zinc-400 dark:text-zinc-500">載入中…</div>
      ) : items.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-zinc-400 dark:text-zinc-500">{emptyHint ?? "目前沒有符合條件的股票"}</div>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="whitespace-nowrap border-b border-zinc-100 text-left text-[11px] font-medium text-zinc-400 dark:border-white/10 dark:text-zinc-500">
                  <th className="sticky left-0 z-10 bg-white px-4 py-2 font-medium dark:bg-zinc-900">股票</th>
                  <th className="px-3 py-2 text-left font-medium">產業</th>
                  <th className="px-3 py-2 text-right font-medium">收盤價</th>
                  <th className="px-3 py-2 text-right font-medium">今日漲跌</th>
                  <th className="px-3 py-2 text-right font-medium">
                    日均成交值
                    <InfoTooltip align="right">近20個交易日平均成交值（收盤×成交股數）。不到1千萬會變灰，對基金部位幾乎買不進去。</InfoTooltip>
                  </th>
                  <th className="px-3 py-2 text-right font-medium">買賣超張數(整體)</th>
                  <th className="px-3 py-2 text-right font-medium">買賣超(百萬,整體)</th>
                  <th className="px-3 py-2 text-right font-medium">投信買賣超</th>
                  <th className="px-3 py-2 text-right font-medium">買賣超天數</th>
                  <th className="px-3 py-2 text-right font-medium">籌碼5日</th>
                  <th className="px-3 py-2 text-right font-medium">10日</th>
                  <th className="px-3 py-2 text-right font-medium">20日</th>
                  <th className="px-3 py-2 text-center font-medium">MA排列</th>
                  <th className="px-3 py-2 text-center font-medium">布林訊號</th>
                  <th className="px-3 py-2 text-right font-medium">
                    支撐/壓力
                    <InfoTooltip align="right">
                      <ArrowUpToLine className="mr-1 inline h-3 w-3" strokeWidth={2.25} />壓力價（近60日高點）／
                      <ArrowDownToLine className="mr-1 inline h-3 w-3" strokeWidth={2.25} />支撐價（近60日低點）。已站上壓力或跌破支撐時數字會變色加粗。
                    </InfoTooltip>
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    外資/投信成本
                    <InfoTooltip align="right">
                      <Globe className="mr-1 inline h-3 w-3" strokeWidth={2.25} />外資／
                      <Landmark className="mr-1 inline h-3 w-3" strokeWidth={2.25} />投信，近60個交易日持續買超部位的加權平均成本價。
                    </InfoTooltip>
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    距投信成本
                    <InfoTooltip align="right">收盤價相對投信近60日買超成本的距離，正＝在成本之上。貼近成本代表跟投信站在差不多的價位。</InfoTooltip>
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    <Scale className="mr-1 inline h-3 w-3" strokeWidth={2.25} />
                    PE／族群
                    <InfoTooltip align="right">上：本益比；下：在同族群（group_config第一個收錄它的題材，沒有則用產業別）的PE百分位，P0＝最便宜、P100＝最貴，前25%標紅。</InfoTooltip>
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    型態訊號
                    <InfoTooltip align="right">
                      <Waves className="mr-1 inline h-3 w-3" strokeWidth={2.25} />
                      偵測到的底部反轉型態（頭肩底/N字底），獨立於上面的戰術分類，跟其他分頁不互斥。滑鼠停留看完整說明。
                    </InfoTooltip>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-white/10">
                {items.map((item) => (
                  <tr key={item.ticker} className="group">
                    <td className="sticky left-0 z-10 min-w-[140px] bg-white px-4 py-2.5 group-hover:bg-zinc-50 dark:bg-zinc-900 dark:group-hover:bg-white/[0.03]">
                      <Link href={`/tw/stock/${item.ticker}`} className="block hover:underline">
                        <div className="truncate font-semibold text-zinc-900 dark:text-zinc-100">{stripCompanySuffix(item.companyName)}</div>
                        <div className="text-xs text-zinc-400 dark:text-zinc-500">{item.ticker}</div>
                      </Link>
                      <RevenueMomentumTag m={item.revenueMomentum} />
                      <AttentionTags attention={item.attention} />
                    </td>
                    <td className="max-w-[160px] px-3 py-2.5 text-xs text-zinc-500 dark:text-zinc-400">
                      <IndustryCell sector={item.sector} themes={item.themes} />
                    </td>
                    <td className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${changeColorClass(item.todayChangeAmount)}`}>
                      {item.priceNow.toFixed(2)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <ChangeCell amount={item.todayChangeAmount} pct={item.todayChangePct} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs">
                      <TurnoverCell millions={item.avgTurnover20dMillions} />
                    </td>
                    <td className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${changeColorClass(item.netBuySellLots)}`}>
                      {formatLots(item.netBuySellLots)}
                    </td>
                    <td className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${changeColorClass(item.netBuySellAmountMillions)}`}>
                      {formatAmount(item.netBuySellAmountMillions)}
                    </td>
                    <td className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${changeColorClass(item.trustNetBuyLots)}`}>
                      {formatLots(item.trustNetBuyLots)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-zinc-500 dark:text-zinc-400">
                      {formatStreakDays(item.signalStreakTradingDays)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-zinc-600 dark:text-zinc-300">
                      {formatConcentration(item.chipConcentration5)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-zinc-600 dark:text-zinc-300">
                      {formatConcentration(item.chipConcentration10)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-zinc-600 dark:text-zinc-300">
                      {formatConcentration(item.chipConcentration20)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-center">
                      <MaAlignedIcon aligned={item.maAligned} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-center">
                      <BollingerBadge signal={item.bollingerSignal} trend={item.bollingerTrend} score={item.bollingerScore} detail={item.bollingerDetail} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <SupportResistanceCell support={item.support} resistance={item.resistance} priceStatus={item.priceStatus} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <CostBasisCell foreignCostBasis={item.foreignCostBasis} trustCostBasis={item.trustCostBasis} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs">
                      <TrustCostDistanceCell item={item} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <PeerPeCell item={item} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <BottomPatternCell
                        type={item.bottomPatternType}
                        stage={item.bottomPatternStage}
                        description={item.bottomPatternDescription}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col divide-y divide-zinc-100 md:hidden dark:divide-white/10">
            {items.map((item) => (
              <Link key={item.ticker} href={`/tw/stock/${item.ticker}`} className="block px-4 py-3 active:bg-zinc-50 dark:active:bg-white/[0.03]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-zinc-900 dark:text-zinc-100">{stripCompanySuffix(item.companyName)}</div>
                    <div className="text-xs text-zinc-400 dark:text-zinc-500">
                      {item.ticker} <RevenueMomentumTag m={item.revenueMomentum} />
                    </div>
                    <AttentionTags attention={item.attention} />
                    <div className="mt-0.5 truncate text-[11px] text-zinc-400 dark:text-zinc-500">
                      {item.sector.nameZh ?? item.sector.name}
                      {item.themes.length > 0 && <> · {item.themes.map((t) => t.nameZh ?? t.code).join("、")}</>}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className={`tabular-nums ${changeColorClass(item.todayChangeAmount)}`}>{item.priceNow.toFixed(2)}</div>
                    <ChangeCell amount={item.todayChangeAmount} pct={item.todayChangePct} />
                  </div>
                </div>

                <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">買賣超張數(整體)</span>
                    <span className={`tabular-nums font-medium ${changeColorClass(item.netBuySellLots)}`}>{formatLots(item.netBuySellLots)}</span>
                  </div>
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">買賣超(百萬,整體)</span>
                    <span className={`tabular-nums font-medium ${changeColorClass(item.netBuySellAmountMillions)}`}>
                      {formatAmount(item.netBuySellAmountMillions)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">投信買賣超</span>
                    <span className={`tabular-nums font-medium ${changeColorClass(item.trustNetBuyLots)}`}>{formatLots(item.trustNetBuyLots)}</span>
                  </div>
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">買賣超天數</span>
                    <span className="tabular-nums font-medium text-zinc-600 dark:text-zinc-300">{formatStreakDays(item.signalStreakTradingDays)}</span>
                  </div>
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">MA排列 / 布林</span>
                    <span className="flex items-center gap-1.5">
                      <MaAlignedIcon aligned={item.maAligned} />
                      <BollingerBadge signal={item.bollingerSignal} trend={item.bollingerTrend} score={item.bollingerScore} detail={item.bollingerDetail} />
                    </span>
                  </div>
                  <div className="col-span-2 flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="shrink-0 text-zinc-400 dark:text-zinc-500">籌碼集中度 5/10/20日</span>
                    <span className="whitespace-nowrap tabular-nums font-medium text-zinc-600 dark:text-zinc-300">
                      {formatConcentration(item.chipConcentration5)} / {formatConcentration(item.chipConcentration10)} / {formatConcentration(item.chipConcentration20)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">支撐/壓力</span>
                    <span className="text-right tabular-nums font-medium text-zinc-600 dark:text-zinc-300">
                      {formatPrice(item.support)} / {formatPrice(item.resistance)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">日均成交值</span>
                    <TurnoverCell millions={item.avgTurnover20dMillions} />
                  </div>
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">PE／族群百分位</span>
                    <span className="tabular-nums font-medium text-zinc-600 dark:text-zinc-300">
                      {item.pe !== null ? item.pe.toFixed(1) : "—"} / {item.pePeerPercentile !== null ? `P${Math.round(item.pePeerPercentile)}` : "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">距投信成本</span>
                    <TrustCostDistanceCell item={item} />
                  </div>
                  <div className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                    <span className="text-zinc-400 dark:text-zinc-500">外資/投信成本</span>
                    <span className="text-right tabular-nums font-medium text-zinc-600 dark:text-zinc-300">
                      {formatPrice(item.foreignCostBasis)} / {formatPrice(item.trustCostBasis)}
                    </span>
                  </div>
                  {(item.priceStatus === "aboveResistance" || item.priceStatus === "belowSupport") && (
                    <div className="col-span-2 flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]">
                      <span className="text-zinc-400 dark:text-zinc-500">支撐/壓力狀態</span>
                      <span
                        className={`font-medium ${
                          item.priceStatus === "aboveResistance"
                            ? "text-red-600 dark:text-red-400"
                            : "text-emerald-600 dark:text-emerald-400"
                        }`}
                      >
                        {item.priceStatus === "aboveResistance" ? "已站上壓力" : "已跌破支撐"}
                      </span>
                    </div>
                  )}
                  {item.bottomPatternType !== null && (
                    <div
                      className="col-span-2 flex items-center justify-between rounded bg-zinc-50 px-2 py-1 dark:bg-white/[0.04]"
                      title={item.bottomPatternDescription ?? undefined}
                    >
                      <span className="text-zinc-400 dark:text-zinc-500">型態訊號</span>
                      <span
                        className={`font-medium ${
                          item.bottomPatternStage === "confirmed"
                            ? "text-red-600 dark:text-red-400"
                            : "text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        {item.bottomPatternType === "headShoulders" ? "頭肩底" : "N字底"}・
                        {item.bottomPatternStage === "confirmed" ? "已突破確認" : "即將突破"}
                      </span>
                    </div>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}
