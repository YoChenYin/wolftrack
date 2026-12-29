import type { TrackedPosition } from "@/lib/trend/tw/positionTracking";

/**
 * 2026-12-29：持倉的部位層級計算（比重、現金、族群集中度），純函式。AI每日簡報跟「我的追蹤」頁
 * 共用。門檻是一般主動型基金常見的單一持股／單一族群上限，屬於風控提醒，不是回測出來的最佳值。
 */
/** 只是事實，不算風險：回測顯示法人賣超之後股價平均仍上漲（路線圖第6項） */
const INSTITUTIONAL_SELL_FLAG = "今天投信轉賣或外資投信同步賣超（法人動作，不是賣出規則）";

export const SINGLE_POSITION_MAX_PCT = 20;
export const GROUP_MAX_PCT = 40;

export type HoldingAction = "hold" | "exit_rule" | "watch_risk" | "reduce_weight";

export const HOLDING_ACTION_LABEL: Record<HoldingAction, string> = {
  hold: "續抱",
  exit_rule: "出場規則已觸發",
  watch_risk: "風險升高",
  reduce_weight: "比重偏高",
};

export interface PositionExposure {
  ticker: string;
  companyName: string;
  group: string;
  marketValue: number | null;
  /** 佔總資金%；沒填總資金是null */
  weightPct: number | null;
  returnPct: number | null;
  /** 程式判斷這檔可以用哪些動作描述——AI只能從這裡挑，挑了清單外的會被改回第一個 */
  allowedActions: HoldingAction[];
  /** 觸發allowedActions的原因（事實），給AI寫理由用 */
  flags: string[];
}

export interface PortfolioExposure {
  totalCapital: number | null;
  investedValue: number;
  investedPct: number | null;
  cashPct: number | null;
  positions: PositionExposure[];
  groups: { group: string; weightPct: number }[];
  /** 超過GROUP_MAX_PCT的族群 */
  concentratedGroups: string[];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface PositionContext {
  /** 族群名稱（group_config第一個題材，沒有就產業別） */
  group: string;
  /** 收盤距投信成本%，正＝在成本之上 */
  trustCostDistancePct: number | null;
  priceStatus: "aboveResistance" | "belowSupport" | "withinRange" | null;
  /** 今天的戰術分類是空方（投信轉賣／合賣） */
  shortSignalToday: boolean;
}

export function computePortfolioExposure(
  positions: TrackedPosition[],
  totalCapital: number | null,
  context: Map<string, PositionContext>
): PortfolioExposure {
  const rows = positions.map((p) => {
    const close = p.evaluation.latestClose;
    const marketValue = close !== null ? close * p.quantity : null;
    return { p, marketValue, ctx: context.get(p.ticker) };
  });
  const investedValue = rows.reduce((sum, r) => sum + (r.marketValue ?? 0), 0);
  const capital = totalCapital && totalCapital > 0 ? totalCapital : null;
  const weight = (v: number | null) => (capital && v !== null ? round1((v / capital) * 100) : null);

  const groupTotals = new Map<string, number>();
  for (const r of rows) {
    const g = r.ctx?.group ?? "其他";
    groupTotals.set(g, (groupTotals.get(g) ?? 0) + (r.marketValue ?? 0));
  }
  const groups = capital
    ? [...groupTotals.entries()].map(([group, v]) => ({ group, weightPct: round1((v / capital) * 100) })).sort((a, b) => b.weightPct - a.weightPct)
    : [];
  const concentratedGroups = groups.filter((g) => g.weightPct > GROUP_MAX_PCT).map((g) => g.group);

  const exposures: PositionExposure[] = rows.map(({ p, marketValue, ctx }) => {
    const weightPct = weight(marketValue);
    const flags: string[] = [];
    const actions: HoldingAction[] = [];

    if (p.evaluation.exit) {
      actions.push("exit_rule");
      flags.push("出場規則已觸發");
    }
    if (ctx?.trustCostDistancePct !== null && ctx?.trustCostDistancePct !== undefined && ctx.trustCostDistancePct < 0) {
      flags.push("收盤低於投信成本");
    }
    if (ctx?.priceStatus === "belowSupport") flags.push("跌破近60日支撐");
    if (ctx?.shortSignalToday) flags.push(INSTITUTIONAL_SELL_FLAG);
    const riskFlags = flags.filter((f) => f !== "出場規則已觸發" && f !== INSTITUTIONAL_SELL_FLAG);
    if (riskFlags.length > 0) actions.push("watch_risk");
    if (weightPct !== null && weightPct > SINGLE_POSITION_MAX_PCT) {
      actions.push("reduce_weight");
      flags.push(`單一持股比重超過${SINGLE_POSITION_MAX_PCT}%`);
    } else if (ctx && concentratedGroups.includes(ctx.group)) {
      actions.push("reduce_weight");
      flags.push(`所屬族群合計超過${GROUP_MAX_PCT}%`);
    }
    if (actions.length === 0) actions.push("hold");

    return {
      ticker: p.ticker,
      companyName: p.companyName,
      group: ctx?.group ?? "其他",
      marketValue: marketValue !== null ? Math.round(marketValue) : null,
      weightPct,
      returnPct: p.evaluation.returnPct !== null ? round1(p.evaluation.returnPct) : null,
      allowedActions: actions,
      flags,
    };
  });

  return {
    totalCapital: capital,
    investedValue: Math.round(investedValue),
    investedPct: capital ? round1((investedValue / capital) * 100) : null,
    cashPct: capital ? round1(((capital - investedValue) / capital) * 100) : null,
    positions: exposures,
    groups,
    concentratedGroups,
  };
}
