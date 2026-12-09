export type DashboardBudgetRow = { key: string; label: string; budget: number | null; paid: number | null; committed: number | null; balance: number | null };
export type DashboardBudget = { total: number | null; paid: number | null; committed: number | null; remaining: number | null; rows: DashboardBudgetRow[]; warnings: string[] };
export type DashboardBudgetItem = { id: string; service_id: string | null; total_direct_cost: number };
export type DashboardDevelopmentBudget = { service_id: string; budget_amount: number };
export type DashboardBudgetService = { id: string; development_cost_category: string | null };
export type DashboardBudgetAllocation = { payable_id: string; service_id: string | null; budget_item_id: string | null; allocation_amount: number };
export type DashboardBudgetPayable = { id: string; status: string; amount: number; adjusted_amount?: number | null; paid_amount?: number | null };
export function buildDashboardBudget(input?: { budgetItems?: DashboardBudgetItem[]; developmentBudgets?: DashboardDevelopmentBudget[]; services?: DashboardBudgetService[]; allocations?: DashboardBudgetAllocation[]; payables?: DashboardBudgetPayable[]; hasConstructionBudget?: boolean; canViewBudget?: boolean; canViewFinance?: boolean }): DashboardBudget;
