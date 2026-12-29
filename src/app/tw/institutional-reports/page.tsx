import { queryInstitutionalReportsOverview } from "@/lib/marketData/queryInstitutionalReportsOverview";
import { InstitutionalReportList } from "@/components/fundamentals/InstitutionalReportList";
import { MarketFocusPanel } from "@/components/tw/MarketFocusPanel";
import { getMarketFocus } from "@/lib/trend/cachedScreener";
import { TwSectionNav } from "@/components/tw/TwSectionNav";

// 這個頁面直接查資料庫，不能被當成靜態頁面在 build time 凍結一份快照
export const dynamic = "force-dynamic";

/** 2026-08-19新增：法人/投顧產業報告，目前只接玉山證券「台股熱點」「總經盤勢」分類文章
 * （見esunsecClient.ts），排在TwSectionNav的「基本面」分頁之後。 */
export default async function TwInstitutionalReportsPage() {
  const [overview, focus] = await Promise.all([queryInstitutionalReportsOverview(), getMarketFocus()]);

  return (
    <div
      className="relative flex flex-1 flex-col overflow-hidden font-[family:var(--font-tw-sans)] dark:bg-zinc-950"
      style={{ background: "var(--tw-canvas)" }}
    >
      <main className="relative mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 py-10">
        <header className="tw-reveal">
          <div className="flex items-baseline gap-3">
            <h1
              className="font-[family:var(--font-tw-display)] text-3xl font-semibold tracking-tight text-zinc-900"
              style={{
                backgroundImage: "var(--tw-heading-gradient)",
                WebkitBackgroundClip: "text",
                backgroundClip: "text",
                color: "transparent",
              }}
            >
              法人在看什麼
            </h1>
            <span className="font-[family:var(--font-tw-mono)] text-xs font-medium tracking-wide text-amber-800/60 dark:text-amber-400/70">
              WOLFTRACK · INSTITUTIONAL REPORTS
            </span>
          </div>
          <div className="mt-2 h-px w-24 bg-gradient-to-r from-amber-700/50 to-transparent dark:from-amber-400/40" />
          <p className="mt-3 max-w-2xl text-sm text-zinc-500 dark:text-zinc-400">
            先看法人點名哪些股票、說的跟實際買賣是不是同一個方向、還在等什麼條件發生，再往下讀原文整理。報告目前只有玉山證券「台股熱點」「總經盤勢」兩個分類。
          </p>
          <div className="mt-4">
            <TwSectionNav />
          </div>
        </header>

        <div className="tw-reveal" style={{ animationDelay: "60ms" }}>
          <MarketFocusPanel focus={focus} />
        </div>

        <div className="tw-reveal" style={{ animationDelay: "120ms" }}>
          <InstitutionalReportList overview={overview} />
        </div>
      </main>
    </div>
  );
}
