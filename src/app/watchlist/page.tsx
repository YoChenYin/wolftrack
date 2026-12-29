import Link from "next/link";
import { Star, LogOut, Radio, Crosshair, Bell, NotebookText, ArrowUpRight, Briefcase } from "lucide-react";
import { getCurrentUser } from "@/lib/auth/dal";
import { getMonitorData, type MonitorRow } from "@/lib/monitor/queryMonitor";
import type { MonitorEvent } from "@/lib/monitor/monitorEvents";
import { computeTrackRecord } from "@/lib/trend/tw/trackRecord";
import { listSearchableStocks } from "@/lib/trend/tw/positionTracking";
import { removeFromWatchlist } from "@/lib/watchlist/actions";
import { logout } from "@/lib/auth/actions";
import { getVapidPublicKey } from "@/lib/push/webPush";
import { stripCompanySuffix } from "@/lib/formatCompanyName";
import { twReturnColor } from "@/lib/tw/color";
import { Card } from "@/components/ui/Card";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { CsvExportButton } from "@/components/ui/CsvExportButton";
import { csvNumber, csvTicker, type CsvData } from "@/lib/csv";
import { Sparkline } from "@/components/ui/Sparkline";
import { InfoTooltip } from "@/components/InfoTooltip";
import { PositionTracker } from "@/components/tw/PositionTracker";
import { PushSettings } from "@/components/monitor/PushSettings";
import { BriefCard, type BriefView } from "@/components/brief/BriefCard";
import { PortfolioSummary } from "@/components/brief/PortfolioSummary";
import { collectUserFacts } from "@/lib/brief/collectFacts";
import type { BriefContent } from "@/lib/brief/generateBrief";
import { hasFeature } from "@/lib/auth/permissions";
import { prisma } from "@/lib/prisma";

// 個人化清單，不能被凍結成靜態快照
export const dynamic = "force-dynamic";

/**
 * 2026-12-29：觀察清單改成「每日監控中心」——把原本分散的三個個人追蹤功能合在一頁：
 * 1. 今日異動：觀察清單＋持倉今天發生的事（從每日異動報告挑出來，跟推播內容同一份）
 * 2. 持倉：原本在績效驗證頁的「我的進場追蹤」搬過來（同一個元件），每天依出場規則提醒
 * 3. 觀察清單：每檔附今天的訊號、距法人成本、營收動能，不再只有收盤價
 * 完整交易紀錄（/trade-log）保留，從這裡連過去。
 */
const BRIEF_HISTORY_COUNT = 10;

/** AI每日簡報（只有aiBrief權限才查）：指定日期或最新一份，加上最近幾份的日期清單 */
async function loadBrief(userId: number, date: string | undefined): Promise<{ brief: BriefView | null; history: string[] }> {
  const validDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date) : null;
  const [row, recent] = await Promise.all([
    prisma.dailyBrief.findFirst({
      where: { userId, ...(validDate ? { briefDate: validDate } : {}) },
      orderBy: { briefDate: "desc" },
    }),
    prisma.dailyBrief.findMany({ where: { userId }, orderBy: { briefDate: "desc" }, take: BRIEF_HISTORY_COUNT, select: { briefDate: true } }),
  ]);
  const toDate = (d: Date) => d.toISOString().slice(0, 10);
  return {
    brief: row
      ? {
          briefDate: toDate(row.briefDate),
          status: row.status,
          content: row.content as unknown as BriefContent | null,
          issues: Array.isArray(row.issues) ? (row.issues as string[]) : [],
          model: row.model,
          createdAt: row.createdAt.toISOString(),
        }
      : null,
    history: recent.map((r) => toDate(r.briefDate)).reverse(),
  };
}

export default async function WatchlistPage({ searchParams }: { searchParams: Promise<{ brief?: string }> }) {
  const user = await getCurrentUser();
  if (!user) return null; // proxy.ts已經攔截未登入導去/login，這裡是防禦性寫法

  const canBrief = hasFeature(user, "aiBrief");
  const { brief: briefParam } = await searchParams;
  const [monitor, trackRecord, briefData] = await Promise.all([
    getMonitorData(user.id),
    computeTrackRecord(),
    canBrief ? loadBrief(user.id, briefParam) : Promise.resolve(null),
  ]);
  const [stocks, userFacts] = await Promise.all([listSearchableStocks(trackRecord.latestDate), collectUserFacts(user.id, monitor)]);
  // 簡報裡的股票代號顯示成名稱（持倉、觀察清單、當天facts裡的新訊號都可能出現）
  const briefNames = new Map<string, string>(monitor.rows.map((r) => [r.ticker, stripCompanySuffix(r.companyName)]));
  if (briefData?.brief) {
    const facts = (await prisma.dailyBrief.findFirst({
      where: { userId: user.id, briefDate: new Date(briefData.brief.briefDate) },
      select: { facts: true },
    }))?.facts as { market?: { newLongSignalPicks?: { ticker: string; name: string }[] } } | undefined;
    for (const p of facts?.market?.newLongSignalPicks ?? []) briefNames.set(p.ticker, stripCompanySuffix(p.name));
  }
  const watchRows = monitor.rows.filter((r) => r.inWatchlist);
  const reportIsCurrent = monitor.reportDate !== null && monitor.reportDate === monitor.latestTradeDate;

  return (
    <div
      className="relative flex flex-1 flex-col overflow-hidden font-[family:var(--font-tw-sans)] dark:bg-zinc-950"
      style={{ background: "var(--tw-canvas)" }}
    >
      <main className="relative mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6">
        <header className="tw-reveal flex items-start justify-between gap-4">
          <div>
            <div className="flex items-baseline gap-3">
              <h1
                className="font-[family:var(--font-tw-display)] text-3xl font-semibold tracking-tight"
                style={{
                  backgroundImage: "var(--tw-heading-gradient)",
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                }}
              >
                我的追蹤
              </h1>
              <span className="font-[family:var(--font-tw-mono)] text-xs font-medium tracking-wide text-amber-800/60 dark:text-amber-400/70">
                WOLFTRACK · MONITOR
              </span>
            </div>
            <div className="mt-2 h-px w-24 bg-gradient-to-r from-amber-700/50 to-transparent dark:from-amber-400/40" />
            <p className="mt-3 max-w-xl text-sm text-zinc-500 dark:text-zinc-400">
              每天收盤後看這一頁：持倉該不該出場、觀察清單今天有什麼變化。
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            <span className="text-xs text-zinc-400 dark:text-zinc-500">{user.name ?? user.email}</span>
            <form action={logout}>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-zinc-500 ring-1 ring-zinc-200 transition-colors hover:text-zinc-800 dark:text-zinc-400 dark:ring-white/10 dark:hover:text-zinc-100"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={2.25} />
                登出
              </button>
            </form>
          </div>
        </header>

        {briefData && (
          <div className="tw-reveal" style={{ animationDelay: "20ms" }}>
            <BriefCard brief={briefData.brief} history={briefData.history} names={briefNames} />
          </div>
        )}

        <div className="tw-reveal grid gap-4 md:grid-cols-[1fr_auto]" style={{ animationDelay: "40ms" }}>
          <Card>
            <SectionHeader icon={Bell} iconColor="amber" title="每日追蹤推播" />
            <div className="mt-3">
              <PushSettings vapidPublicKey={getVapidPublicKey()} />
            </div>
          </Card>
          <Link
            href="/trade-log"
            className="group flex items-center justify-between gap-6 rounded-2xl bg-white/80 px-5 py-4 ring-1 ring-zinc-900/[0.06] transition-colors hover:bg-white dark:bg-white/[0.03] dark:ring-white/[0.08] dark:hover:bg-white/[0.06]"
          >
            <span className="flex items-center gap-2 text-sm font-semibold text-zinc-800 dark:text-zinc-100">
              <NotebookText className="h-4 w-4 text-zinc-400" strokeWidth={2.25} />
              完整交易紀錄與績效歸因
            </span>
            <ArrowUpRight className="h-4 w-4 text-zinc-400 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" strokeWidth={2.25} />
          </Link>
        </div>

        <div className="tw-reveal" style={{ animationDelay: "80ms" }}>
          <Card>
            <SectionHeader
              icon={Radio}
              iconColor="rose"
              title={`今日異動${monitor.reportDate ? `（${monitor.reportDate}）` : ""}`}
              tooltip={
                <InfoTooltip>
                  持倉的出場規則提醒，加上觀察清單與持倉在每日異動報告裡的事件：進出戰術分類、站上壓力／跌破支撐、穿越法人成本、底部型態進展。只描述客觀變化，不是買賣建議。開啟推播後，有異動的交易日會收到同一份摘要。
                </InfoTooltip>
              }
            />
            {!reportIsCurrent && monitor.reportDate && (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">最新交易日的異動報告還沒產生，下面是 {monitor.reportDate} 的事件。</p>
            )}
            <EventList events={monitor.events} />
          </Card>
        </div>

        <div className="tw-reveal" style={{ animationDelay: "120ms" }} id="positions">
          <Card>
            <SectionHeader icon={Crosshair} iconColor="rose" title={`持倉（${monitor.positions.length}）`} />
            <p className="mt-1 text-xs text-zinc-400 dark:text-zinc-500">
              記錄真實進場後，每天依
              <Link href="/tw/track-record" className="mx-0.5 underline decoration-dotted underline-offset-2 hover:text-zinc-600 dark:hover:text-zinc-300">
                績效驗證
              </Link>
              同一套出場規則提醒續抱或出場
            </p>
            <div className="mt-4">
              <PortfolioSummary facts={userFacts} />
            </div>
            <div className="mt-4">
              <PositionTracker
                loggedIn
                latestDate={trackRecord.latestDate}
                todaySignals={trackRecord.todaySignals}
                stocks={stocks}
                positions={monitor.positions}
              />
            </div>
          </Card>
        </div>

        <div className="tw-reveal" style={{ animationDelay: "160ms" }}>
          <Card className="!p-0 overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 pt-5">
              <SectionHeader icon={Star} iconColor="amber" title={`觀察清單（${watchRows.length}）`} />
              {watchRows.length > 0 && (
                <CsvExportButton filename={`wolftrack-觀察清單-${monitor.latestTradeDate ?? "latest"}.csv`} data={watchlistCsv(watchRows)} />
              )}
            </div>
            {watchRows.length === 0 ? (
              <p className="px-5 pb-5 pt-3 text-sm text-zinc-500 dark:text-zinc-400">
                還沒有加入任何股票——到台股個股頁按「加入觀察」就會出現在這裡。
              </p>
            ) : (
              <WatchTable rows={watchRows} />
            )}
          </Card>
        </div>
      </main>
    </div>
  );
}

const TONE_DOT: Record<MonitorEvent["tone"], string> = {
  positive: "bg-red-500 dark:bg-red-400",
  negative: "bg-emerald-500 dark:bg-emerald-400",
  neutral: "bg-zinc-300 dark:bg-zinc-600",
  alert: "bg-amber-500 dark:bg-amber-400 ring-4 ring-amber-500/15",
};

function EventList({ events }: { events: MonitorEvent[] }) {
  if (events.length === 0) {
    return <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">你追蹤的股票今天沒有異動。</p>;
  }
  return (
    <ul className="mt-3 flex flex-col divide-y divide-zinc-100 dark:divide-white/5">
      {events.map((e, i) => (
        <li key={`${e.ticker}-${i}`} className="flex items-start gap-3 py-2.5">
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${TONE_DOT[e.tone]}`} />
          <div className="min-w-0 text-sm">
            <Link href={`/tw/stock/${e.ticker}`} className="font-semibold text-zinc-900 hover:underline dark:text-zinc-100">
              {stripCompanySuffix(e.name)}
            </Link>
            <span className="ml-1.5 font-[family:var(--font-tw-mono)] text-xs text-zinc-400">{e.ticker}</span>
            {e.isPosition && (
              <span className="ml-2 inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-px align-[1px] text-[10px] font-medium text-rose-700 dark:bg-rose-400/10 dark:text-rose-300">
                <Briefcase className="h-2.5 w-2.5" strokeWidth={2.5} />
                持倉
              </span>
            )}
            <div className="mt-0.5 text-zinc-600 dark:text-zinc-300">{e.text}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function pct(v: number | null): string {
  return v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function RevenueTag({ m }: { m: MonitorRow["revenueMomentum"] }) {
  if (!m) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  const label = m.allTimeHigh ? "創新高" : m.accelerating ? "加速" : m.sameMonthHigh ? "同期新高" : m.decelerating ? "減速" : "持平";
  const tone = m.decelerating
    ? "text-emerald-700 dark:text-emerald-400"
    : label === "持平"
      ? "text-zinc-500 dark:text-zinc-400"
      : "text-red-700 dark:text-red-400";
  return (
    <span className={`text-xs ${tone}`} title={`${m.month} 月營收：近3月年增 ${pct(m.yoy3Pct)}、近12月年增 ${pct(m.yoy12Pct)}`}>
      {label}
      <span className="ml-1 tabular-nums text-zinc-400 dark:text-zinc-500">{pct(m.yoy3Pct)}</span>
    </span>
  );
}

function SignalCell({ row }: { row: MonitorRow }) {
  if (!row.signal && !row.bottomPattern) return <span className="text-xs text-zinc-300 dark:text-zinc-600">無訊號</span>;
  return (
    <div className="flex flex-col gap-0.5">
      {row.signal && (
        <span
          title={row.signal.reason ?? undefined}
          className={`inline-flex w-fit rounded px-1.5 py-px text-[11px] font-medium ${
            row.signal.side === "long"
              ? "bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-300"
              : "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300"
          }`}
        >
          {row.signal.label}
          {row.signal.streakDays !== null && row.signal.streakDays > 1 && <span className="ml-1 opacity-70">第{row.signal.streakDays}天</span>}
        </span>
      )}
      {row.bottomPattern && (
        <span className={`text-[11px] ${row.bottomPattern.confirmed ? "font-medium text-red-600 dark:text-red-400" : "text-amber-600 dark:text-amber-400"}`}>
          {row.bottomPattern.label}
          {row.bottomPattern.confirmed ? "突破確認" : "接近突破"}
        </span>
      )}
    </div>
  );
}

function CostCell({ trust, foreign }: { trust: number | null; foreign: number | null }) {
  if (trust === null && foreign === null) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  return (
    <div className="flex flex-col items-end text-xs tabular-nums">
      <span className={twReturnColor(trust)} title="距投信近60日成本">
        投 {pct(trust)}
      </span>
      <span className={twReturnColor(foreign)} title="距外資近60日成本">
        外 {pct(foreign)}
      </span>
    </div>
  );
}

function watchlistCsv(rows: MonitorRow[]): CsvData {
  return {
    headers: [
      "收盤日期", "代號", "名稱", "收盤", "今日漲跌%", "持倉中", "今日訊號", "連續天數", "底部型態", "距投信成本%", "距外資成本%",
      "20日均成交值(百萬)", "營收月份", "近3月營收年增%", "近12月營收年增%", "備註",
    ],
    rows: rows.map((r) => [
      r.closeDate, csvTicker(r.ticker), stripCompanySuffix(r.companyName), csvNumber(r.close), csvNumber(r.todayChangePct),
      r.isPosition ? "是" : "", r.signal?.label, r.signal?.streakDays,
      r.bottomPattern ? `${r.bottomPattern.label}${r.bottomPattern.confirmed ? "突破確認" : "接近突破"}` : null,
      csvNumber(r.trustCostDistancePct, 1), csvNumber(r.foreignCostDistancePct, 1), csvNumber(r.avgTurnover20dMillions, 1),
      r.revenueMomentum?.month, csvNumber(r.revenueMomentum?.yoy3Pct, 1), csvNumber(r.revenueMomentum?.yoy12Pct, 1), r.note,
    ]),
  };
}

function WatchTable({ rows }: { rows: MonitorRow[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        <thead>
          <tr className="border-y border-zinc-100 text-left text-[11px] font-medium text-zinc-400 dark:border-white/10 dark:text-zinc-500">
            <th className="px-5 py-2 font-medium">股票</th>
            <th className="px-3 py-2 text-right font-medium">收盤</th>
            <th className="px-3 py-2 text-right font-medium">今日</th>
            <th className="px-3 py-2 font-medium">近20日</th>
            <th className="px-3 py-2 font-medium">今日訊號</th>
            <th className="px-3 py-2 text-right font-medium">距法人成本</th>
            <th className="px-3 py-2 font-medium">月營收</th>
            <th className="px-5 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
          {rows.map((row) => (
            <tr key={row.stockId} className="hover:bg-zinc-50/60 dark:hover:bg-white/[0.02]">
              <td className="px-5 py-2.5">
                <Link href={`/tw/stock/${row.ticker}`} className="block hover:underline">
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">{stripCompanySuffix(row.companyName)}</span>
                  <span className="ml-1.5 font-[family:var(--font-tw-mono)] text-xs text-zinc-400">{row.ticker}</span>
                </Link>
                <div className="mt-0.5 flex items-center gap-1.5">
                  {row.isPosition && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-px text-[10px] font-medium text-rose-700 dark:bg-rose-400/10 dark:text-rose-300">
                      <Briefcase className="h-2.5 w-2.5" strokeWidth={2.5} />
                      持倉
                    </span>
                  )}
                  {row.priceStatus === "aboveResistance" && <span className="text-[10px] font-medium text-red-600 dark:text-red-400">站上壓力</span>}
                  {row.priceStatus === "belowSupport" && <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">跌破支撐</span>}
                  {row.avgTurnover20dMillions !== null && row.avgTurnover20dMillions < 10 && (
                    <span className="text-[10px] text-zinc-400" title="20日均成交值不到1千萬">
                      量少
                    </span>
                  )}
                </div>
              </td>
              <td className="px-3 py-2.5 text-right">
                <div className="font-[family:var(--font-tw-mono)] tabular-nums text-zinc-900 dark:text-zinc-100">{row.close?.toFixed(2) ?? "—"}</div>
                <div className="text-[10px] text-zinc-400 dark:text-zinc-500">{row.closeDate?.slice(5).replace("-", "/")}</div>
              </td>
              <td className={`px-3 py-2.5 text-right tabular-nums ${twReturnColor(row.todayChangePct)}`}>{pct(row.todayChangePct)}</td>
              <td className="px-3 py-2.5">
                {row.sparkline && row.sparkline.length > 1 ? (
                  <Sparkline values={row.sparkline} colorClassName={twReturnColor(row.sparkline.at(-1)! - row.sparkline[0])} />
                ) : (
                  <span className="text-zinc-300 dark:text-zinc-600">—</span>
                )}
              </td>
              <td className="px-3 py-2.5">
                <SignalCell row={row} />
              </td>
              <td className="px-3 py-2.5 text-right">
                <CostCell trust={row.trustCostDistancePct} foreign={row.foreignCostDistancePct} />
              </td>
              <td className="px-3 py-2.5">
                <RevenueTag m={row.revenueMomentum} />
              </td>
              <td className="px-5 py-2.5 text-right">
                <form action={removeFromWatchlist}>
                  <input type="hidden" name="stockId" value={row.stockId} />
                  <input type="hidden" name="currentPath" value="/watchlist" />
                  <button type="submit" className="text-xs font-medium text-zinc-400 transition-colors hover:text-rose-600 dark:text-zinc-500 dark:hover:text-rose-400">
                    移除
                  </button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
