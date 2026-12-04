import type { ReportSpec } from '../spec.mjs';
export type CashflowBucket = { key: string; label: string; received: number; receivable: number; realized: number; payable: number; engineeringProjected: number; periodBalance: number; accumulatedBalance: number; accumulatedCompleteBalance: number };
export function buildCashflowSpec(input: {
  scopeLabel: string; periodLabel: string; groupingLabel: string; today: string; entriesCount: number; filtersLabel: string; notes?: string[];
  totals: { received: number; toReceive: number; realizedOut: number; toPay: number; engineeringProjected: number; currentBalance: number; projectedBalance: number; completeProjectedBalance: number };
  buckets: CashflowBucket[];
}): ReportSpec;
