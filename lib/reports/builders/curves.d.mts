import type { ReportSpec } from '../spec.mjs';
type Month = { actual?: number; committedPayable?: number; committedFuture?: number; toCommit?: number; projected?: number };
export function buildCurvesSpec(input: {
  scopeLabel: string; today: string; baselineLabel: string; period: string; budgetTotal: number; coverage: number; finalForecast: number; forecastDeviation: number;
  committed: number; committedPayable: number; deviations: { delayAt50Months: number | null; finishDelayMonths: number | null }; currentKey: string;
  rows: { key: string; label: string; physicalAccumulated: number; currentPhysicalAccumulated?: number; actualPhysicalAccumulated?: number; financialMonth: number; financialPercent: number; currentFinancialPercent?: number; actualFinancialPercent?: number }[];
  months: Map<string, Month>;
}): ReportSpec;
