import Link from "next/link";
import { TrendingUp, TrendingDown, ArrowUpRight, ArrowDownRight, MoveRight } from "lucide-react";
import type { MarketRegime } from "@/lib/trend/tw/marketRegime";

/**
 * 2026-12-29：選股表上方的大盤環境列。定義跟回測穩健度檢查（scripts/backtest-robustness.ts）
 * 一致：加權指數收盤 vs 200日均線。目的不是預測大盤，而是讓使用者知道下面每個訊號的回測數字
 * 要看「多頭時」還是「空頭時」那一欄。
 */
export function MarketRegimeBanner({ regime }: { regime: MarketRegime | null }) {
  if (!regime) return null;
  const { bull } = regime;
  const Icon = bull ? TrendingUp : TrendingDown;
  const SlopeIcon = regime.ma200SlopePct > 0.2 ? ArrowUpRight : regime.ma200SlopePct < -0.2 ? ArrowDownRight : MoveRight;
  const slopeLabel = regime.ma200SlopePct > 0.2 ? "上彎" : regime.ma200SlopePct < -0.2 ? "下彎" : "走平";
  // 台股慣例紅漲綠跌：多頭用紅系、空頭用綠系
  const tone = bull
    ? "bg-red-50/80 text-red-800 ring-red-900/10 dark:bg-red-400/[0.07] dark:text-red-200 dark:ring-red-300/15"
    : "bg-emerald-50/80 text-emerald-800 ring-emerald-900/10 dark:bg-emerald-400/[0.07] dark:text-emerald-200 dark:ring-emerald-300/15";

  return (
    <div className={`flex flex-col gap-1.5 rounded-xl px-4 py-3 ring-1 sm:flex-row sm:items-center sm:justify-between ${tone}`}>
      <div className="flex items-center gap-2.5">
        <Icon className="h-5 w-5 shrink-0" strokeWidth={2.25} />
        <div>
          <div className="text-sm font-semibold">
            大盤環境：{bull ? "多頭" : "空頭"}
            <span className="ml-2 font-[family:var(--font-tw-mono)] text-xs font-medium tabular-nums opacity-80">
              加權 {regime.close.toLocaleString(undefined, { maximumFractionDigits: 0 })} · 距200日線{" "}
              {regime.distancePct > 0 ? "+" : ""}
              {regime.distancePct.toFixed(1)}%
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-xs opacity-75">
            <SlopeIcon className="h-3.5 w-3.5" strokeWidth={2.25} />
            200日線{slopeLabel}（近20日 {regime.ma200SlopePct > 0 ? "+" : ""}
            {regime.ma200SlopePct.toFixed(1)}%）· 資料日 {regime.asOfDate}
          </div>
        </div>
      </div>
      <p className="max-w-md text-xs leading-relaxed opacity-75 sm:text-right">
        下方每個訊號都附「{bull ? "多頭" : "空頭"}時」的歷史表現——訊號報酬很依賴大盤環境，全期平均會被多頭樣本拉高。
        <Link href="/macro" className="ml-1 underline decoration-dotted underline-offset-2 hover:opacity-100">
          看總經頁
        </Link>
      </p>
    </div>
  );
}
