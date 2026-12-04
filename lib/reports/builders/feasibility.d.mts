import type { ReportSpec } from '../spec.mjs';
type Num = number | null | undefined;
export function buildFeasibilitySpec(input: {
  study: { name: string; code: string | null; status: string; city: string | null; state: string | null; construction_start_date: string | null; construction_duration_months: number | null; tax_regime: string | null; tax_rate_pct: number | null; commission_pct: number | null; discount_rate_annual_pct: number | null };
  metrics: Record<string, Num>;
  cashflow: { month: number; label: string; sales: number; receipts: number; land: number; projects: number; construction: number; commission: number; taxes: number; marketing: number; centralOffice: number; financial: number; contingency: number; net: number; cumulative: number }[];
  unitTypes: { id: string; name: string; quantity: number; private_area_m2: number; sale_price_m2: number; barter_units: number }[];
  constructionAreas?: { id: string; name: string; area_m2: number; cost_m2: number }[];
  today: string; monthLabel: (month: number) => string;
}): ReportSpec;
