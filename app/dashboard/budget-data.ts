import { fetchAllRows } from '@/lib/supabase-pagination';
import { buildDashboardBudget, type DashboardBudget, type DashboardBudgetItem, type DashboardDevelopmentBudget, type DashboardBudgetService, type DashboardBudgetAllocation, type DashboardBudgetPayable } from '@/lib/dashboard-budget.mjs';

type Supabase = Awaited<ReturnType<(typeof import('@/lib/supabase/server'))['createClient']>>;
type Budget = { id: string; status: string; is_base: boolean };

export async function loadDashboardBudget({ supabase, companyId, projectId, canViewBudget, canViewFinance }: { supabase: Supabase; companyId: string; projectId: string | null; canViewBudget: boolean; canViewFinance: boolean }): Promise<{ data: DashboardBudget | null; unavailable: boolean }> {
  if (!projectId || (!canViewBudget && !canViewFinance)) return { data: null, unavailable: false };
  const read = async <T>(table: string, columns: string, projectScoped = true, budgetId?: string) => fetchAllRows<T>(async (from, to) => {
    let query = supabase.from(table).select(columns).eq('company_id', companyId);
    if (projectScoped) query = query.eq('project_id', projectId);
    if (budgetId) query = query.eq('budget_id', budgetId).eq('status', 'active');
    const { data, error } = await query.order('id').range(from, to);
    return { data: (data ?? []) as T[], error };
  });
  const empty = <T>() => Promise.resolve({ data: [] as T[], error: null });
  try {
    const [budgets, services, development, payables, allocations] = await Promise.all([
      canViewBudget ? supabase.from('engineering_budgets').select('id,status,is_base').eq('company_id', companyId).eq('project_id', projectId).eq('status', 'approved').order('is_base', { ascending: false }).order('updated_at', { ascending: false }).order('id').limit(1) : empty<Budget>(),
      read<DashboardBudgetService>('engineering_services', 'id,development_cost_category', false),
      canViewBudget ? read<DashboardDevelopmentBudget>('development_cost_budgets', 'id,service_id,budget_amount') : empty<DashboardDevelopmentBudget>(),
      canViewFinance ? read<DashboardBudgetPayable>('payables', 'id,status,amount,adjusted_amount,paid_amount') : empty<DashboardBudgetPayable>(),
      canViewFinance ? read<DashboardBudgetAllocation>('payable_cost_allocations', 'id,payable_id,service_id,budget_item_id,allocation_amount') : empty<DashboardBudgetAllocation>(),
    ]);
    const budget = budgets.data?.[0] as Budget | undefined;
    const items = budget ? await read<DashboardBudgetItem>('engineering_budget_items', 'id,service_id,total_direct_cost', true, budget.id) : await empty<DashboardBudgetItem>();
    if ([budgets, services, development, payables, allocations, items].some(result => result.error)) throw new Error('Incomplete dashboard budget data');
    return { data: buildDashboardBudget({ budgetItems: items.data, developmentBudgets: development.data, services: services.data, allocations: allocations.data, payables: payables.data, hasConstructionBudget: Boolean(budget), canViewBudget, canViewFinance }), unavailable: false };
  } catch (error) {
    console.error('[dashboard-budget] unavailable', error);
    return { data: null, unavailable: true };
  }
}
