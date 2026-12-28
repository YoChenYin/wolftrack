import { GROUP_MAX_PCT, SINGLE_POSITION_MAX_PCT } from "@/lib/brief/portfolio";
import type { UserFacts } from "@/lib/brief/collectFacts";
import { CapitalForm } from "./CapitalForm";

/**
 * 2026-12-29：持倉的部位概況（現金、投入比例、族群比重）。跟AI簡報用同一份計算
 * （computePortfolioExposure），簡報說「XX族群超過40%」時這裡看得到同一個數字。
 */
export function PortfolioSummary({ facts }: { facts: UserFacts }) {
  const p = facts.portfolio;
  const overweight = facts.positions.filter((x) => x.weightPct !== null && x.weightPct > SINGLE_POSITION_MAX_PCT);
  return (
    <div className="flex flex-col gap-4 rounded-xl bg-zinc-50/80 p-4 ring-1 ring-zinc-900/[0.04] dark:bg-white/[0.03] dark:ring-white/[0.06]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <CapitalForm totalCapital={p.totalCapital} />
        {p.totalCapital !== null ? (
          <div className="flex gap-6 text-right">
            <Stat label="持股市值" value={p.investedValue.toLocaleString()} />
            <Stat label="持股比例" value={`${p.investedPct}%`} />
            <Stat label="現金比例" value={`${p.cashPct}%`} warn={p.cashPct !== null && p.cashPct < 0} />
          </div>
        ) : (
          <p className="max-w-xs text-xs text-zinc-400 dark:text-zinc-500">填了總資金，才會計算持股比重、現金比例與族群集中度，AI 簡報也會一起檢查。</p>
        )}
      </div>
      {p.groups.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
            族群比重（超過 {GROUP_MAX_PCT}% 標紅；單一持股上限 {SINGLE_POSITION_MAX_PCT}%）
          </span>
          {p.groups.map((g) => {
            const over = g.weightPct > GROUP_MAX_PCT;
            return (
              <div key={g.group} className="flex items-center gap-3 text-xs">
                <span className="w-32 shrink-0 truncate text-zinc-600 dark:text-zinc-300">{g.group}</span>
                <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-zinc-200/70 dark:bg-white/10">
                  <div
                    className={`h-full rounded-full ${over ? "bg-rose-500" : "bg-amber-500"}`}
                    style={{ width: `${Math.min(100, Math.max(0, g.weightPct))}%` }}
                  />
                  <div className="absolute inset-y-0 border-l border-dashed border-zinc-500/50" style={{ left: `${GROUP_MAX_PCT}%` }} />
                </div>
                <span className={`w-12 text-right font-[family:var(--font-tw-mono)] tabular-nums ${over ? "font-semibold text-rose-600 dark:text-rose-400" : "text-zinc-500 dark:text-zinc-400"}`}>
                  {g.weightPct}%
                </span>
              </div>
            );
          })}
          {overweight.length > 0 && (
            <p className="mt-1 text-xs text-violet-700 dark:text-violet-300">
              單一持股超過 {SINGLE_POSITION_MAX_PCT}%：{overweight.map((x) => `${x.name} ${x.weightPct}%`).join("、")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <div className="text-[11px] text-zinc-400 dark:text-zinc-500">{label}</div>
      <div className={`font-[family:var(--font-tw-mono)] text-sm font-semibold tabular-nums ${warn ? "text-rose-600 dark:text-rose-400" : "text-zinc-900 dark:text-zinc-100"}`}>{value}</div>
    </div>
  );
}
