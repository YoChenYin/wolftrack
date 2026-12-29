import { FlaskConical, LineChart, Scale, Table2, TriangleAlert } from "lucide-react";
import { Card, SubCard } from "@/components/ui/Card";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { InfoTooltip } from "@/components/InfoTooltip";
import { MacroSectionNav } from "@/components/macro/MacroSectionNav";
import { EquityCurveChart } from "@/components/tw/rebalance/EquityCurveChart";
import { StrategyExplorer } from "@/components/tw/rebalance/StrategyExplorer";
import { twReturnColor } from "@/lib/tw/color";
import type { RebalanceBacktestData, StrategyResult } from "@/lib/rebalance/types";
import rawData from "@/data/rebalanceBacktest.json";

/**
 * 2026-10-27：再平衡策略驗證——0050 ＋ 正2（00631L）兩檔標的，什麼樣的配置/再平衡方式報酬最高。
 * 回測是離線跑的（scripts/backtest-rebalance.ts → src/data/rebalanceBacktest.json），這頁只負責呈現。
 * 結論文字裡的數字全部從JSON算，重跑回測後不用改這頁。
 */
const data = rawData as unknown as RebalanceBacktestData;

function pct(v: number, digits = 1): string {
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

function byId(id: string): StrategyResult {
  const s = data.strategies.find((x) => x.id === id);
  if (!s) throw new Error(`rebalanceBacktest.json 缺少策略 ${id}`);
  return s;
}

function ResultTile({ tag, s, tone }: { tag: string; s: StrategyResult; tone: "rose" | "amber" | "blue" | "zinc" }) {
  const toneClass = {
    rose: "bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-400",
    amber: "bg-amber-50 text-amber-800 dark:bg-amber-400/10 dark:text-amber-300",
    blue: "bg-blue-50 text-blue-700 dark:bg-blue-400/10 dark:text-blue-300",
    zinc: "bg-zinc-100 text-zinc-600 dark:bg-white/10 dark:text-zinc-300",
  }[tone];
  return (
    <SubCard>
      <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${toneClass}`}>{tag}</span>
      <p className="mt-2 text-sm font-semibold text-zinc-800 dark:text-zinc-100">{s.label}</p>
      <p className={`mt-1 font-[family:var(--font-tw-mono)] text-2xl font-semibold tabular-nums ${twReturnColor(s.full.cagrPct)}`}>
        {pct(s.full.cagrPct, 2)}
        <span className="ml-1 text-[11px] font-normal text-zinc-400">年化</span>
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-zinc-500 dark:text-zinc-400">
        <dt>最大回撤</dt>
        <dd className="text-right font-[family:var(--font-tw-mono)] text-emerald-700 dark:text-emerald-400">{s.full.maxDrawdownPct.toFixed(1)}%</dd>
        <dt>最差一年</dt>
        <dd className="text-right font-[family:var(--font-tw-mono)]">{pct(s.full.worstYearPct, 0)}</dd>
        <dt>Sharpe / Calmar</dt>
        <dd className="text-right font-[family:var(--font-tw-mono)]">
          {s.full.sharpe.toFixed(2)} / {s.full.calmar.toFixed(2)}
        </dd>
        <dt>累積</dt>
        <dd className="text-right font-[family:var(--font-tw-mono)]">{(s.full.totalReturnPct / 100 + 1).toFixed(0)}倍</dd>
        <dt>模擬期 / 真實期</dt>
        <dd className="text-right font-[family:var(--font-tw-mono)]">
          {s.synthetic.cagrPct.toFixed(1)}% / {s.real.cagrPct.toFixed(1)}%
        </dd>
      </dl>
    </SubCard>
  );
}

export default function RebalancePage() {
  const baseline = byId("static-0-hold");
  const allLev = byId("static-100-hold");
  const bestCagr = byId(data.best.cagr);
  const bestCalmar = byId(data.best.calmar);
  const bestSharpe = byId(data.best.sharpe);

  // 再平衡頻率對同一個權重的影響：50/50各種再平衡方式的年化報酬範圍
  const fiftyFifty = data.strategies.filter((s) => s.family === "static" && s.levWeight === 0.5);
  const ffMin = Math.min(...fiftyFifty.map((s) => s.full.cagrPct));
  const ffMax = Math.max(...fiftyFifty.map((s) => s.full.cagrPct));
  const ffHold = byId("static-50-hold");
  const listedYear = data.levListedFrom.slice(0, 4);

  const featured = data.featured;
  const years = featured[0].yearly.map((y) => y.year);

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
              資產配置
            </h1>
            <span className="font-[family:var(--font-tw-mono)] text-xs font-medium tracking-wide text-amber-800/60 dark:text-amber-400/70">
              WOLFTRACK · ALLOCATION
            </span>
          </div>
          <div className="mt-2 h-px w-24 bg-gradient-to-r from-amber-700/50 to-transparent dark:from-amber-400/40" />
          <p className="mt-3 max-w-2xl text-sm text-zinc-500 dark:text-zinc-400">
            只用 0050 跟 正2（00631L）兩檔，回測 {data.dataFrom.slice(0, 4)}～{data.dataTo.slice(0, 4)} 共 {data.years} 年：固定權重 × 各種再平衡方式、均線趨勢切換、跌深加碼，哪一種報酬最高、代價是什麼。
          </p>
          <div className="mt-4">
            <MacroSectionNav />
          </div>
        </header>

        <div className="tw-reveal" style={{ animationDelay: "60ms" }}>
          <Card>
            <SectionHeader icon={Scale} iconColor="amber" title="結論" />
            <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              <ResultTile tag="報酬最高" s={bestCagr} tone="rose" />
              <ResultTile tag="報酬/回撤比最佳（Calmar）" s={bestCalmar} tone="amber" />
              <ResultTile tag="報酬/波動比最佳（Sharpe）" s={bestSharpe} tone="blue" />
              <ResultTile tag="對照：只買0050" s={baseline} tone="zinc" />
            </div>
            <ul className="mt-4 space-y-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
              <li>
                {bestCagr.id === allLev.id ? (
                  <>
                    <span className="font-semibold text-zinc-800 dark:text-zinc-100">報酬最高的就是全部放正2</span>（年化 {pct(allLev.full.cagrPct, 2)}，0050 是{" "}
                    {pct(baseline.full.cagrPct, 2)}）；兩檔混合時，正2比重越高報酬越高，沒有哪一種再平衡方式能讓混合配置贏過全押正2。
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-zinc-800 dark:text-zinc-100">報酬最高的是「{bestCagr.label}」</span>（年化 {pct(bestCagr.full.cagrPct, 2)}），全押正2是{" "}
                    {pct(allLev.full.cagrPct, 2)}、0050 是 {pct(baseline.full.cagrPct, 2)}。
                  </>
                )}
                全押正2的代價是最大回撤{" "}
                {allLev.full.maxDrawdownPct.toFixed(0)}%（{allLev.full.maxDrawdownPeak} → {allLev.full.maxDrawdownTrough}），最差一年{" "}
                {pct(allLev.full.worstYearPct, 0)}，帳上最長 {Math.round(allLev.full.longestUnderwaterDays / 252 * 10) / 10} 年沒回到前高。
              </li>
              <li>
                <span className="font-semibold text-zinc-800 dark:text-zinc-100">再平衡頻率影響很小</span>：以正2/0050 各半為例，8 種再平衡方式年化報酬只差在 {ffMin.toFixed(1)}%～{ffMax.toFixed(1)}%
                之間，{ffHold.full.cagrPct >= ffMax - 0.01 ? "而且「買了不動」反而最高" : `「買了不動」是 ${ffHold.full.cagrPct.toFixed(1)}%`}——這段期間正2長期跑贏0050，再平衡等於一直賣掉贏家。再平衡的價值在控制風險（讓正2比重不會漲到失控），不在提高報酬。
              </li>
              <li>
                <span className="font-semibold text-zinc-800 dark:text-zinc-100">槓桿的超額報酬幾乎都來自 {listedYear} 年以後</span>：正2上市前的模擬期，全押正2年化{" "}
                {allLev.synthetic.cagrPct.toFixed(1)}%、0050 {baseline.synthetic.cagrPct.toFixed(1)}%；上市後的真實期是 {allLev.real.cagrPct.toFixed(1)}% vs{" "}
                {baseline.real.cagrPct.toFixed(1)}%。台股這10年的大多頭讓槓桿看起來很划算，換一段盤整或空頭年代，結論可能差很多。
              </li>
              <li>
                <span className="font-semibold text-zinc-800 dark:text-zinc-100">想少賠一點</span>：{bestCalmar.label}，年化 {pct(bestCalmar.full.cagrPct, 1)}、最大回撤{" "}
                {bestCalmar.full.maxDrawdownPct.toFixed(0)}%（全押正2是 {allLev.full.maxDrawdownPct.toFixed(0)}%）。但它在模擬期排第 {bestCalmar.rank.synthetic} 名、真實期排第{" "}
                {bestCalmar.rank.real} 名（共 {data.strategies.length} 個策略），不同年代表現落差大，不是穩定的最佳解。
              </li>
            </ul>
          </Card>
        </div>

        <div className="tw-reveal" style={{ animationDelay: "100ms" }}>
          <Card>
            <SectionHeader
              icon={LineChart}
              iconColor="rose"
              title="資產成長曲線"
              tooltip={<InfoTooltip>起始資產=1，含息、扣交易成本。灰底是正2上市前用加權報酬指數×2模擬的期間。點上方標籤可以隱藏/顯示策略。</InfoTooltip>}
            />
            <div className="mt-3">
              <EquityCurveChart strategies={featured} levListedFrom={data.levListedFrom} />
            </div>
          </Card>
        </div>

        <div className="tw-reveal" style={{ animationDelay: "140ms" }}>
          <Card>
            <SectionHeader
              icon={Table2}
              iconColor="blue"
              title={`全部 ${data.strategies.length} 個策略`}
              tooltip={
                <InfoTooltip>
                  模擬期＝正2上市前（{data.dataFrom}～{data.levListedFrom}），真實期＝之後。Sharpe 用無風險利率1%；Calmar＝年化報酬÷最大回撤。
                </InfoTooltip>
              }
            />
            <div className="mt-3">
              <StrategyExplorer strategies={data.strategies} />
            </div>
          </Card>
        </div>

        <div className="tw-reveal" style={{ animationDelay: "170ms" }}>
          <Card>
            <SectionHeader icon={Table2} iconColor="zinc" title="逐年報酬" />
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-xs">
                <thead>
                  <tr className="text-zinc-400 dark:text-zinc-500">
                    <th className="py-1 pr-2 text-left font-normal">年</th>
                    {featured.map((f) => (
                      <th key={f.id} className="px-2 text-right font-normal">
                        {f.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {years.map((y) => (
                    <tr key={y} className="border-t border-zinc-50 dark:border-white/5">
                      <td className="py-1 pr-2 font-[family:var(--font-tw-mono)] text-zinc-500 dark:text-zinc-400">
                        {y}
                        {String(y) < listedYear ? <span className="ml-1 text-[10px] text-zinc-300 dark:text-zinc-600">模擬</span> : null}
                      </td>
                      {featured.map((f) => {
                        const r = f.yearly.find((x) => x.year === y)?.returnPct ?? null;
                        return (
                          <td key={f.id} className={`px-2 text-right font-[family:var(--font-tw-mono)] tabular-nums ${twReturnColor(r)}`}>
                            {r === null ? "—" : pct(r, 1)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">
              第一年與今年不是完整年度（資料從 {data.dataFrom} 到 {data.dataTo}）。
            </p>
          </Card>
        </div>

        <div className="tw-reveal" style={{ animationDelay: "200ms" }}>
          <Card>
            <SectionHeader icon={FlaskConical} iconColor="violet" title="方法與模擬品質" />
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                <li>0050：真實收盤價，除息日把現金股利加回（含息報酬），2025年一拆四已還原。</li>
                <li>
                  正2：{data.levListedFrom} 上市後用真實 00631L（不配息，2026年一拆二十二已還原）。上市前沒有資料，用「加權報酬指數日報酬×2 − 年化成本」模擬——00631L
                  的槓桿部位主要是台指期，實測逐年報酬貼近加權指數×2，而不是0050×2。
                </li>
                <li>
                  模擬成本用上市後真實資料校準：年化 {data.calibration.annualDragPct.toFixed(2)}%（讓模擬的年化報酬等於真實00631L），年化追蹤誤差{" "}
                  {data.calibration.trackingErrorPct.toFixed(1)}%。成本 ±1% 的敏感度見全部策略表的提示文字。
                </li>
                <li>
                  交易成本：買進 {data.costs.buyPct}%、賣出 {data.costs.sellPct}%（手續費＋ETF證交稅0.1%），未計券商折扣；再平衡以收盤價成交。
                </li>
                <li>沒有計入：股利所得稅/二代健保、正2的成交量與漲跌幅限制、真實的期貨轉倉成本變化（不同利率環境下正2的成本不一樣）。</li>
              </ul>
              <div>
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">正2模擬 vs 真實（逐年報酬）</p>
                <table className="mt-1 w-full text-xs">
                  <thead>
                    <tr className="text-zinc-400 dark:text-zinc-500">
                      <th className="py-0.5 text-left font-normal">年</th>
                      <th className="text-right font-normal">真實00631L</th>
                      <th className="text-right font-normal">模擬</th>
                      <th className="text-right font-normal">差距</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.calibration.years.map((y) => (
                      <tr key={y.year} className="font-[family:var(--font-tw-mono)] tabular-nums text-zinc-600 dark:text-zinc-300">
                        <td className="py-0.5">{y.year}</td>
                        <td className="text-right">{pct(y.actualPct, 1)}</td>
                        <td className="text-right">{pct(y.syntheticPct, 1)}</td>
                        <td className="text-right text-zinc-400">{pct(y.syntheticPct - y.actualPct, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">大漲的年份模擬容易高估（真實正2有現金部位、轉倉成本），模擬期的結果應該打折看。</p>
              </div>
            </div>
          </Card>
        </div>

        <div className="tw-reveal" style={{ animationDelay: "220ms" }}>
          <SubCard className="flex gap-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" strokeWidth={2} />
            <p>
              歷史回測不代表未來報酬。槓桿ETF長期持有的結果高度依賴市場走勢——連續上漲時會放大獲利，來回震盪時會因為每日重設槓桿而損耗，大跌時回撤可能超過八成。這頁只呈現歷史數據，不構成投資建議。資料更新：{data.generatedAt}。
            </p>
          </SubCard>
        </div>
      </main>
    </div>
  );
}
