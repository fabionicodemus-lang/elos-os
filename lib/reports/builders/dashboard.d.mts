import type { ReportSpec } from '../spec.mjs';
import type { DashboardBudgetRow } from '../../dashboard-budget.mjs';
export type DashboardReportInput = {
  scopeLabel: string; today: string; status: 'ok' | 'attention' | 'critical';
  physical: { actual: number; planned: number; delayed: number; forecast: string | null } | null;
  schedule: { spi: number | null; slack: number | null; delivery: string | null } | null;
  cost: { cpi: number | null } | null;
  commercial: { available?: number; reserved?: number; barter?: number; sold: number; total: number; vgvSold: number; vgvAvailable: number } | null;
  cash: { nextNine: number } | null;
  cashMonths: { key: string; label: string; received: number; receivable: number; paid: number; payable: number; cumulative: number }[] | null;
  physicalMonths: { key: string; label: string; planned: number; actual: number | null; reprogrammed?: number | null; current?: boolean }[] | null;
  stages: { key: string; label: string; planned: number; actual: number }[] | null;
  budget: { total: number | null; paid: number | null; committed: number | null; remaining: number | null; rows?: DashboardBudgetRow[]; warnings?: string[] } | null;
  quality: { score: number | null; firstApproval: number | null; pending: number; blocked: number } | null;
  risks: { id: string; severity: 'high' | 'medium' | 'low'; title: string; description: string }[] | null;
};
export function buildDashboardSpec(input: DashboardReportInput): ReportSpec;
