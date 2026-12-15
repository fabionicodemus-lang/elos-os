import type { ForecastMonth, ForecastServiceRow, UnifiedForecastResult } from "./engine.mjs";
type Monthly = Pick<ForecastMonth, "key" | "actual" | "committed" | "toCommit" | "projected">;
export type ScheduleSummary = {
  asOf: string;
  totals: UnifiedForecastResult["totals"];
  totalDelta: number;
  defaultDays: number;
  warnings: string[];
  months: (Monthly & { previous: number; delta: number; engineeringProjected: number })[];
  services: (Pick<ForecastServiceRow, "id" | "code" | "name" | "financialMode" | "projectedCost"> & { monthly: Monthly[] })[];
};
export function summarizeForecast(forecast: UnifiedForecastResult, scenario?: UnifiedForecastResult): ScheduleSummary;
