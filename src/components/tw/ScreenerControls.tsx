"use client";

import { SlidersHorizontal, RotateCcw } from "lucide-react";
import {
  ATTENTION_OPTIONS,
  COST_OPTIONS,
  REVENUE_OPTIONS,
  SORT_OPTIONS,
  TURNOVER_OPTIONS,
  VALUATION_OPTIONS,
  DEFAULT_SCREENER_FILTERS,
  isDefaultFilters,
  type ScreenerFilters,
} from "@/lib/trend/screenerFilters";

const selectClass =
  "w-full appearance-none rounded-lg border border-zinc-200 bg-white bg-[length:12px] bg-[right_0.5rem_center] bg-no-repeat py-1.5 pl-2.5 pr-7 text-xs font-medium text-zinc-700 transition-colors hover:border-zinc-300 focus:border-zinc-400 focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-white/20";

/** 原生select的下拉箭頭在暗色模式很難看，自己畫一個 */
const chevron =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='%23a1a1aa'%3E%3Cpath d='M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4z'/%3E%3C/svg%3E\")";

function Field<T extends string | number>({
  label,
  value,
  options,
  onChange,
  active,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  active: boolean;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className={`text-[11px] font-medium ${active ? "text-amber-700 dark:text-amber-400" : "text-zinc-400 dark:text-zinc-500"}`}>
        {label}
      </span>
      <select
        value={String(value)}
        onChange={(e) => {
          const raw = e.target.value;
          const match = options.find((o) => String(o.value) === raw);
          if (match) onChange(match.value);
        }}
        className={`${selectClass} ${active ? "!border-amber-500/60 dark:!border-amber-400/40" : ""}`}
        style={{ backgroundImage: chevron }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * 2026-12-29：台股選股表的篩選列。條件跨分類tab共用（切到另一個分類時條件不會重設），
 * 存在localStorage，下次打開還在。
 */
export function ScreenerControls({
  filters,
  onChange,
  shownCount,
  totalCount,
  actions,
}: {
  filters: ScreenerFilters;
  onChange: (next: ScreenerFilters) => void;
  shownCount: number;
  totalCount: number;
  /** 標題列右側的額外按鈕（匯出CSV） */
  actions?: React.ReactNode;
}) {
  const set = <K extends keyof ScreenerFilters>(key: K, value: ScreenerFilters[K]) => onChange({ ...filters, [key]: value });
  const isDefault = isDefaultFilters(filters);

  return (
    <div className="rounded-xl bg-white/70 p-3 ring-1 ring-zinc-900/[0.06] backdrop-blur-sm dark:bg-white/[0.03] dark:ring-white/[0.08]">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
          <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={2.25} />
          篩選與排序
          <span className="font-[family:var(--font-tw-mono)] font-medium tabular-nums text-zinc-400 dark:text-zinc-500">
            {shownCount}/{totalCount} 檔
          </span>
        </div>
        <div className="flex items-center gap-3">
          {!isDefault && (
            <button
              type="button"
              onClick={() => onChange(DEFAULT_SCREENER_FILTERS)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200"
            >
              <RotateCcw className="h-3 w-3" strokeWidth={2.25} />
              重設
            </button>
          )}
          {actions}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <Field
          label="流動性（20日均成交值）"
          value={filters.minTurnoverMillions}
          options={TURNOVER_OPTIONS}
          onChange={(v) => set("minTurnoverMillions", v)}
          active={filters.minTurnoverMillions !== 0}
        />
        <Field label="月營收動能" value={filters.revenue} options={REVENUE_OPTIONS} onChange={(v) => set("revenue", v)} active={filters.revenue !== "all"} />
        <Field
          label="估值（族群內PE）"
          value={filters.valuation}
          options={VALUATION_OPTIONS}
          onChange={(v) => set("valuation", v)}
          active={filters.valuation !== "all"}
        />
        <Field label="法人成本" value={filters.cost} options={COST_OPTIONS} onChange={(v) => set("cost", v)} active={filters.cost !== "all"} />
        <Field
          label="法人關注"
          value={filters.attention}
          options={ATTENTION_OPTIONS}
          onChange={(v) => set("attention", v)}
          active={filters.attention !== "all"}
        />
        <Field label="排序" value={filters.sort} options={SORT_OPTIONS} onChange={(v) => set("sort", v)} active={filters.sort !== "coreScore"} />
      </div>
      {filters.attention !== "all" && (
        <p className="mt-2 text-[11px] leading-relaxed text-zinc-400 dark:text-zinc-500">
          法人報告目前只有玉山證券一個來源，法說會語氣由 AI 判讀公司簡報。這兩項還沒有回測過，適合用來找研究題目，不代表之後會漲。
        </p>
      )}
      {filters.revenue === "accelerating" && (
        <p className="mt-2 text-[11px] leading-relaxed text-zinc-400 dark:text-zinc-500">
          營收加速是目前唯一在 train/test 兩段都驗證過有預測力的基本面條件（40日超額報酬高於全部事件），疊在籌碼訊號上屬於溫和加分，投信轉買最明顯。
        </p>
      )}
    </div>
  );
}
