"use client";

import { useState } from "react";
import { Gauge } from "lucide-react";
import { Card, SubCard } from "../ui/Card";
import { SectionHeader } from "../ui/SectionHeader";
import { InfoTooltip } from "../InfoTooltip";
import { twReturnColor } from "@/lib/tw/color";
import type { KrLeverageView, KrMarketLeverage, LeverageLevel } from "@/lib/macro/krLeverage";

const CHART_WIDTH = 720;
const CHART_HEIGHT = 200;
const PADDING = { top: 12, right: 56, bottom: 22, left: 56 };
const MARGIN_COLOR = "light-dark(#be123c, #fb7185)";
const INDEX_COLOR = "light-dark(#52525b, #a1a1aa)";

const LEVEL_META: Record<LeverageLevel, { label: string; className: string; note: string }> = {
  overheated: {
    label: "過熱",
    className: "bg-red-600 text-white dark:bg-red-500",
    note: "融資佔市值比例在近5年前10%，散戶槓桿處在歷史高檔，下跌時容易出現斷頭賣壓",
  },
  high: { label: "偏高", className: "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300", note: "融資佔市值比例高於近5年七成的時間" },
  normal: { label: "正常", className: "bg-zinc-100 text-zinc-700 dark:bg-white/10 dark:text-zinc-300", note: "融資佔市值比例在近5年的中間區間" },
  low: { label: "偏低", className: "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-400", note: "融資佔市值比例在近5年低檔，槓桿已明顯退場" },
};

function formatPct(v: number | null, digits = 1): string {
  if (v === null) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

function PercentileBar({ value }: { value: number }) {
  return (
    <div className="relative mt-1 h-1.5 rounded-full bg-gradient-to-r from-emerald-200 via-zinc-200 to-red-300 dark:from-emerald-500/30 dark:via-zinc-700 dark:to-red-500/40">
      <span
        className="absolute top-1/2 h-3 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-900 ring-2 ring-white dark:bg-zinc-100 dark:ring-zinc-900"
        style={{ left: `${Math.min(Math.max(value, 0), 100)}%` }}
      />
    </div>
  );
}

function MarketTile({ m }: { m: KrMarketLeverage }) {
  return (
    <SubCard>
      <div className="flex items-baseline justify-between">
        <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">{m.market}</p>
        {m.indexClose !== null && (
          <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
            指數 {m.indexClose.toLocaleString()} <span className={twReturnColor(m.indexChange20dPct)}>{formatPct(m.indexChange20dPct)}</span>
            <span className="ml-0.5">/20日</span>
          </p>
        )}
      </div>
      <p className="mt-1 font-[family:var(--font-tw-mono)] text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
        {m.marginTrillionWon.toFixed(2)}
        <span className="ml-1 text-xs font-normal text-zinc-400">兆韓元</span>
      </p>
      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
        融資增減 5日 <span className={twReturnColor(m.change5dPct)}>{formatPct(m.change5dPct)}</span>・20日{" "}
        <span className={twReturnColor(m.change20dPct)}>{formatPct(m.change20dPct)}</span>
      </p>
      {m.ratioPct !== null && m.ratioPercentile !== null && (
        <div className="mt-2">
          <p className="flex justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
            <span>融資/市值 {m.ratioPct.toFixed(2)}%</span>
            <span>近5年第 {Math.round(m.ratioPercentile)} 百分位</span>
          </p>
          <PercentileBar value={m.ratioPercentile} />
        </div>
      )}
    </SubCard>
  );
}

function LeverageChart({ chart }: { chart: KrLeverageView["chart"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const { dates, marginTotal, kospiClose } = chart;
  if (dates.length < 2) return null;
  const innerW = CHART_WIDTH - PADDING.left - PADDING.right;
  const innerH = CHART_HEIGHT - PADDING.top - PADDING.bottom;
  const xFor = (i: number) => PADDING.left + (i / (dates.length - 1)) * innerW;

  const scale = (series: (number | null)[]) => {
    const vals = series.filter((v): v is number => v !== null);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const pad = (max - min) * 0.06 || 1;
    return { min: min - pad, max: max + pad };
  };
  const ms = scale(marginTotal);
  const ks = scale(kospiClose);
  const yM = (v: number) => PADDING.top + innerH - ((v - ms.min) / (ms.max - ms.min)) * innerH;
  const yK = (v: number) => PADDING.top + innerH - ((v - ks.min) / (ks.max - ks.min)) * innerH;
  const path = (series: (number | null)[], y: (v: number) => number) => {
    let d = "";
    let started = false;
    series.forEach((v, i) => {
      if (v === null) {
        started = false;
        return;
      }
      d += `${started ? "L" : "M"}${xFor(i).toFixed(1)},${y(v).toFixed(1)} `;
      started = true;
    });
    return d;
  };
  const marginArea = (() => {
    const first = marginTotal.findIndex((v) => v !== null);
    if (first === -1) return "";
    return `${path(marginTotal, yM)} L${xFor(dates.length - 1)},${PADDING.top + innerH} L${xFor(first)},${PADDING.top + innerH} Z`;
  })();

  return (
    <div>
      <div className="flex flex-wrap gap-x-3 text-[11px] text-zinc-400 dark:text-zinc-500">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-3 rounded-sm" style={{ background: MARGIN_COLOR, opacity: 0.35 }} />
          KOSPI+KOSDAQ融資餘額（左軸，兆韓元）
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: INDEX_COLOR }} />
          KOSPI指數（右軸）
        </span>
      </div>
      <div className="mt-1 overflow-x-auto">
        <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} className="w-full min-w-[480px]" onMouseLeave={() => setHover(null)}>
          {[0, 0.5, 1].map((t) => {
            const y = PADDING.top + innerH * (1 - t);
            return (
              <g key={t}>
                <line x1={PADDING.left} x2={CHART_WIDTH - PADDING.right} y1={y} y2={y} stroke="light-dark(#f4f4f5, #27272a)" />
                <text x={PADDING.left - 6} y={y + 3} textAnchor="end" fontSize="9" fill={MARGIN_COLOR}>
                  {(ms.min + (ms.max - ms.min) * t).toFixed(1)}
                </text>
                <text x={CHART_WIDTH - PADDING.right + 6} y={y + 3} fontSize="9" fill="light-dark(#71717a, #a1a1aa)">
                  {Math.round(ks.min + (ks.max - ks.min) * t).toLocaleString()}
                </text>
              </g>
            );
          })}
          <path d={marginArea} fill={MARGIN_COLOR} opacity={0.14} />
          <path d={path(marginTotal, yM)} fill="none" stroke={MARGIN_COLOR} strokeWidth={1.5} />
          <path d={path(kospiClose, yK)} fill="none" stroke={INDEX_COLOR} strokeWidth={1.25} />
          {hover !== null && <line x1={xFor(hover)} x2={xFor(hover)} y1={PADDING.top} y2={PADDING.top + innerH} stroke="light-dark(#d4d4d8, #3f3f46)" />}
          {dates.map((_, i) => (
            <rect key={i} x={xFor(i) - innerW / dates.length / 2} y={PADDING.top} width={innerW / dates.length} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} />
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
              {dates[i].slice(2)}
            </text>
          ))}
        </svg>
      </div>
      <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
        {hover !== null ? (
          <>
            {dates[hover]} 融資 <span className="font-medium text-zinc-700 dark:text-zinc-200">{marginTotal[hover]?.toFixed(2) ?? "—"} 兆</span>・KOSPI{" "}
            <span className="font-medium text-zinc-700 dark:text-zinc-200">{kospiClose[hover]?.toLocaleString() ?? "—"}</span>
            {chart.combinedRatioPct[hover] !== null && <>・融資/市值 {chart.combinedRatioPct[hover]!.toFixed(2)}%</>}
          </>
        ) : (
          <>
            {dates[0]} ~ {dates.at(-1)}
          </>
        )}
      </p>
    </div>
  );
}

/**
 * 2026-10-27：總經頁「韓股槓桿水位」。韓國散戶融資比重高，融資餘額常被當成韓股（以及同樣由
 * 記憶體/半導體主導的台股）情緒過熱的領先指標。沒設定data.go.kr金鑰時只顯示設定說明。
 */
export function KrLeveragePanel({ view }: { view: KrLeverageView }) {
  const header = (
    <SectionHeader
      icon={Gauge}
      iconColor="rose"
      title="韓股槓桿水位"
      tooltip={
        <InfoTooltip>
          韓國散戶的信用融資（신용거래융자）餘額。看兩件事：融資金額近期是增加還是減少（槓桿在加還是在退），以及融資佔上市市值的比例在近5年的百分位（排除股價上漲讓融資金額自然變大的效果）。水位依KOSPI+KOSDAQ合計的比例判斷：前10%過熱、前30%偏高、後20%偏低。資料來源：韓國金融投資協會（經data.go.kr），通常是前一個交易日的數字。
        </InfoTooltip>
      }
    />
  );

  if (view.status !== "ok") {
    return (
      <Card>
        {header}
        <p className="mt-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
          {view.status === "noKey" ? (
            <>
              尚未設定資料來源：需要在 data.go.kr 申請「금융위원회_금융투자협회종합통계정보」與「금융위원회_지수시세정보」兩個免費API，並設定環境變數
              <code className="mx-1 rounded bg-zinc-100 px-1 dark:bg-white/10">DATA_GO_KR_SERVICE_KEY</code>。
            </>
          ) : (
            "已設定金鑰，但還沒有同步到資料，等下一次總經排程跑完。"
          )}
        </p>
      </Card>
    );
  }

  const level = view.level ? LEVEL_META[view.level] : null;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {header}
        <p className="text-[11px] text-zinc-400 dark:text-zinc-500">資料日 {view.latestDate}</p>
      </div>
      {level && view.combinedRatioPct !== null && view.combinedPercentile !== null && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className={`rounded-lg px-3 py-1 font-[family:var(--font-tw-display)] text-lg font-semibold ${level.className}`}>{level.label}</span>
          <div className="text-xs text-zinc-600 dark:text-zinc-300">
            <p>
              融資/市值 <span className="font-semibold">{view.combinedRatioPct.toFixed(2)}%</span>，近5年第{" "}
              <span className="font-semibold">{Math.round(view.combinedPercentile)}</span> 百分位
            </p>
            <p className="text-[11px] text-zinc-400 dark:text-zinc-500">{level.note}</p>
          </div>
        </div>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {view.markets.map((m) => (
          <MarketTile key={m.market} m={m} />
        ))}
      </div>
      <div className="mt-4">
        <LeverageChart chart={view.chart} />
      </div>
    </Card>
  );
}
