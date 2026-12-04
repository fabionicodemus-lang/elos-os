import type { ReportSpec } from '../spec.mjs';
export function buildPortfolioSpec(input: {
  scopeLabel: string; today: string; filtersLabel: string;
  summary: Record<string, number | null | undefined>;
  rows: { sale_id: string; sale_number: string; contract_number: string | null; sale_date: string; total_amount: number; sale_status: string; unit_code: string; client_name: string; received_amount: number; open_amount: number; overdue_amount: number; overdue_count: number; barter_amount: number; transfer_status: string; termination_status: string | null }[];
}): ReportSpec;
