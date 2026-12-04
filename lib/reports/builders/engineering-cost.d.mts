import type { ReportSpec } from '../spec.mjs';
type Status = 'ok' | 'attention' | 'over' | 'no_budget' | 'unallocated';
type ServiceRow = { id: string; displayCode: string; displayName: string; budgetAmount: number; payablePaidCost: number; unpaidCost: number; stockValue: number; balance: number; consumptionPercent: number; status: Status };
export function buildCostVsBudgetSpec(input: {
  scopeLabel: string; today: string; budgetLabel: string; filtersLabel: string; totalStatus: Status;
  totals: { budget: number; paid: number; unpaid: number; stockOnHand: number; balance: number; consumptionPercent: number; unallocated: number; budgetWithoutService: number; overBudgetCount?: number; attentionCount?: number };
  groups: { summary: { id: string; code: string; name: string; budgetAmount: number; payablePaidCost: number; unpaidCost: number; stockValue: number; balance: number; consumptionPercent: number; status: Status }; children: ServiceRow[] }[];
  ungrouped: ServiceRow[];
}): ReportSpec;
export function buildAbcSpec(input: {
  scopeLabel: string; today: string; budgetLabel: string; kind: 'services' | 'inputs';
  rows: { id: string; label: string; code: string | null; unit: string; quantity: number; unitPrice: number; value: number; rank: number; percentage: number; accumulatedPercentage: number; classification: 'A' | 'B' | 'C' }[];
  summary: { A: { count: number; value: number }; B: { count: number; value: number }; C: { count: number; value: number } };
}): ReportSpec;
