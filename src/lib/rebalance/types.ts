import type { Metrics, RebalanceRule, Strategy } from "./simulate";

/** scripts/backtest-rebalance.ts 輸出的 src/data/rebalanceBacktest.json 形狀 */
export interface PeriodMetrics {
  cagrPct: number;
  maxDrawdownPct: number;
  sharpe: number;
}

export interface StrategyResult {
  id: string;
  family: Strategy["family"];
  label: string;
  levWeight: number | null;
  rule: RebalanceRule | null;
  full: Metrics;
  /** 正2上市前（模擬正2）期間 */
  synthetic: PeriodMetrics;
  /** 正2上市後（真實00631L）期間 */
  real: PeriodMetrics;
  costSensitivity: { lowCagrPct: number; highCagrPct: number };
  rank: { full: number; synthetic: number; real: number };
}

export interface FeaturedStrategy {
  id: string;
  label: string;
  curve: { date: string; value: number }[];
  yearly: { year: number; returnPct: number }[];
}

export interface RebalanceBacktestData {
  generatedAt: string;
  dataFrom: string;
  dataTo: string;
  years: number;
  levListedFrom: string;
  calibration: {
    annualDragPct: number;
    trackingErrorPct: number;
    years: { year: number; actualPct: number; syntheticPct: number }[];
  };
  costs: { buyPct: number; sellPct: number };
  strategies: StrategyResult[];
  featured: FeaturedStrategy[];
  best: { cagr: string; sharpe: string; calmar: string };
}
