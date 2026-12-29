import { computeMonthlySeasonality } from "@/lib/macro/computeMonthlySeasonality";
import { MonthlySeasonalityPanel } from "@/components/macro/MonthlySeasonalityPanel";
import { DecisionLabDashboard } from "@/components/decisionLab/DecisionLabDashboard";
import { CrossSystemCheck } from "@/components/CrossSystemCheck";
import { queryLatestDecisionLabSnapshot } from "@/lib/decisionLab/querySnapshot";
import { queryLatestSnapshot } from "@/lib/decisionOs/queryLatestSnapshot";
import { computeIndexMaStatus, TW_MA_DEFINITIONS, US_MA_DEFINITIONS, type IndexMaStatus } from "@/lib/macro/indexMaStatus";
import { computeKrLeverage } from "@/lib/macro/krLeverage";
import { MacroSectionNav } from "@/components/macro/MacroSectionNav";
import { IndexMaPanel } from "@/components/macro/IndexMaPanel";
import { KrLeveragePanel } from "@/components/macro/KrLeveragePanel";

// 這個頁面直接查資料庫，不能被當成靜態頁面在 build time 凍結一份快照
export const dynamic = "force-dynamic";

export default async function MacroPage() {
  const [decisionLabSnapshot, osSnapshot, twIndices, usIndices, krLeverage] = await Promise.all([
    queryLatestDecisionLabSnapshot(),
    queryLatestSnapshot(),
    Promise.all([
      computeIndexMaStatus("TAIEX", "加權指數（上市）", "TW", TW_MA_DEFINITIONS),
      computeIndexMaStatus("TPEX", "櫃買指數（上櫃）", "TW", TW_MA_DEFINITIONS),
    ]),
    Promise.all([
      computeIndexMaStatus("SPX", "S&P 500", "US", US_MA_DEFINITIONS),
      computeIndexMaStatus("IXIC", "那斯達克", "US", US_MA_DEFINITIONS),
      computeIndexMaStatus("DJI", "道瓊工業", "US", US_MA_DEFINITIONS),
    ]),
    computeKrLeverage(),
  ]);
  const present = (xs: (IndexMaStatus | null)[]) => xs.filter((x): x is IndexMaStatus => x !== null);

  // 四條參考序列：TAIEX(上市大盤) / TPEX(櫃買指數，上櫃大盤對照) / 2330台積電(權值股參考，
  // 大盤裡單一權重最高的個股，用來看季節性是不是被它主導) / SPX(S&P 500，美股對照組，資料源是FRED
  // 只能回溯10年，比台股三個序列短，但符合「至少5年」的樣本需求)
  const seasonality = await Promise.all([
    computeMonthlySeasonality("TAIEX", "加權指數(TAIEX)"),
    computeMonthlySeasonality("TPEX", "櫃買指數(TPEX)"),
    computeMonthlySeasonality("2330", "台積電(2330)"),
    computeMonthlySeasonality("SPX", "S&P 500(美股對照)", "US"),
  ]);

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
              總經
            </h1>
            <span className="font-[family:var(--font-tw-mono)] text-xs font-medium tracking-wide text-amber-800/60 dark:text-amber-400/70">
              WOLFTRACK · MACRO
            </span>
          </div>
          <div className="mt-2 h-px w-24 bg-gradient-to-r from-amber-700/50 to-transparent dark:from-amber-400/40" />
          <p className="mt-3 max-w-2xl text-sm text-zinc-500 dark:text-zinc-400">
            Decision Lab：每天10分鐘走完一次基金經理人的盤前分析流程。下方接台美股大盤的均線位置、韓股槓桿水位，以及台股歷年在每個月份的表現。
          </p>
          <div className="mt-4">
            <MacroSectionNav />
          </div>
        </header>

        <div className="tw-reveal" style={{ animationDelay: "60ms" }}>
          <DecisionLabDashboard snapshot={decisionLabSnapshot} />
        </div>

        <div className="tw-reveal" style={{ animationDelay: "100ms" }}>
          <CrossSystemCheck osSnapshot={osSnapshot} labSnapshot={decisionLabSnapshot} />
        </div>

        <div className="tw-reveal" style={{ animationDelay: "130ms" }}>
          <IndexMaPanel
            title="台股大盤均線位置"
            icon="lineChart"
            iconColor="amber"
            description="上市（加權指數）與上櫃（櫃買指數）對週線(5日)、月線(20日)、季線(60日)、半年線(120日)的位置。"
            indices={present(twIndices)}
          />
        </div>

        <div className="tw-reveal" style={{ animationDelay: "145ms" }}>
          <IndexMaPanel
            title="美股三大指數均線位置"
            icon="landmark"
            iconColor="blue"
            description="S&P 500、那斯達克、道瓊對50/100/200日線的位置（資料來源FRED，美股收盤後隔天更新）。"
            indices={present(usIndices)}
          />
        </div>

        <div className="tw-reveal" style={{ animationDelay: "155ms" }}>
          <KrLeveragePanel view={krLeverage} />
        </div>

        <div className="tw-reveal" style={{ animationDelay: "170ms" }}>
          <MonthlySeasonalityPanel series={seasonality} />
        </div>
      </main>
    </div>
  );
}
