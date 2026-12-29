import { FileText, Presentation } from "lucide-react";
import { REPORT_WINDOW_DAYS, type StockAttention } from "@/lib/attention/types";

/** 選股表股票名稱旁的「法人關注」標記：近30天被法人報告點名幾篇、最近一場法說會的語氣。
 * 顏色沿用紅＝偏多、綠＝偏空；法說會中性不顯示，避免整張表都是標記 */
export function AttentionTags({ attention }: { attention: StockAttention | null }) {
  if (!attention) return null;
  const { reports, earnings } = attention;
  const tone = (up: boolean, down: boolean) =>
    up
      ? "bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-400"
      : down
        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-400"
        : "bg-zinc-100 text-zinc-600 dark:bg-white/10 dark:text-zinc-300";
  const base = "inline-flex items-center gap-0.5 whitespace-nowrap rounded px-1 py-px text-[10px] font-medium";
  const showEarnings = earnings !== null && earnings.signal !== "neutral";
  if (!reports && !showEarnings) return null;

  return (
    <span className="mt-0.5 flex flex-wrap gap-1">
      {reports && (
        <span
          className={`${base} ${tone(reports.bullish > reports.bearish, reports.bearish > reports.bullish)}`}
          title={`近${REPORT_WINDOW_DAYS}天有${reports.count}篇法人報告提到（偏多${reports.bullish}、偏空${reports.bearish}）。最新：${reports.latestDate}《${reports.latestTitle}》`}
        >
          <FileText className="h-2.5 w-2.5" strokeWidth={2.5} />
          報告{reports.count}篇
        </span>
      )}
      {showEarnings && (
        <span
          className={`${base} ${tone(earnings.signal === "positive", earnings.signal === "negative")}`}
          title={`${earnings.date} 法說會簡報，AI判讀為${earnings.signal === "positive" ? "正面" : "負面"}${earnings.turnedPositive ? "，上一季不是正面" : ""}。公司自己的說法通常偏樂觀`}
        >
          <Presentation className="h-2.5 w-2.5" strokeWidth={2.5} />
          {earnings.turnedPositive ? "法說轉正面" : earnings.signal === "positive" ? "法說正面" : "法說負面"}
        </span>
      )}
    </span>
  );
}
