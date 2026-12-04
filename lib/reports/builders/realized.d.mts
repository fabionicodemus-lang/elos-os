import type { ReportSpec } from '../spec.mjs';
export function buildRealizedSpec(input: {
  scopeLabel: string; periodLabel: string; today: string; groupingLabel: string; notes?: string[];
  totals: { revenueRealized: number; revenueForecast: number; expenseRealized: number; expenseForecast: number; realizedResult: number; projectedResult: number; overdueTotal: number; delinquencyRate: number };
  buckets: { key: string; label: string; revenueRealized: number; revenueForecast: number; expenseRealized: number; expenseForecast: number; balance: number; accumulated: number }[];
  movements: { id: string; date: string; direction: 'in' | 'out'; party: string; reference: string; amount: number }[];
  aging: { label: string; amount: number; count: number }[];
  topClients: { id: string; name: string; amount: number }[];
  topSuppliers: { id: string; name: string; amount: number }[];
  categories: { category: string; label: string; count: number; adjusted: number; paid: number; open: number }[];
}): ReportSpec;
