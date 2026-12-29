import Link from "next/link";
import type { BadgeStats } from "@/lib/trend/tw/backtestSummary";
import { ROUND_TRIP_COST_PCT, TRACK_RECORD_EXIT_RULE as EXIT } from "@/lib/trend/tw/trackRecordMeta";

const signed = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;

/**
 * 2026-12-29：把20日回測結果翻成一句「這個分類能不能拿來做決定」，文字隨回測數字變動。
 * 起因：正式站統計顯示投信轉賣／合賣出現後股價平均仍上漲（跑輸大盤不到0.5%），原本卻標成
 * 「空方・效果溫和」，容易讓人因為法人賣就跟著賣掉；買方訊號扣掉成本後也所剩無幾，要一樣講清楚。
 */
export function SignalEvidence({ stats, sellSide }: { stats: BadgeStats; sellSide: boolean }) {
  const box = "mt-2 rounded-lg bg-amber-50/70 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:bg-amber-400/[0.08] dark:text-amber-200";

  if (sellSide) {
    const rises = stats.avgReturnPct > 0;
    return (
      <p className={box}>
        <span className="font-semibold">{rises ? "法人賣，不等於股價會跌。" : "出現後股價平均下跌。"}</span>
        過去出現這個訊號，20 個交易日後股價平均 {signed(stats.avgReturnPct)}，跟大盤相比 {signed(stats.excessReturnPct)}。
        {rises && "不適合單獨當成賣出或放空的理由，"}手上的持股請看自己的
        <Link href="/watchlist" className="font-medium underline underline-offset-2">
          出場規則
        </Link>
        ：獲利曾達 {EXIT.trailingActivatePct}% 後收盤跌破 {EXIT.trailingMa} 日線，或持有滿 {EXIT.maxHoldingDays} 個交易日。
      </p>
    );
  }

  const net = stats.excessReturnPct - ROUND_TRIP_COST_PCT;
  if (net > 0) return null;
  return (
    <p className={box}>
      <span className="font-semibold">單靠這個訊號，扣掉成本後沒有贏過大盤。</span>
      過去 20 個交易日平均贏大盤 {signed(stats.excessReturnPct)}，一買一賣的成本約 {ROUND_TRIP_COST_PCT}%。適合當成候選名單，再用營收、估值、離法人成本多遠來挑。
    </p>
  );
}
