"use client";

import { useState } from "react";
import { SubCard } from "@/components/ui/Card";
import type { RebalanceRule } from "@/lib/rebalance/simulate";
import type { StrategyResult } from "@/lib/rebalance/types";

const RULE_COLUMNS: { key: string; label: string; match: (r: RebalanceRule) => boolean }[] = [
  { key: "none", label: "不再平衡", match: (r) => r.kind === "none" },
  { key: "m1", label: "每月", match: (r) => r.kind === "calendar" && r.months === 1 },
  { key: "m3", label: "每季", match: (r) => r.kind === "calendar" && r.months === 3 },
  { key: "m6", label: "每半年", match: (r) => r.kind === "calendar" && r.months === 6 },
  { key: "m12", label: "每年", match: (r) => r.kind === "calendar" && r.months === 12 },
  { key: "b5", label: "偏離±5%", match: (r) => r.kind === "band" && r.bandPct === 5 },
  { key: "b10", label: "偏離±10%", match: (r) => r.kind === "band" && r.bandPct === 10 },
  { key: "b20", label: "偏離±20%", match: (r) => r.kind === "band" && r.bandPct === 20 },
];

type MetricKey = "cagr" | "mdd" | "sharpe" | "synthetic" | "real";
/** 每個指標都是「數字越大越好」（最大回撤是負數，越接近0越好） */
const METRICS: { key: MetricKey; label: string; get: (s: StrategyResult) => number; format: (v: number) => string }[] = [
  { key: "cagr", label: "年化報酬", get: (s) => s.full.cagrPct, format: (v) => `${v.toFixed(1)}%` },
  { key: "mdd", label: "最大回撤", get: (s) => s.full.maxDrawdownPct, format: (v) => `${v.toFixed(0)}%` },
  { key: "sharpe", label: "Sharpe", get: (s) => s.full.sharpe, format: (v) => v.toFixed(2) },
  { key: "synthetic", label: "模擬期年化", get: (s) => s.synthetic.cagrPct, format: (v) => `${v.toFixed(1)}%` },
  { key: "real", label: "真實期年化", get: (s) => s.real.cagrPct, format: (v) => `${v.toFixed(1)}%` },
];

function cellStyle(t: number): React.CSSProperties {
  // t: 0=該指標最差、1=最好；好=紅（台股漲色）、差=綠
  const good = t >= 0.5;
  const intensity = Math.abs(t - 0.5) * 2;
  return {
    background: good
      ? `light-dark(rgba(220,38,38,${0.06 + intensity * 0.3}), rgba(248,113,113,${0.08 + intensity * 0.3}))`
      : `light-dark(rgba(5,150,105,${0.06 + intensity * 0.3}), rgba(52,211,153,${0.08 + intensity * 0.28}))`,
  };
}

type SortKey = "cagr" | "mdd" | "sharpe" | "calmar" | "synthetic" | "real" | "worstYear";
const SORT_COLUMNS: { key: SortKey; label: string; get: (s: StrategyResult) => number }[] = [
  { key: "cagr", label: "年化報酬", get: (s) => s.full.cagrPct },
  { key: "mdd", label: "最大回撤", get: (s) => s.full.maxDrawdownPct },
  { key: "sharpe", label: "Sharpe", get: (s) => s.full.sharpe },
  { key: "calmar", label: "Calmar", get: (s) => s.full.calmar },
  { key: "worstYear", label: "最差年", get: (s) => s.full.worstYearPct },
  { key: "synthetic", label: "模擬期", get: (s) => s.synthetic.cagrPct },
  { key: "real", label: "真實期", get: (s) => s.real.cagrPct },
];

/**
 * 固定權重策略：正2權重(列) × 再平衡方式(欄)的熱力圖，可切換指標；動態策略（趨勢切換/跌深加碼）
 * 另外用可排序表格，跟固定權重的幾個代表策略並列比較。
 */
export function StrategyExplorer({ strategies }: { strategies: StrategyResult[] }) {
  const [metricKey, setMetricKey] = useState<MetricKey>("cagr");
  const [sortKey, setSortKey] = useState<SortKey>("cagr");
  const metric = METRICS.find((m) => m.key === metricKey)!;

  const statics = strategies.filter((s) => s.family === "static");
  const weights = [...new Set(statics.map((s) => s.levWeight!))].sort((a, b) => a - b);
  const values = statics.map(metric.get);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const norm = (v: number) => (max === min ? 0.5 : (v - min) / (max - min));

  const dynamic = strategies.filter((s) => s.family !== "static" || ["static-0-hold", "static-100-hold", "static-50-m12"].includes(s.id));
  const sortCol = SORT_COLUMNS.find((c) => c.key === sortKey)!;
  const sorted = [...dynamic].sort((a, b) => sortCol.get(b) - sortCol.get(a));

  return (
    <div className="space-y-5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">固定權重：正2佔比 × 再平衡方式</p>
          <div className="flex flex-wrap gap-1">
            {METRICS.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setMetricKey(m.key)}
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  metricKey === m.key
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "bg-zinc-100 text-zinc-500 hover:bg-zinc-200 dark:bg-white/10 dark:text-zinc-400 dark:hover:bg-white/15"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-0.5 text-xs">
            <thead>
              <tr className="text-zinc-400 dark:text-zinc-500">
                <th className="px-2 py-1 text-left font-normal">正2 / 0050</th>
                {RULE_COLUMNS.map((c) => (
                  <th key={c.key} className="px-1 py-1 text-center font-normal">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weights.map((w) => (
                <tr key={w}>
                  <td className="whitespace-nowrap px-2 py-1 font-[family:var(--font-tw-mono)] text-zinc-600 dark:text-zinc-300">
                    {Math.round(w * 100)} / {Math.round((1 - w) * 100)}
                  </td>
                  {RULE_COLUMNS.map((c) => {
                    const s = statics.find((x) => x.levWeight === w && c.match(x.rule!));
                    if (!s) return <td key={c.key} />;
                    const v = metric.get(s);
                    return (
                      <td
                        key={c.key}
                        className="rounded px-1 py-1.5 text-center font-[family:var(--font-tw-mono)] tabular-nums text-zinc-800 dark:text-zinc-100"
                        style={cellStyle(norm(v))}
                        title={`${s.label}｜年化 ${s.full.cagrPct.toFixed(2)}%、最大回撤 ${s.full.maxDrawdownPct.toFixed(1)}%、Sharpe ${s.full.sharpe.toFixed(2)}、模擬期 ${s.synthetic.cagrPct.toFixed(1)}%、真實期 ${s.real.cagrPct.toFixed(1)}%｜正2模擬成本±1%時年化 ${s.costSensitivity.highCagrPct.toFixed(1)}%～${s.costSensitivity.lowCagrPct.toFixed(1)}%`}
                      >
                        {metric.format(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">紅＝這個指標相對好、綠＝相對差（最大回撤越接近0越好）。正2 0% 跟 100% 只有一檔標的，再平衡方式不影響結果。</p>
      </div>

      <SubCard>
        <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">動態策略 vs 代表性固定權重</p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[720px] text-xs">
            <thead>
              <tr className="text-zinc-400 dark:text-zinc-500">
                <th className="py-1 pr-2 text-left font-normal">策略</th>
                {SORT_COLUMNS.map((c) => (
                  <th key={c.key} className="px-2 text-right font-normal">
                    <button
                      type="button"
                      onClick={() => setSortKey(c.key)}
                      className={sortKey === c.key ? "font-semibold text-zinc-800 dark:text-zinc-100" : "hover:text-zinc-600 dark:hover:text-zinc-300"}
                    >
                      {c.label}
                      {sortKey === c.key ? " ↓" : ""}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map((s) => (
                <tr
                  key={s.id}
                  title={`正2模擬成本±1%時年化 ${s.costSensitivity.highCagrPct.toFixed(1)}%～${s.costSensitivity.lowCagrPct.toFixed(1)}%`}
                  className={`border-t border-zinc-100 dark:border-white/5 ${s.family === "static" ? "text-zinc-400 dark:text-zinc-500" : "text-zinc-700 dark:text-zinc-200"}`}>
                  <td className="py-1.5 pr-2">{s.label}</td>
                  <td className="px-2 text-right font-[family:var(--font-tw-mono)] tabular-nums">{s.full.cagrPct.toFixed(1)}%</td>
                  <td className="px-2 text-right font-[family:var(--font-tw-mono)] tabular-nums">{s.full.maxDrawdownPct.toFixed(0)}%</td>
                  <td className="px-2 text-right font-[family:var(--font-tw-mono)] tabular-nums">{s.full.sharpe.toFixed(2)}</td>
                  <td className="px-2 text-right font-[family:var(--font-tw-mono)] tabular-nums">{s.full.calmar.toFixed(2)}</td>
                  <td className="px-2 text-right font-[family:var(--font-tw-mono)] tabular-nums">{s.full.worstYearPct.toFixed(0)}%</td>
                  <td className="px-2 text-right font-[family:var(--font-tw-mono)] tabular-nums">{s.synthetic.cagrPct.toFixed(1)}%</td>
                  <td className="px-2 text-right font-[family:var(--font-tw-mono)] tabular-nums">{s.real.cagrPct.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">灰字是固定權重對照組。趨勢切換與跌深加碼都是月底收盤判斷、隔一個交易日收盤調整。</p>
      </SubCard>
    </div>
  );
}
