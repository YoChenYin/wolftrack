import Link from "next/link";
import { Eye, Hourglass, Scale, Tag } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { InfoTooltip } from "@/components/InfoTooltip";
import { twReturnColor } from "@/lib/tw/color";
import { REPORT_WINDOW_DAYS } from "@/lib/attention/types";
import type { FocusStock, MarketFocus } from "@/lib/attention/queryMarketFocus";

const num = "font-[family:var(--font-tw-mono)] tabular-nums";
const yi = (v: number) => `${v > 0 ? "+" : ""}${Math.abs(v) >= 10 ? Math.round(v).toLocaleString() : v.toFixed(1)}`;

/** 報告立場跟法人實際買賣超是否同方向；買賣超太小（合計不到1億）不判斷，外資投信一買一賣也不硬判成同方向 */
function agreement(s: FocusStock): { label: string; className: string } | null {
  if (!s.flow || s.bullish === s.bearish) return null;
  const { foreign, trust } = s.flow;
  if (Math.min(Math.abs(foreign), Math.abs(trust)) >= 1 && foreign > 0 !== trust > 0) {
    return { label: "外資投信不同調", className: "text-zinc-500 dark:text-zinc-400" };
  }
  const net = foreign + trust;
  if (Math.abs(net) < 1) return null;
  return s.bullish > s.bearish === net > 0
    ? { label: "說做一致", className: "text-zinc-500 dark:text-zinc-400" }
    : { label: net > 0 ? "看空但買超" : "看多但賣超", className: "font-semibold text-amber-700 dark:text-amber-400" };
}

/** 2026-12-29：法人報告頁最上方的整理——法人在看哪些股票、說的跟做的是否一致、在等什麼條件 */
export function MarketFocusPanel({ focus }: { focus: MarketFocus }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <SectionHeader
            icon={Eye}
            iconColor="amber"
            title="法人在看哪些股票"
            tooltip={
              <InfoTooltip>
                近{REPORT_WINDOW_DAYS}天的法人報告點名的個股，依篇數排序；右邊是外資與投信近20個交易日實際買賣超金額（張數×當日收盤價）。報告是公開文章，實際買賣才是他們真的做的事，兩者相反時要多留意。
              </InfoTooltip>
            }
          />
          {focus.stocks.length === 0 ? (
            <p className="mt-4 text-sm text-zinc-400 dark:text-zinc-500">
              近{REPORT_WINDOW_DAYS}天的{focus.articleCount}篇報告沒有連結到追蹤中的個股。
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="whitespace-nowrap text-[11px] text-zinc-400 dark:text-zinc-500">
                    <th className="pb-1.5 text-left font-medium">股票</th>
                    <th className="px-2 pb-1.5 text-left font-medium">報告立場</th>
                    <th className="px-2 pb-1.5 text-right font-medium">外資（億）</th>
                    <th className="px-2 pb-1.5 text-right font-medium">投信（億）</th>
                    <th className="hidden pb-1.5 pl-2 text-right font-medium sm:table-cell">對照</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/10">
                  {focus.stocks.map((s) => {
                    const a = agreement(s);
                    return (
                      <tr key={s.ticker}>
                        <td className="py-2">
                          <Link href={`/tw/stock/${s.ticker}`} className="block hover:underline" title={s.role ?? undefined}>
                            <span className="whitespace-nowrap font-semibold text-zinc-900 dark:text-zinc-100">{s.name}</span>
                            <span className={`ml-1.5 inline-block text-[11px] text-zinc-400 ${num}`}>{s.ticker}</span>
                          </Link>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-xs text-zinc-600 dark:text-zinc-300">
                          {s.count}篇
                          {s.bullish > 0 && <span className="ml-1 text-red-600 dark:text-red-400">多{s.bullish}</span>}
                          {s.bearish > 0 && <span className="ml-1 text-emerald-600 dark:text-emerald-400">空{s.bearish}</span>}
                          {a && <span className={`block text-[11px] sm:hidden ${a.className}`}>{a.label}</span>}
                        </td>
                        <td className={`px-2 py-2 text-right text-xs ${num} ${twReturnColor(s.flow?.foreign ?? null)}`}>{s.flow ? yi(s.flow.foreign) : "—"}</td>
                        <td className={`px-2 py-2 text-right text-xs ${num} ${twReturnColor(s.flow?.trust ?? null)}`}>{s.flow ? yi(s.flow.trust) : "—"}</td>
                        <td className={`hidden whitespace-nowrap py-2 pl-2 text-right text-[11px] sm:table-cell ${a?.className ?? "text-zinc-300 dark:text-zinc-600"}`}>{a?.label ?? "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <SectionHeader
            icon={Scale}
            iconColor="blue"
            title="法人實際買最多"
            tooltip={<InfoTooltip>外資＋投信近20個交易日合計買超金額最高的個股（不含ETF，只含本站追蹤的股票）。標「報告有提」的代表近{REPORT_WINDOW_DAYS}天也出現在法人報告裡。</InfoTooltip>}
          />
          <ol className="mt-3 divide-y divide-zinc-100 dark:divide-white/10">
            {focus.topBuys.map((s) => (
              <li key={s.ticker} className="flex items-center gap-2 py-2 text-sm">
                <Link href={`/tw/stock/${s.ticker}`} className="min-w-0 truncate font-semibold text-zinc-900 hover:underline dark:text-zinc-100">
                  {s.name} <span className={`text-[11px] font-normal text-zinc-400 ${num}`}>{s.ticker}</span>
                </Link>
                {s.mentioned && <span className="shrink-0 rounded bg-amber-100 px-1 py-px text-[10px] font-medium text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">報告有提</span>}
                <span className={`ml-auto shrink-0 text-right text-xs ${num}`}>
                  <span className={`block font-semibold ${twReturnColor(s.foreign + s.trust)}`}>{yi(s.foreign + s.trust)}億</span>
                  <span className="block text-[10px] text-zinc-400 dark:text-zinc-500">
                    外{yi(s.foreign)}・投{yi(s.trust)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          {focus.flowAsOf && <p className="mt-2 text-[11px] text-zinc-400 dark:text-zinc-500">買賣超資料到 {focus.flowAsOf}</p>}
        </Card>
      </div>

      {focus.conditions.length > 0 && (
        <Card>
          <SectionHeader
            icon={Hourglass}
            iconColor="rose"
            title="法人在等什麼"
            tooltip={<InfoTooltip>最近幾篇報告寫的「驗證條件」與「瓶頸」。條件還沒發生之前，題材只是說法；發生了才算數，瓶頸出現則代表原本的看法要重新檢查。</InfoTooltip>}
          />
          <ul className="mt-3 grid gap-x-8 md:grid-cols-2">
            {focus.conditions.map((c) => (
              <li key={c.postId} className="border-t border-zinc-100 py-3 text-xs leading-relaxed dark:border-white/10">
                <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-zinc-900 hover:underline dark:text-zinc-100">
                  {c.theme}
                </a>
                <span className={`ml-2 text-[11px] text-zinc-400 ${num}`}>{c.date.slice(5)}</span>
                {c.trigger && (
                  <p className="mt-1 text-zinc-600 dark:text-zinc-300">
                    <span className="mr-1 font-semibold text-red-700 dark:text-red-400">看到這個才成立</span>
                    {c.trigger}
                  </p>
                )}
                {c.bottleneck && (
                  <p className="mt-1 text-zinc-600 dark:text-zinc-300">
                    <span className="mr-1 font-semibold text-emerald-700 dark:text-emerald-400">可能卡在</span>
                    {c.bottleneck}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {focus.tags.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-3 dark:border-white/10">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                <Tag className="h-3 w-3" strokeWidth={2.25} />
                反覆出現
              </span>
              {focus.tags.map((t) => (
                <span key={t.tag} className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600 dark:bg-white/10 dark:text-zinc-300">
                  {t.tag} <span className={`text-zinc-400 ${num}`}>{t.count}</span>
                </span>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
