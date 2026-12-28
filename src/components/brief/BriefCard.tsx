import Link from "next/link";
import { Sparkles, AlertTriangle, CircleAlert, ShieldAlert, Briefcase, TrendingUp } from "lucide-react";
import type { BriefContent } from "@/lib/brief/generateBrief";
import { HOLDING_ACTION_LABEL, type HoldingAction } from "@/lib/brief/portfolio";
import { RegenerateBriefButton } from "./RegenerateBriefButton";

export interface BriefView {
  briefDate: string;
  status: string;
  content: BriefContent | null;
  issues: string[];
  model: string;
  createdAt: string;
}

const ACTION_STYLE: Record<HoldingAction, string> = {
  exit_rule: "bg-amber-100 text-amber-900 ring-amber-600/20 dark:bg-amber-400/15 dark:text-amber-200 dark:ring-amber-300/20",
  reduce_weight: "bg-violet-50 text-violet-800 ring-violet-600/15 dark:bg-violet-400/10 dark:text-violet-200 dark:ring-violet-300/15",
  watch_risk: "bg-rose-50 text-rose-800 ring-rose-600/15 dark:bg-rose-400/10 dark:text-rose-200 dark:ring-rose-300/15",
  hold: "bg-zinc-100 text-zinc-600 ring-zinc-900/5 dark:bg-white/5 dark:text-zinc-300 dark:ring-white/10",
};

function md(date: string): string {
  return date.slice(5).replace("-", "/");
}

/**
 * 2026-12-29：AI每日簡報卡片，放在「我的追蹤」最上面。只有有aiBrief權限的人看得到（頁面判斷）。
 * 視覺上刻意跟下面的資料卡片區隔（深色琥珀底），讓人一眼知道這段是AI整理的摘要、不是原始資料。
 */
export function BriefCard({ brief, history, names }: { brief: BriefView | null; history: string[]; names: Map<string, string> }) {
  const c = brief?.content ?? null;
  return (
    <section
      id="brief"
      className="relative scroll-mt-6 overflow-hidden rounded-2xl bg-[#fffaf0] p-5 ring-1 ring-amber-900/10 sm:p-6 dark:bg-[#1a140e] dark:ring-amber-300/10"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(120% 80% at 0% 0%, rgba(245,158,11,0.16), transparent 60%), radial-gradient(90% 70% at 100% 100%, rgba(244,63,94,0.07), transparent 55%)",
        }}
      />
      <div className="relative">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-amber-800 dark:text-amber-300">
            <Sparkles className="h-3.5 w-3.5" strokeWidth={2.25} />
            AI 每日簡報
            {brief && <span className="font-[family:var(--font-tw-mono)] font-medium text-amber-800/60 dark:text-amber-300/60">{brief.briefDate}</span>}
          </div>
          {c && <h2 className="mt-2 max-w-2xl font-[family:var(--font-tw-display)] text-xl font-semibold leading-snug text-zinc-900 dark:text-zinc-50">{c.headline}</h2>}
        </div>
        <RegenerateBriefButton hasBrief={brief !== null} />
      </div>

      {!brief && <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-300">還沒有簡報。每個交易日收盤更新後會自動產生，也可以按右上角現在產生。</p>}

      {brief && brief.status === "failed" && (
        <p className="mt-3 flex items-start gap-1.5 text-sm text-rose-700 dark:text-rose-300">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.25} />
          產生失敗：{brief.issues.join("；")}
        </p>
      )}

      {brief && brief.status === "unverified" && (
        <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-amber-100/70 px-3 py-2 text-xs text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2.25} />
          這份簡報有數字沒通過核對，請以下方原始資料為準：{brief.issues.join("；")}
        </p>
      )}

      {c && (
        <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_1.15fr]">
          <div className="flex flex-col gap-5">
            <Section icon={TrendingUp} title="市場重點">
              <ol className="flex flex-col gap-2">
                {c.market.map((m, i) => (
                  <li key={i} className="flex gap-2.5 text-sm leading-relaxed text-zinc-700 dark:text-zinc-200">
                    <span className="mt-0.5 font-[family:var(--font-tw-mono)] text-xs font-semibold text-amber-700/70 dark:text-amber-400/70">{i + 1}</span>
                    {m}
                  </li>
                ))}
              </ol>
            </Section>
            <Section icon={ShieldAlert} title="需要注意">
              {c.alerts.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">今天沒有特別需要注意的事。</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {c.alerts.map((a, i) => (
                    <li key={i} className="flex gap-2.5 text-sm leading-relaxed text-zinc-700 dark:text-zinc-200">
                      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.level === "high" ? "bg-rose-500" : "bg-amber-400"}`} />
                      <span>
                        {a.ticker && (
                          <Link href={`/tw/stock/${a.ticker}`} className="mr-1 font-semibold text-zinc-900 hover:underline dark:text-zinc-50">
                            {names.get(a.ticker) ?? a.ticker}
                          </Link>
                        )}
                        {a.text}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <Section icon={Briefcase} title="持股檢查">
            {c.holdings.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">目前沒有記錄中的持倉。</p>
            ) : (
              <ul className="flex flex-col divide-y divide-amber-900/[0.07] dark:divide-white/5">
                {c.holdings.map((h) => (
                  <li key={h.ticker} className="flex flex-col gap-1 py-2.5 first:pt-0 sm:flex-row sm:items-start sm:gap-3">
                    <div className="flex shrink-0 items-center gap-2 sm:w-44">
                      <Link href={`/tw/stock/${h.ticker}`} className="text-sm font-semibold text-zinc-900 hover:underline dark:text-zinc-50">
                        {names.get(h.ticker) ?? h.ticker}
                      </Link>
                      <span className={`rounded px-1.5 py-px text-[11px] font-medium ring-1 ${ACTION_STYLE[h.action]}`}>{HOLDING_ACTION_LABEL[h.action]}</span>
                    </div>
                    <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">{h.reason}</p>
                  </li>
                ))}
              </ul>
            )}
            {c.portfolioNote && <p className="mt-3 rounded-lg bg-white/60 px-3 py-2 text-xs leading-relaxed text-zinc-600 dark:bg-white/5 dark:text-zinc-300">{c.portfolioNote}</p>}
          </Section>
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-amber-900/10 pt-3 text-[11px] text-zinc-400 dark:border-white/5 dark:text-zinc-500">
        <span>由 AI 依平台當天資料整理，數字皆經程式核對；描述的是事實與你採用的出場規則，不是投資建議。</span>
        {history.length > 1 && (
          <span className="flex flex-wrap items-center gap-1.5">
            過去簡報
            {history.map((d) => (
              <Link
                key={d}
                href={`/watchlist?brief=${d}#brief`}
                className={`rounded px-1.5 py-0.5 font-[family:var(--font-tw-mono)] ${
                  d === brief?.briefDate ? "bg-amber-200/60 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200" : "hover:text-zinc-700 dark:hover:text-zinc-300"
                }`}
              >
                {md(d)}
              </Link>
            ))}
          </span>
        )}
      </div>
      </div>
    </section>
  );
}

function Section({ icon: Icon, title, children }: { icon: typeof Sparkles; title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
        <Icon className="h-3.5 w-3.5" strokeWidth={2.25} />
        {title}
      </h3>
      {children}
    </div>
  );
}
