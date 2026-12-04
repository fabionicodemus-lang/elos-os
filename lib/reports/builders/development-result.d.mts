import type { ReportSpec } from '../spec.mjs';
/* eslint-disable @typescript-eslint/no-explicit-any */
export function buildDevelopmentResultSpec(input: {
  project: { status?: string | null; built_area_m2?: number | null; construction_start_date?: string | null; delivery_date?: string | null } | null;
  scopeLabel: string; today: string; result: any; hasBaseline: boolean; costDeviation: number; costDeviationPct: number;
  rows: { label: string; baseline: number; current: number; delta: number; good: boolean; strong?: boolean }[];
  centers: { serviceId: string; code: string; name: string; titleCount: number; budget: number; paid: number; open: number; appropriated: number; balance: number; consumptionPct: number; status: 'ok' | 'attention' | 'over' | 'no_budget'; category: string; projected: number }[];
  centersTotals: { budget: number; paid: number; open: number; appropriated: number; balance: number }; centersProjectedTotal: number;
  rates: { commissionRate: number; taxRate: number }; taxRegime: string | null | undefined; warnings: string[];
}): ReportSpec;
