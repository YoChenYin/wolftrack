import Link from "next/link";
import { ChevronDown, Flame, Gauge, Landmark, Newspaper, Shuffle, Waves } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/Card";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { TwSectionNav } from "@/components/tw/TwSectionNav";
import { twReturnColor } from "@/lib/tw/color";
import { stripCompanySuffix } from "@/lib/formatCompanyName";
import { buildReportSections, type ReportRow, type ReportSection } from "@/lib/trend/tw/marketReportView";

// 每天資料都會變，不能在build time凍結
export const dynamic = "force-dynamic";

/**
 * 2026-12-29：恢復「全市場今日異動」頁（2026-10-27拿掉的/tw/report，報告一直有在產生）。
 * 舊版每類事件是一長串句子、超過30筆就看不到；這版多空並排、超過的收在「展開」裡、
 * 可以切換最近幾個交易日。只看自己追蹤的股票去/watchlist。
 */
const HISTORY_COUNT = 10;
const COLLAPSED_ROWS = 10;

const SECTION_META: Record<ReportSection["id"], { title: string; icon: LucideIcon; color: "blue" | "rose" | "amber" }> = {
  transitions: { title: "籌碼分類進出", icon: Shuffle, color: "blue" },
  breakouts: { title: "支撐壓力突破", icon: Gauge, color: "rose" },
  costBasis: { title: "穿越法人成本", icon: Landmark, color: "amber" },
  bottomPattern: { title: "底部型態進展", icon: Waves, color: "blue" },
  streaks: { title: "持續動能（同一分類5天以上）", icon: Flame, color: "amber" },
};

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

function parseDate(raw: string | string[] | undefined): Date | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export default async function TwMarketReportPage({ searchParams }: { searchParams: Promise<{ date?: string | string[] }> }) {
  const requested = parseDate((await searchParams).date);
  const recent = await prisma.twDailyMarketReport.findMany({
    orderBy: { reportDate: "desc" },
    take: HISTORY_COUNT,
    select: { reportDate: true },
  });
  // 指定日期沒有報告（例如假日）就退回最新一份
  const report =
    (requested && (await prisma.twDailyMarketReport.findUnique({ where: { reportDate: requested } }))) ||
    (await prisma.twDailyMarketReport.findFirst({ orderBy: { reportDate: "desc" } }));

  const sections = report ? buildReportSections(report) : [];
  const changePct = report?.taiexChangePct != null ? Number(report.taiexChangePct) : null;
  const activeDate = report ? isoDate(report.reportDate) : null;

  return (
    <div
      className="relative flex flex-1 flex-col overflow-hidden font-[family:var(--font-tw-sans)] dark:bg-zinc-950"
      style={{ background: "var(--tw-canvas)" }}
    >
      <main className="relative mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6">
        <header className="tw-reveal">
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
              今日異動
            </h1>
            <span className="font-[family:var(--font-tw-mono)] text-xs font-medium tracking-wide text-amber-800/60 dark:text-amber-400/70">
              WOLFTRACK · TW
            </span>
          </div>
          <div className="mt-2 h-px w-24 bg-gradient-to-r from-amber-700/50 to-transparent dark:from-amber-400/40" />
          <p className="mt-3 max-w-2xl text-sm text-zinc-500 dark:text-zinc-400">
            全市場追蹤中的股票，跟上一個交易日比有什麼變化。只看自己的股票請到
            <Link href="/watchlist" className="mx-1 underline decoration-dotted underline-offset-2 hover:text-zinc-800 dark:hover:text-zinc-200">
              我的追蹤
            </Link>
          </p>
          <div className="mt-4">
            <TwSectionNav />
          </div>
        </header>

        {!report ? (
          <Card>
            <SectionHeader icon={Newspaper} title="還沒有異動報告" />
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">至少要有兩個交易日的資料才能比對，下次收盤更新後會自動產生。</p>
          </Card>
        ) : (
          <>
            <nav aria-label="選擇報告日期" className="tw-reveal flex gap-1.5 overflow-x-auto pb-1" style={{ animationDelay: "40ms" }}>
              {recent.map((r) => {
                const date = isoDate(r.reportDate);
                const active = date === activeDate;
                return (
                  <Link
                    key={date}
                    href={`/tw/report?date=${date}`}
                    prefetch={false}
                    aria-current={active ? "page" : undefined}
                    title={date}
                    className={`shrink-0 rounded-full px-3 py-1 font-[family:var(--font-tw-mono)] text-xs tabular-nums transition-colors ${
                      active
                        ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                        : "text-zinc-500 ring-1 ring-zinc-200 hover:text-zinc-900 dark:text-zinc-400 dark:ring-white/10 dark:hover:text-zinc-100"
                    }`}
                  >
                    {date.slice(5).replace("-", "/")}
                  </Link>
                );
              })}
            </nav>

            <div className="tw-reveal" style={{ animationDelay: "80ms" }}>
              <Card>
                <div className="grid gap-6 md:grid-cols-[auto_1fr] md:gap-10">
                  <div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">加權指數</p>
                    <p className="mt-1 font-[family:var(--font-tw-display)] text-3xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {report.taiexClose !== null ? Number(report.taiexClose).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "—"}
                    </p>
                    <p className={`mt-0.5 text-sm font-medium tabular-nums ${twReturnColor(changePct)}`}>
                      {changePct !== null ? `${changePct > 0 ? "+" : ""}${changePct.toFixed(2)}%` : "—"}
                    </p>
                    <p className="mt-3 text-[11px] text-zinc-400 dark:text-zinc-500">
                      {activeDate} 對比 {isoDate(report.prevTradeDate)}
                    </p>
                  </div>
                  <Balance sections={sections} />
                </div>
              </Card>
            </div>

            {sections.map((s, i) => (
              <div key={s.id} id={s.id} className="tw-reveal scroll-mt-6" style={{ animationDelay: `${120 + i * 40}ms` }}>
                <SectionCard section={s} />
              </div>
            ))}

            <p className="text-xs leading-relaxed text-zinc-400 dark:text-zinc-500">
              只呈現資料庫裡可觀察到的客觀狀態變化，不構成投資建議，操作前請自行判斷並留意風險。
            </p>
          </>
        )}
      </main>
    </div>
  );
}

/** 每類事件的多空家數對照：左綠右紅，長度用同一個比例尺，一眼看出今天哪一邊事件多 */
function Balance({ sections }: { sections: ReportSection[] }) {
  // 底部型態的右欄是「失效」不是偏空，持續動能不是今天的變化，都不放進多空對照
  const rows = sections.filter((s) => s.id !== "bottomPattern" && s.id !== "streaks");
  const max = Math.max(1, ...rows.flatMap((s) => [s.up.rows.length, s.down.rows.length]));
  return (
    <div className="flex flex-col justify-center gap-3">
      {rows.map((s) => (
        <a key={s.id} href={`#${s.id}`} className="group block">
          <span className="text-xs font-medium text-zinc-600 group-hover:underline dark:text-zinc-300">{SECTION_META[s.id].title}</span>
          <span className="mt-1 grid grid-cols-2 gap-px">
            <span className="flex items-center justify-end gap-2">
              <span className="text-xs tabular-nums text-emerald-700 dark:text-emerald-400">{s.down.rows.length}</span>
              <span className="h-2 rounded-l-full bg-emerald-500/80" style={{ width: `${(s.down.rows.length / max) * 80}%` }} />
            </span>
            <span className="flex items-center gap-2">
              <span className="h-2 rounded-r-full bg-red-500/80" style={{ width: `${(s.up.rows.length / max) * 80}%` }} />
              <span className="text-xs tabular-nums text-red-700 dark:text-red-400">{s.up.rows.length}</span>
            </span>
          </span>
        </a>
      ))}
      <p className="text-[11px] text-zinc-400 dark:text-zinc-500">左：偏空事件數，右：偏多事件數</p>
    </div>
  );
}

function SectionCard({ section }: { section: ReportSection }) {
  const meta = SECTION_META[section.id];
  const total = section.up.rows.length + section.down.rows.length + (section.other?.rows.length ?? 0);
  return (
    <Card>
      <SectionHeader icon={meta.icon} iconColor={meta.color} title={`${meta.title}（${total}）`} />
      {total === 0 ? (
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">這一天沒有這類事件。</p>
      ) : (
        <div className={`mt-4 grid gap-x-8 gap-y-6 ${section.other ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
          <Column {...section.up} dot="bg-red-500" />
          <Column {...section.down} dot={section.id === "bottomPattern" ? "bg-zinc-400" : "bg-emerald-500"} />
          {section.other && <Column {...section.other} dot="bg-zinc-400" />}
        </div>
      )}
    </Card>
  );
}

function Column({ label, rows, dot }: { label: string; rows: ReportRow[]; dot: string }) {
  const rest = rows.slice(COLLAPSED_ROWS);
  return (
    <div className="min-w-0">
      <h3 className="flex items-center gap-2 border-b border-zinc-200 pb-2 text-xs font-medium text-zinc-600 dark:border-white/10 dark:text-zinc-300">
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
        {label}
        <span className="ml-auto tabular-nums text-zinc-400 dark:text-zinc-500">{rows.length}</span>
      </h3>
      {rows.length === 0 && <p className="py-2 text-xs text-zinc-400 dark:text-zinc-500">無</p>}
      <Rows rows={rows.slice(0, COLLAPSED_ROWS)} />
      {rest.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1 py-2 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 [&::-webkit-details-marker]:hidden">
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" strokeWidth={2.25} />
            其餘 {rest.length} 筆
          </summary>
          <Rows rows={rest} />
        </details>
      )}
    </div>
  );
}

function Rows({ rows }: { rows: ReportRow[] }) {
  return (
    <ul className="divide-y divide-zinc-100 dark:divide-white/5">
      {rows.map((r) => (
        <li key={r.key}>
          <Link
            href={`/tw/stock/${r.ticker}`}
            prefetch={false}
            title={r.note ?? undefined}
            className="flex items-baseline gap-3 py-2 transition-colors hover:bg-zinc-50 dark:hover:bg-white/[0.03]"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                {stripCompanySuffix(r.name)}
                <span className="ml-1.5 font-[family:var(--font-tw-mono)] text-xs font-normal text-zinc-400">{r.ticker}</span>
              </span>
              <span className="block text-xs tabular-nums text-zinc-500 dark:text-zinc-400">{r.detail}</span>
            </span>
            {r.price !== null && <span className="shrink-0 text-sm tabular-nums text-zinc-700 dark:text-zinc-300">{r.price.toFixed(2)}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
