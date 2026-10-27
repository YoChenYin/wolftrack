"use client";

import { useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Landmark, LineChart } from "lucide-react";
import { Card } from "../ui/Card";
import { SectionHeader } from "../ui/SectionHeader";
import { InfoTooltip } from "../InfoTooltip";
import { twReturnColor } from "@/lib/tw/color";
import type { IndexMaStatus, MaLineStatus } from "@/lib/macro/indexMaStatus";

const CHART_WIDTH = 720;
const CHART_HEIGHT = 220;
const PADDING = { top: 12, right: 12, bottom: 22, left: 56 };
const PRICE_COLOR = "light-dark(#78350f, #f0b866)";
/** 依均線由短到長配色，最多4條 */
const MA_COLORS = ["light-dark(#1d4ed8, #60a5fa)", "light-dark(#047857, #6ee7b7)", "light-dark(#7c3aed, #c4b5fd)", "light-dark(#be185d, #f472b6)"];
/** 這幾天內的穿越算「最近」，在格子裡特別標出來 */
const RECENT_CROSS_DAYS = 5;
/** page.tsx是Server Component，不能把icon元件當props傳進來，用字串對照 */
const ICONS = { lineChart: LineChart, landmark: Landmark } as const;

const ALIGNMENT_META: Record<IndexMaStatus["alignment"], { label: string; className: string }> = {
  bullish: { label: "多頭排列", className: "bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-400" },
  bearish: { label: "空頭排列", className: "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-400" },
  mixed: { label: "均線糾結", className: "bg-zinc-100 text-zinc-600 dark:bg-white/10 dark:text-zinc-400" },
};

function formatPct(value: number, digits = 2): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

function formatPrice(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function SlopeIcon({ slope }: { slope: MaLineStatus["slope"] }) {
  const Icon = slope === "up" ? ArrowUpRight : slope === "down" ? ArrowDownRight : ArrowRight;
  const color = slope === "up" ? "text-red-500 dark:text-red-400" : slope === "down" ? "text-emerald-600 dark:text-emerald-400" : "text-zinc-400";
  return <Icon className={`h-3 w-3 ${color}`} strokeWidth={2.25} aria-label={slope === "up" ? "均線上彎" : slope === "down" ? "均線下彎" : "均線走平"} />;
}

function crossText(line: MaLineStatus): string | null {
  if (!line.lastCross) return null;
  const when = line.lastCross.tradingDaysAgo === 0 ? "今天" : `${line.lastCross.tradingDaysAgo}天前`;
  return `${when}${line.lastCross.direction === "up" ? "站上" : "跌破"}`;
}

function MaCell({ line }: { line: MaLineStatus }) {
  const recent = line.lastCross !== null && line.lastCross.tradingDaysAgo <= RECENT_CROSS_DAYS;
  const cross = crossText(line);
  return (
    <td
      className="px-2 py-2 text-right align-top"
      title={`${line.label} ${formatPrice(line.value)}，均線近5日${formatPct(line.slopePct)}${cross ? `；${line.lastCross!.date} ${cross}` : ""}`}
    >
      <div className="flex items-center justify-end gap-1">
        <SlopeIcon slope={line.slope} />
        <span className={`font-[family:var(--font-tw-mono)] text-sm font-semibold tabular-nums ${twReturnColor(line.distancePct)}`}>
          {formatPct(line.distancePct, 1)}
        </span>
      </div>
      <div className="mt-0.5 text-[10px] text-zinc-400 dark:text-zinc-500">
        {recent ? (
          <span
            className={`rounded px-1 py-px font-medium ${
              line.lastCross!.direction === "up"
                ? "bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-400"
                : "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-400"
            }`}
          >
            {cross}
          </span>
        ) : line.above ? (
          "站上"
        ) : (
          "跌破"
        )}
      </div>
    </td>
  );
}

function IndexChart({ index }: { index: IndexMaStatus }) {
  const [hover, setHover] = useState<number | null>(null);
  const { dates, closes, ma } = index.chart;
  const values = [...closes, ...ma.flat().filter((v): v is number => v !== null)];
  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const pad = (maxV - minV) * 0.06 || 1;
  const yMin = minV - pad;
  const yMax = maxV + pad;
  const innerW = CHART_WIDTH - PADDING.left - PADDING.right;
  const innerH = CHART_HEIGHT - PADDING.top - PADDING.bottom;
  const xFor = (i: number) => PADDING.left + (dates.length <= 1 ? 0 : (i / (dates.length - 1)) * innerW);
  const yFor = (v: number) => PADDING.top + innerH - ((v - yMin) / (yMax - yMin)) * innerH;

  const linePath = (series: (number | null)[]) => {
    let d = "";
    let started = false;
    series.forEach((v, i) => {
      if (v === null) {
        started = false;
        return;
      }
      d += `${started ? "L" : "M"}${xFor(i).toFixed(1)},${yFor(v).toFixed(1)} `;
      started = true;
    });
    return d;
  };
  const ticks = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400 dark:text-zinc-500">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: PRICE_COLOR }} />
          收盤
        </span>
        {index.lines.map((l, i) => (
          <span key={l.period} className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: MA_COLORS[i] }} />
            {l.label}
          </span>
        ))}
      </div>
      <div className="mt-1 overflow-x-auto">
        <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} className="w-full min-w-[480px]" onMouseLeave={() => setHover(null)}>
          {ticks.map((v, i) => (
            <g key={i}>
              <line x1={PADDING.left} x2={CHART_WIDTH - PADDING.right} y1={yFor(v)} y2={yFor(v)} stroke="light-dark(#f4f4f5, #27272a)" />
              <text x={PADDING.left - 6} y={yFor(v) + 3} textAnchor="end" fontSize="9" fill="light-dark(#a1a1aa, #71717a)">
                {/* 指數動輒上萬點，座標軸不需要小數 */}
                {v >= 1000 ? Math.round(v).toLocaleString() : v.toFixed(1)}
              </text>
            </g>
          ))}
          {ma.map((series, i) => (
            <path key={i} d={linePath(series)} fill="none" stroke={MA_COLORS[i]} strokeWidth={1.25} opacity={0.9} />
          ))}
          <path d={linePath(closes)} fill="none" stroke={PRICE_COLOR} strokeWidth={1.75} />
          {hover !== null && (
            <>
              <line x1={xFor(hover)} x2={xFor(hover)} y1={PADDING.top} y2={PADDING.top + innerH} stroke="light-dark(#d4d4d8, #3f3f46)" />
              <circle cx={xFor(hover)} cy={yFor(closes[hover])} r={2.5} fill={PRICE_COLOR} />
            </>
          )}
          {dates.map((_, i) => (
            <rect
              key={i}
              x={xFor(i) - innerW / dates.length / 2}
              y={PADDING.top}
              width={innerW / dates.length}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}
          {[0, Math.floor(dates.length / 2), dates.length - 1].map((i, k) => (
            <text
              key={i}
              x={xFor(i)}
              y={CHART_HEIGHT - 6}
              textAnchor={k === 0 ? "start" : k === 2 ? "end" : "middle"}
              fontSize="9"
              fill="light-dark(#a1a1aa, #71717a)"
            >
              {dates[i]?.slice(2)}
            </text>
          ))}
        </svg>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
        {hover !== null ? (
          <>
            <span>
              {dates[hover]} 收盤 <span className="font-medium text-zinc-700 dark:text-zinc-200">{formatPrice(closes[hover])}</span>
            </span>
            {index.lines.map((l, i) =>
              ma[i][hover] !== null ? (
                <span key={l.period}>
                  {l.label} <span className="font-medium text-zinc-700 dark:text-zinc-200">{formatPrice(ma[i][hover]!)}</span>
                </span>
              ) : null
            )}
          </>
        ) : (
          <span>
            {dates[0]} ~ {dates.at(-1)}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * 2026-10-27：總經頁「大盤均線位置」。上方矩陣一眼看完每個指數在每條均線的位置（距離%、
 * 均線斜率箭頭、近5日內的站上/跌破特別標示），點一列切換下方的一年走勢圖。
 * 台股上市/上櫃用週/月/季/半年線，美股三大指數用50/100/200日線，共用這個元件。
 */
export function IndexMaPanel({
  title,
  icon: iconKey,
  iconColor,
  description,
  indices,
}: {
  title: string;
  icon: keyof typeof ICONS;
  iconColor: "amber" | "blue" | "rose" | "emerald" | "violet" | "zinc";
  description: string;
  indices: IndexMaStatus[];
}) {
  const [selected, setSelected] = useState(0);
  const icon = ICONS[iconKey];
  if (indices.length === 0) {
    return (
      <Card>
        <SectionHeader icon={icon} iconColor={iconColor} title={title} />
        <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">目前沒有指數資料。</p>
      </Card>
    );
  }
  const maHeaders = indices[0].lines;
  const active = indices[Math.min(selected, indices.length - 1)];

  return (
    <Card>
      <SectionHeader
        icon={icon}
        iconColor={iconColor}
        title={title}
        tooltip={
          <InfoTooltip>
            {description}
            格子裡是收盤價距離均線的百分比（正＝站上、負＝跌破），箭頭是均線本身近5個交易日的方向，近{RECENT_CROSS_DAYS}個交易日內剛站上/跌破的會特別標出。全部均線由短到長依序排列、收盤在最上面＝多頭排列，反過來＝空頭排列。
          </InfoTooltip>
        }
      />
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[520px] text-xs">
          <thead>
            <tr className="text-zinc-400 dark:text-zinc-500">
              <th className="py-1 pr-2 text-left font-normal">指數</th>
              <th className="px-2 text-right font-normal">收盤</th>
              {maHeaders.map((l) => (
                <th key={l.period} className="px-2 text-right font-normal">
                  {l.label}
                  <span className="ml-0.5 text-[10px] text-zinc-300 dark:text-zinc-600">{l.period}日</span>
                </th>
              ))}
              <th className="pl-2 text-right font-normal">排列</th>
            </tr>
          </thead>
          <tbody>
            {indices.map((idx, i) => {
              const isActive = idx === active;
              const alignment = ALIGNMENT_META[idx.alignment];
              return (
                <tr
                  key={idx.ticker}
                  onClick={() => setSelected(i)}
                  className={`cursor-pointer border-t border-zinc-100 transition-colors dark:border-white/5 ${
                    isActive ? "bg-amber-50/60 dark:bg-amber-400/[0.06]" : "hover:bg-zinc-50 dark:hover:bg-white/[0.03]"
                  }`}
                >
                  <td className="py-2 pr-2">
                    <p className="font-medium text-zinc-800 dark:text-zinc-100">{idx.label}</p>
                    <p className="text-[10px] text-zinc-400 dark:text-zinc-500">{idx.latestDate}</p>
                  </td>
                  <td className="px-2 py-2 text-right align-top">
                    <p className="font-[family:var(--font-tw-mono)] text-sm font-semibold tabular-nums text-zinc-800 dark:text-zinc-100">
                      {formatPrice(idx.close)}
                    </p>
                    {idx.changePct !== null && <p className={`text-[10px] tabular-nums ${twReturnColor(idx.changePct)}`}>{formatPct(idx.changePct)}</p>}
                  </td>
                  {idx.lines.map((l) => (
                    <MaCell key={l.period} line={l} />
                  ))}
                  <td className="py-2 pl-2 text-right align-top">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-medium ${alignment.className}`}>{alignment.label}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-4">
        <p className="mb-1 text-xs font-medium text-zinc-600 dark:text-zinc-300">{active.label}・近一年</p>
        <IndexChart key={active.ticker} index={active} />
      </div>
    </Card>
  );
}
