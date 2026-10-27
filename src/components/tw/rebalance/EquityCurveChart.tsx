"use client";

import { useMemo, useState } from "react";
import type { FeaturedStrategy } from "@/lib/rebalance/types";

const WIDTH = 760;
const HEIGHT = 300;
const PADDING = { top: 14, right: 16, bottom: 24, left: 52 };
const COLORS = [
  "light-dark(#52525b, #a1a1aa)",
  "light-dark(#dc2626, #f87171)",
  "light-dark(#2563eb, #60a5fa)",
  "light-dark(#059669, #34d399)",
  "light-dark(#7c3aed, #c4b5fd)",
  "light-dark(#b45309, #fbbf24)",
];

function formatMultiple(v: number): string {
  return v >= 10 ? `${Math.round(v)}倍` : `${v.toFixed(1)}倍`;
}

/**
 * 精選策略的資產成長曲線（起始=1），對數座標——20多年、最高上百倍的成長，線性座標會把2015年以前
 * 壓成一條平線，看不出2008年那種腰斬。陰影標出正2上市前的模擬期間。
 */
export function EquityCurveChart({ strategies, levListedFrom }: { strategies: FeaturedStrategy[]; levListedFrom: string }) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<number | null>(null);

  const dates = strategies[0].curve.map((p) => p.date);
  const visible = strategies.filter((s) => !hidden.has(s.id));
  const { yMin, yMax } = useMemo(() => {
    const values = (visible.length > 0 ? visible : strategies).flatMap((s) => s.curve.map((p) => p.value));
    return { yMin: Math.log10(Math.min(...values) * 0.9), yMax: Math.log10(Math.max(...values) * 1.1) };
  }, [visible, strategies]);

  const innerW = WIDTH - PADDING.left - PADDING.right;
  const innerH = HEIGHT - PADDING.top - PADDING.bottom;
  const xFor = (i: number) => PADDING.left + (i / (dates.length - 1)) * innerW;
  const yFor = (v: number) => PADDING.top + innerH - ((Math.log10(v) - yMin) / (yMax - yMin)) * innerH;

  const ticks: number[] = [];
  for (let p = Math.floor(yMin); p <= Math.ceil(yMax); p++) {
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** p;
      if (Math.log10(v) >= yMin && Math.log10(v) <= yMax) ticks.push(v);
    }
  }
  const listedIdx = dates.findIndex((d) => d >= levListedFrom);
  const yearTicks = dates
    .map((d, i) => ({ d, i }))
    .filter(({ d }, k, arr) => k > 0 && d.slice(0, 4) !== arr[k - 1].d.slice(0, 4) && Number(d.slice(0, 4)) % 4 === 0);

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {strategies.map((s, i) => {
          const off = hidden.has(s.id);
          return (
            <button
              key={s.id}
              type="button"
              onClick={() =>
                setHidden((prev) => {
                  const next = new Set(prev);
                  if (next.has(s.id)) next.delete(s.id);
                  else next.add(s.id);
                  return next;
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 transition-opacity ${
                off ? "opacity-40 ring-zinc-200 dark:ring-white/10" : "ring-zinc-300 dark:ring-white/20"
              } text-zinc-700 dark:text-zinc-200`}
            >
              <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
              {s.label}
            </button>
          );
        })}
      </div>
      <div className="mt-2 overflow-x-auto">
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="w-full min-w-[520px]" onMouseLeave={() => setHover(null)}>
          {listedIdx > 0 && (
            <>
              <rect x={PADDING.left} y={PADDING.top} width={xFor(listedIdx) - PADDING.left} height={innerH} fill="light-dark(#f4f4f5, #18181b)" />
              <text x={PADDING.left + 6} y={PADDING.top + 12} fontSize="9" fill="light-dark(#a1a1aa, #71717a)">
                正2上市前：模擬
              </text>
            </>
          )}
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PADDING.left} x2={WIDTH - PADDING.right} y1={yFor(v)} y2={yFor(v)} stroke="light-dark(#e4e4e7, #27272a)" strokeWidth={0.75} />
              <text x={PADDING.left - 6} y={yFor(v) + 3} textAnchor="end" fontSize="9" fill="light-dark(#a1a1aa, #71717a)">
                {formatMultiple(v)}
              </text>
            </g>
          ))}
          {strategies.map((s, i) =>
            hidden.has(s.id) ? null : (
              <path
                key={s.id}
                d={s.curve.map((p, k) => `${k === 0 ? "M" : "L"}${xFor(k).toFixed(1)},${yFor(p.value).toFixed(1)}`).join(" ")}
                fill="none"
                stroke={COLORS[i % COLORS.length]}
                strokeWidth={1.5}
              />
            )
          )}
          {hover !== null && <line x1={xFor(hover)} x2={xFor(hover)} y1={PADDING.top} y2={PADDING.top + innerH} stroke="light-dark(#a1a1aa, #52525b)" strokeDasharray="3 3" />}
          {dates.map((_, i) => (
            <rect key={i} x={xFor(i) - innerW / dates.length / 2} y={PADDING.top} width={innerW / dates.length} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} />
          ))}
          {yearTicks.map(({ d, i }) => (
            <text key={d} x={xFor(i)} y={HEIGHT - 6} textAnchor="middle" fontSize="9" fill="light-dark(#a1a1aa, #71717a)">
              {d.slice(0, 4)}
            </text>
          ))}
        </svg>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
        {hover !== null ? (
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-200">{dates[hover]}</span>
            {strategies.map((s, i) =>
              hidden.has(s.id) ? null : (
                <span key={s.id} className="inline-flex items-center gap-1">
                  <span className="inline-block h-0.5 w-2.5 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                  {formatMultiple(s.curve[hover].value)}
                </span>
              )
            )}
          </>
        ) : (
          <span>起始資產=1，滑鼠移到圖上看各策略當時的累積倍數</span>
        )}
      </div>
    </div>
  );
}
