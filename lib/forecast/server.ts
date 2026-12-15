import { titleFinancialTimeline, type FinancialPaymentEvent } from "@/lib/finance/title-balances.mjs";
import { loadTitlePaymentHistory } from "@/lib/finance/payment-history";
import { fetchAllRows } from "@/lib/supabase-pagination";
import { assignActivityCosts } from "@/app/engenharia/curvas/curve-calculations.mjs";
import { buildUnifiedForecast, type UnifiedForecastResult } from "./engine.mjs";
import { contractRemainder, importedEstimateReview, type ImportedEstimateReview, manualContractForTitle } from "./contract-balances";
import { buildPurchaseOrderCommitments } from "./purchase-orders.mjs";

const BUDGET_WITHOUT_SERVICE_ID = "__budget_without_service__";
const DAY_MS = 86_400_000;
/** Pedido de compra sem nota: sai na data do pedido + 30 dias (decisão de Fábio, 11/12/2026). */
export const PURCHASE_ORDER_PAYMENT_DAYS = 30;
const OPEN_PURCHASE_ORDER_STATUSES = ["issued", "confirmed", "partially_received", "received"];

type SupabaseClientLike = Awaited<ReturnType<(typeof import("@/lib/workspace"))["requireCompanyPermission"]>>["supabase"];

type Baseline = {
  id: string;
  budget_id: string;
  code: string;
  name: string;
  version: string;
  work_on_saturday: boolean;
  status: "draft" | "review" | "approved" | "archived";
};

type Project = {
  id: string;
  code: string | null;
  name: string;
  forecast_default_payment_days: number | null;
};

type Budget = {
  id: string;
  code: string;
  name: string;
  version: string;
  status: string;
  is_base: boolean;
  area_m2: number | null;
};

type BudgetItem = {
  id: string;
  service_id: string | null;
  code: string | null;
  description: string;
  quantity: number | null;
  material_unit_cost: number | null;
  labor_unit_cost: number | null;
  equipment_unit_cost: number | null;
  other_unit_cost: number | null;
  total_direct_cost: number;
  status: "active" | "inactive";
};

type Service = { id: string; code: string; description: string; development_cost_category: string | null };

type Activity = {
  id: string;
  baseline_id: string;
  service_id: string | null;
  code: string;
  name: string;
  quantity_snapshot: number;
  planned_start: string;
  planned_finish: string;
  planned_cost: number;
  record_status: "active" | "inactive";
};

type ProgressMeasurement = {
  id: string;
  activity_id: string;
  measurement_date: string;
  progress_percent: number;
  actual_cost: number;
  current_start: string;
  current_finish: string;
  actual_start: string | null;
  actual_finish: string | null;
  created_at: string;
};

type Contract = {
  id: string;
  supplier_id: string | null;
  status: string;
  payment_days: number;
  end_date: string;
};

type ContractItem = {
  id: string;
  contract_id: string;
  service_id: string;
  total_value: number;
};

type AmendmentItem = {
  contract_id: string;
  contract_item_id: string;
  service_id: string;
  value_change: number;
};

type ContractMeasurement = {
  id: string;
  contract_id: string;
  status: string;
  gross_amount: number;
  payable_id: string | null;
};

type ContractMeasurementItem = {
  measurement_id: string;
  contract_id: string;
  service_id: string;
  current_amount: number;
};

type Payable = {
  document: string | null;
  id: string;
  status: "open" | "paid" | "cancelled";
  due_date: string;
  amount: number;
  adjusted_amount: number;
  paid_at: string | null;
  paid_amount: number | null;
  source_system: string | null;
  source_id: string | null;
  supplier_id: string | null;
  created_at: string;
};

type ManualInvoice = {
  document_number: string | null;
  id: string;
  status: string;
  supplier_id: string | null;
  measurement_id: string | null;
  document_type: string | null;
  contract_id: string | null;
};

type PurchaseOrder = {
  id: string;
  order_number: string;
  status: string;
  supplier_id: string | null;
  issue_date: string | null;
  expected_delivery_date: string | null;
  total_amount: number;
  invoiced_amount: number;
  source_system: string | null;
  created_at: string;
  suppliers: { legal_name: string; trade_name: string | null } | Array<{ legal_name: string; trade_name: string | null }> | null;
};

type PurchaseOrderItem = {
  order_id: string;
  cost_center_service_id: string | null;
  total_amount: number;
  ordered_quantity: number;
  cancelled_quantity: number;
};

type OrderInvoice = {
  order_id: string;
  invoice_total: number;
  status: string;
};

/** Pedido de compra emitido e ainda sem nota (para o detalhamento da previsão de saídas). */
export type OpenPurchaseOrder = {
  id: string;
  orderNumber: string;
  supplierName: string;
  issueDate: string | null;
  dueDate: string;
  totalAmount: number;
  pendingAmount: number;
  imported: boolean;
  /** Parte do pedido considerada já lançada por títulos do mesmo fornecedor emitidos depois do pedido. */
  matchedByPayables: number;
};

type SourceKind = "material" | "contract" | "unclassified";

type PayableAllocation = {
  payable_id: string;
  service_id: string | null;
  allocation_amount: number;
};

type ServiceFinancialSetting = {
  service_id: string;
  financial_mode: "schedule" | "payment_plan" | "fixed_term";
  plan_group: string | null;
  distribution_start: string | null;
  distribution_end: string | null;
};

export type ServiceFinancialMode = ServiceFinancialSetting["financial_mode"];

type AllocatedFinancialSource = {
  id: string;
  kind?: SourceKind;
  contractId: string | null;
  serviceId: string | null;
  amount: number;
  paidAt?: string;
  dueDate?: string;
};

export type ProjectForecastContext = {
  project: Project | null;
  baseline: Baseline | null;
  baselines: Baseline[];
  budget: Budget | null;
  budgetItems: BudgetItem[];
  services: Service[];
  activities: Activity[];
  progressMeasurements: ProgressMeasurement[];
  assignedCosts: Map<string, number>;
  /** Modo da previsão por serviço (só os que não estão no padrão "schedule"). */
  serviceFinancialModes: Map<string, ServiceFinancialMode>;
  /** Pedidos de compra emitidos, ainda sem nota, que entraram no comprometido. */
  openPurchaseOrders: OpenPurchaseOrder[];
  importedReviews: ImportedEstimateReview[];
  forecast: UnifiedForecastResult | null;
  scenario?: UnifiedForecastResult;
  errors: string[];
};

function number(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function addDays(value: string, days: number) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  return new Date(date.getTime() + Math.max(0, days) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Parte material (material + equipamento) de um item do orçamento. "Outros" costuma ser
 * empreitada/fornecimento com instalação e conta como contratação.
 */
function materialPartOfBudgetItem(item: BudgetItem) {
  const material = number(item.material_unit_cost) + number(item.equipment_unit_cost);
  const parts = material + number(item.labor_unit_cost) + number(item.other_unit_cost);
  if (parts <= 0) return 0;
  return number(item.total_direct_cost) * material / parts;
}

function latestProgressByActivity(measurements: ProgressMeasurement[]) {
  const latest = new Map<string, ProgressMeasurement>();
  for (const measurement of measurements) {
    const previous = latest.get(measurement.activity_id);
    if (!previous || `${measurement.measurement_date}:${measurement.created_at}:${measurement.id}` > `${previous.measurement_date}:${previous.created_at}:${previous.id}`) {
      latest.set(measurement.activity_id, measurement);
    }
  }
  return latest;
}

function measurementFromPayable(
  payable: Payable,
  byPayableId: Map<string, ContractMeasurement>,
  bySourceId: Map<string, ContractMeasurement>,
) {
  return byPayableId.get(payable.id) ?? (payable.source_id ? bySourceId.get(payable.source_id) : null) ?? null;
}

function allocateByCostAllocations(
  payable: Payable,
  amount: number,
  allocations: PayableAllocation[] | undefined,
  developmentServiceIds: Set<string>,
): AllocatedFinancialSource[] {
  const rows = (allocations ?? []).filter((row) => row.service_id && number(row.allocation_amount) > 0);
  const total = rows.reduce((sum, row) => sum + number(row.allocation_amount), 0);
  if (!rows.length || total <= 0) return [{ id: payable.id, contractId: null, serviceId: null, amount }];
  // A parte rateada em centros de incorporação (terreno, outorga, comissões...) não é custo de obra:
  // fica fora da previsão da obra e é controlada no Resultado da incorporação.
  const constructionRows = rows.filter((row) => !developmentServiceIds.has(row.service_id!));
  if (!constructionRows.length) return [];
  const constructionAmount = amount * constructionRows.reduce((sum, row) => sum + number(row.allocation_amount), 0) / total;
  const constructionTotal = constructionRows.reduce((sum, row) => sum + number(row.allocation_amount), 0);
  let allocated = 0;
  return constructionRows.map((row, index) => {
    const value = index === constructionRows.length - 1
      ? constructionAmount - allocated
      : constructionAmount * number(row.allocation_amount) / constructionTotal;
    allocated += value;
    return { id: `${payable.id}:${row.service_id}:${index}`, contractId: null, serviceId: row.service_id, amount: value };
  });
}

function allocatePayable(
  payable: Payable,
  amount: number,
  measurement: ContractMeasurement | null,
  itemsByMeasurement: Map<string, ContractMeasurementItem[]>,
  allocationsByPayable: Map<string, PayableAllocation[]>,
  developmentServiceIds: Set<string>,
): AllocatedFinancialSource[] {
  if (!measurement) {
    // Título sem medição (nota fiscal, nota manual, avulso): usa o rateio por serviço do próprio título.
    return allocateByCostAllocations(payable, amount, allocationsByPayable.get(payable.id), developmentServiceIds);
  }
  const items = itemsByMeasurement.get(measurement.id) ?? [];
  const itemTotal = items.reduce((sum, item) => sum + Math.max(0, number(item.current_amount)), 0);
  if (items.length === 0 || itemTotal <= 0) {
    return [{ id: payable.id, contractId: measurement.contract_id, serviceId: null, amount }];
  }
  let allocated = 0;
  return items.map((item, index) => {
    const itemAmount = index === items.length - 1
      ? amount - allocated
      : amount * Math.max(0, number(item.current_amount)) / itemTotal;
    allocated += itemAmount;
    return {
      id: `${payable.id}:${item.service_id}:${index}`,
      contractId: measurement.contract_id,
      serviceId: item.service_id,
      amount: itemAmount,
    };
  });
}

function sumByContractService(sources: AllocatedFinancialSource[]) {
  const map = new Map<string, number>();
  for (const source of sources) {
    if (!source.contractId || !source.serviceId) continue;
    const key = `${source.contractId}:${source.serviceId}`;
    map.set(key, number(map.get(key)) + source.amount);
  }
  return map;
}

export async function loadProjectForecast({
  supabase,
  companyId,
  projectId,
  baselineId,
  asOfDate,
  scenarioDates,
}: {
  scenarioDates?: Map<string, { plannedStart: string; plannedFinish: string }>;
  supabase: SupabaseClientLike;
  companyId: string;
  projectId: string | null;
  baselineId?: string | null;
  asOfDate: string;
}): Promise<ProjectForecastContext> {
  if (!projectId) {
    return {
      project: null,
      baseline: null,
      baselines: [],
      budget: null,
      budgetItems: [],
      services: [],
      activities: [],
      progressMeasurements: [],
      assignedCosts: new Map(),
      serviceFinancialModes: new Map(),
      openPurchaseOrders: [],
      importedReviews: [],
      forecast: null,
      errors: [],
    };
  }

  const [projectResult, baselinesResult] = await Promise.all([
    supabase
      .from("projects")
      .select("id, code, name, forecast_default_payment_days")
      .eq("company_id", companyId)
      .eq("id", projectId)
      .maybeSingle(),
    fetchAllRows<Baseline>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_schedule_baselines")
        .select("id, budget_id, code, name, version, work_on_saturday, status")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("updated_at", { ascending: false })
        .range(from, to);
      return { data: (data ?? []) as Baseline[], error };
    }),
  ]);

  const baselines = baselinesResult.data;
  const baseline = baselines.find((item) => item.id === baselineId)
    ?? baselines.find((item) => item.status === "approved")
    ?? baselines.find((item) => item.status !== "archived")
    ?? baselines[0]
    ?? null;
  const errors = [projectResult.error?.message, baselinesResult.error?.message].filter(Boolean) as string[];

  if (!baseline) {
    return {
      project: projectResult.data as Project | null,
      baseline: null,
      baselines,
      budget: null,
      budgetItems: [],
      services: [],
      activities: [],
      progressMeasurements: [],
      assignedCosts: new Map(),
      serviceFinancialModes: new Map(),
      openPurchaseOrders: [],
      importedReviews: [],
      forecast: null,
      errors,
    };
  }

  const [budgetResult, budgetItemsResult, servicesResult, activitiesResult, progressResult, contractsResult, contractItemsResult, amendmentItemsResult, contractMeasurementsResult, measurementItemsResult, payablesResult, allocationsResult, settingsResult, manualInvoicesResult, purchaseOrdersResult] = await Promise.all([
    supabase
      .from("engineering_budgets")
      .select("id, code, name, version, status, is_base, area_m2")
      .eq("company_id", companyId)
      .eq("project_id", projectId)
      .eq("id", baseline.budget_id)
      .maybeSingle(),
    fetchAllRows<BudgetItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_budget_items")
        .select("id, service_id, code, description, quantity, material_unit_cost, labor_unit_cost, equipment_unit_cost, other_unit_cost, total_direct_cost, status")
        .eq("company_id", companyId)
        .eq("budget_id", baseline.budget_id)
        .range(from, to);
      return { data: (data ?? []) as BudgetItem[], error };
    }),
    fetchAllRows<Service>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_services")
        .select("id, code, description, development_cost_category")
        .eq("company_id", companyId)
        .order("code")
        .range(from, to);
      return { data: (data ?? []) as Service[], error };
    }),
    fetchAllRows<Activity>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_schedule_activities")
        .select("id, baseline_id, service_id, code, name, quantity_snapshot, planned_start, planned_finish, planned_cost, record_status")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .eq("baseline_id", baseline.id)
        .eq("record_status", "active")
        .order("planned_start")
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as Activity[], error };
    }),
    fetchAllRows<ProgressMeasurement>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_schedule_progress_measurements")
        .select("id, activity_id, measurement_date, progress_percent, actual_cost, current_start, current_finish, actual_start, actual_finish, created_at")
        .is("voided_at", null)
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .eq("baseline_id", baseline.id)
        .lte("measurement_date", asOfDate)
        .order("measurement_date")
        .order("created_at")
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as ProgressMeasurement[], error };
    }),
    fetchAllRows<Contract>(async (from, to) => {
      const { data, error } = await supabase
        .from("execution_service_contracts")
        .select("id, supplier_id, status, payment_days, end_date")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .in("status", ["active", "suspended", "finished"])
        .range(from, to);
      return { data: (data ?? []) as Contract[], error };
    }),
    fetchAllRows<ContractItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("execution_service_contract_items")
        .select("id, contract_id, service_id, total_value")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .range(from, to);
      return { data: (data ?? []) as ContractItem[], error };
    }),
    fetchAllRows<AmendmentItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("execution_service_contract_amendment_items")
        .select("contract_id, contract_item_id, service_id, value_change")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .range(from, to);
      return { data: (data ?? []) as AmendmentItem[], error };
    }),
    fetchAllRows<ContractMeasurement>(async (from, to) => {
      const { data, error } = await supabase
        .from("execution_contract_measurements")
        .select("id, contract_id, status, gross_amount, payable_id")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .in("status", ["approved", "invoiced", "paid"])
        .range(from, to);
      return { data: (data ?? []) as ContractMeasurement[], error };
    }),
    fetchAllRows<ContractMeasurementItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("execution_contract_measurement_items")
        .select("measurement_id, contract_id, service_id, current_amount")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .range(from, to);
      return { data: (data ?? []) as ContractMeasurementItem[], error };
    }),
    fetchAllRows<Payable>(async (from, to) => {
      const { data, error } = await supabase
        .from("payables")
        .select("id, document, status, due_date, amount, adjusted_amount, paid_at, paid_amount, source_system, source_id, supplier_id, created_at")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as Payable[], error };
    }),
    fetchAllRows<PayableAllocation>(async (from, to) => {
      const { data, error } = await supabase
        .from("payable_cost_allocations")
        .select("payable_id, service_id, allocation_amount")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as PayableAllocation[], error };
    }),
    fetchAllRows<ServiceFinancialSetting>(async (from, to) => {
      const { data, error } = await supabase
        .from("forecast_service_settings")
        .select("service_id, financial_mode, plan_group, distribution_start, distribution_end")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .range(from, to);
      return { data: (data ?? []) as ServiceFinancialSetting[], error };
    }),
    fetchAllRows<ManualInvoice>(async (from, to) => {
      const { data, error } = await supabase
        .from("finance_manual_invoices")
        .select("id, document_number, document_type, status, supplier_id, contract_id, measurement_id")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as ManualInvoice[], error };
    }),
    fetchAllRows<PurchaseOrder>(async (from, to) => {
      const { data, error } = await supabase
        .from("procurement_purchase_orders")
        .select("id, order_number, status, supplier_id, issue_date, expected_delivery_date, total_amount, invoiced_amount, source_system, created_at, suppliers(legal_name, trade_name)")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .in("status", OPEN_PURCHASE_ORDER_STATUSES)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as unknown as PurchaseOrder[], error };
    }),
  ]);

  // Itens e notas só dos pedidos em aberto (poucos), em lotes para não estourar a URL.
  const openOrderIds = purchaseOrdersResult.data.map((order) => order.id);
  const purchaseOrderItems: PurchaseOrderItem[] = [];
  const orderInvoices: OrderInvoice[] = [];
  for (let index = 0; index < openOrderIds.length; index += 100) {
    const chunk = openOrderIds.slice(index, index + 100);
    const [itemsResult, invoicesResult] = await Promise.all([
      fetchAllRows<PurchaseOrderItem>(async (from, to) => {
        const { data, error } = await supabase
          .from("procurement_purchase_order_items")
          .select("order_id, cost_center_service_id, total_amount, ordered_quantity, cancelled_quantity")
          .eq("company_id", companyId)
          .in("order_id", chunk)
          .order("id")
          .range(from, to);
        return { data: (data ?? []) as PurchaseOrderItem[], error };
      }),
      fetchAllRows<OrderInvoice>(async (from, to) => {
        const { data, error } = await supabase
          .from("finance_electronic_invoices")
          .select("order_id, invoice_total, status")
          .eq("company_id", companyId)
          .in("order_id", chunk)
          .order("id")
          .range(from, to);
        return { data: (data ?? []) as OrderInvoice[], error };
      }),
    ]);
    if (itemsResult.error?.message) errors.push(itemsResult.error.message);
    if (invoicesResult.error?.message) errors.push(invoicesResult.error.message);
    purchaseOrderItems.push(...itemsResult.data);
    orderInvoices.push(...invoicesResult.data);
  }

  for (const result of [budgetResult, budgetItemsResult, servicesResult, activitiesResult, progressResult, contractsResult, contractItemsResult, amendmentItemsResult, contractMeasurementsResult, measurementItemsResult, payablesResult, allocationsResult, settingsResult, manualInvoicesResult, purchaseOrdersResult]) {
    if (result.error?.message) errors.push(result.error.message);
  }

  const project = projectResult.data as Project | null;
  const budget = budgetResult.data as Budget | null;
  const budgetItems = budgetItemsResult.data;
  const services = servicesResult.data;
  const activities = activitiesResult.data;
  const progressMeasurements = progressResult.data;
  const assignedCosts = assignActivityCosts(activities, budgetItems);
  const serviceMetadata = new Map(services.map((service) => [service.id, service]));
  const developmentServiceIds = new Set(services.filter((service) => service.development_cost_category).map((service) => service.id));
  const budgetByService = new Map<string, number>();
  const materialBudgetByService = new Map<string, number>();
  let budgetWithoutService = 0;
  for (const item of budgetItems) {
    if (item.status !== "active") continue;
    if (!item.service_id) {
      budgetWithoutService += number(item.total_direct_cost);
      continue;
    }
    budgetByService.set(item.service_id, number(budgetByService.get(item.service_id)) + number(item.total_direct_cost));
    materialBudgetByService.set(item.service_id, number(materialBudgetByService.get(item.service_id)) + materialPartOfBudgetItem(item));
  }
  const serviceFinancialModes = new Map<string, ServiceFinancialMode>();
  const servicePlanGroups = new Map<string, string>();
  const serviceDistribution = new Map<string, { start: string | null; end: string | null }>();
  for (const setting of settingsResult.data) {
    if (setting.financial_mode === "fixed_term") {
      serviceFinancialModes.set(setting.service_id, "fixed_term");
      serviceDistribution.set(setting.service_id, { start: setting.distribution_start, end: setting.distribution_end });
      continue;
    }
    if (setting.financial_mode !== "payment_plan") continue;
    serviceFinancialModes.set(setting.service_id, "payment_plan");
    if (setting.plan_group?.trim()) servicePlanGroups.set(setting.service_id, setting.plan_group.trim());
  }
  const forecastServices: Array<{ id: string; code: string; name: string; budgetAmount: number; materialBudget?: number; financialMode?: ServiceFinancialMode; planGroup?: string | null; distributionStart?: string | null; distributionEnd?: string | null }> = [...budgetByService.entries()].map(([serviceId, budgetAmount]) => {
    const metadata = serviceMetadata.get(serviceId);
    return {
      id: serviceId,
      code: metadata?.code ?? "",
      name: metadata?.description ?? "Serviço",
      budgetAmount,
      materialBudget: materialBudgetByService.get(serviceId) ?? 0,
      financialMode: serviceFinancialModes.get(serviceId) ?? "schedule",
      planGroup: servicePlanGroups.get(serviceId) ?? null,
      distributionStart: serviceDistribution.get(serviceId)?.start ?? null,
      distributionEnd: serviceDistribution.get(serviceId)?.end ?? null,
    };
  });
  const allocationsByPayable = new Map<string, PayableAllocation[]>();
  for (const allocation of allocationsResult.data) {
    const rows = allocationsByPayable.get(allocation.payable_id) ?? [];
    rows.push(allocation);
    allocationsByPayable.set(allocation.payable_id, rows);
    // Serviço com gasto rateado mas fora do orçamento: aparece com o nome certo (orçamento zero).
    if (allocation.service_id && !developmentServiceIds.has(allocation.service_id) && !budgetByService.has(allocation.service_id) && !forecastServices.some((service) => service.id === allocation.service_id)) {
      const metadata = serviceMetadata.get(allocation.service_id);
      forecastServices.push({ id: allocation.service_id, code: metadata?.code ?? "", name: metadata?.description ?? "Serviço fora do orçamento", budgetAmount: 0 });
    }
  }
  if (budgetWithoutService > 0) {
    forecastServices.push({ id: BUDGET_WITHOUT_SERVICE_ID, code: "SEM-SERVIÇO", name: "Itens do orçamento sem serviço", budgetAmount: budgetWithoutService });
  }

  const latestByActivity = latestProgressByActivity(progressMeasurements);
  const forecastActivities = activities.map((activity) => {
    const latest = latestByActivity.get(activity.id);
    return {
      id: activity.id,
      serviceId: activity.service_id,
      plannedStart: activity.planned_start,
      plannedFinish: activity.planned_finish,
      currentStart: latest?.current_start ?? activity.planned_start,
      currentFinish: latest?.current_finish ?? activity.planned_finish,
      actualStart: latest?.actual_start ?? null,
      actualFinish: latest?.actual_finish ?? null,
      progressPercent: latest?.progress_percent ?? 0,
      assignedCost: assignedCosts.get(activity.id) ?? 0,
    };
  });

  const contractMeasurements = contractMeasurementsResult.data;
  const measurementByPayableId = new Map(contractMeasurements.filter((measurement) => measurement.payable_id).map((measurement) => [measurement.payable_id!, measurement]));
  const measurementBySourceId = new Map(contractMeasurements.map((measurement) => [`measurement:${measurement.id}`, measurement]));
  const itemsByMeasurement = new Map<string, ContractMeasurementItem[]>();
  for (const item of measurementItemsResult.data) {
    const rows = itemsByMeasurement.get(item.measurement_id) ?? [];
    rows.push(item);
    itemsByMeasurement.set(item.measurement_id, rows);
  }

  const amendmentsByContractItem = new Map<string, number>();
  for (const amendment of amendmentItemsResult.data) {
    const key = `${amendment.contract_id}:${amendment.contract_item_id}`;
    amendmentsByContractItem.set(key, number(amendmentsByContractItem.get(key)) + number(amendment.value_change));
  }
  const contractValueByContractService = new Map<string, number>();
  for (const item of contractItemsResult.data) {
    const key = `${item.contract_id}:${item.service_id}`;
    const value = number(item.total_value) + number(amendmentsByContractItem.get(`${item.contract_id}:${item.id}`));
    contractValueByContractService.set(key, number(contractValueByContractService.get(key)) + value);
  }

  const contractsById = new Map(contractsResult.data.map((contract) => [contract.id, contract]));
  const measurementsById = new Map(contractMeasurements.map(m => [m.id, m]));
  const manualInvoiceById = new Map(manualInvoicesResult.data.map((invoice) => [invoice.id, invoice]));
  const payableKind = (payable: Payable, measurement: ContractMeasurement | null): SourceKind => {
    if (measurement) return "contract";
    const [prefix, invoiceId] = String(payable.source_id ?? "").split(":");
    if (prefix === "nfe") return "material";
    if (prefix === "manual_invoice") {
      const invoice = manualInvoiceById.get(invoiceId);
      if (invoice?.contract_id || invoice?.document_type === "service_invoice") return "contract";
      if (invoice?.document_type === "transport") return "material";
    }
    return "unclassified";
  };

  let paymentHistory = new Map<string, FinancialPaymentEvent[]>();
  try {
    paymentHistory = await loadTitlePaymentHistory({supabase,companyId,projectId,titleKind:"payable",titleIds:payablesResult.data.map(row => row.id)});
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "Histórico financeiro indisponível.");
  }
  // Uma consulta incompleta compromete o conjunto. Já um título com
  // histórico inconsistente afeta somente o serviço ao qual foi apropriado.
  const incompleteData = errors.length > 0;
  const incompleteServices = new Set<string>();
  const actualPayments: AllocatedFinancialSource[] = [];
  const openPayables: AllocatedFinancialSource[] = [];
  const importedReviews = importedEstimateReview(manualInvoicesResult.data);
  const contractPayables = new Set<string>();
  for (const payable of payablesResult.data) {
    const history = paymentHistory.get(`payable:${payable.id}`) ?? [];
    // O legado pode manter paid_amount em duplicatas já canceladas. Sem
    // eventos financeiros não há fluxo. Havendo eventos, valide-os normalmente.
    if (payable.status === "cancelled" && !history.length) continue;
    const measurement = measurementFromPayable(payable, measurementByPayableId, measurementBySourceId);
    // A medição direta prevalece sobre o vínculo indireto pela nota. Nos
    // dois caminhos o histórico do título continua sendo a única fonte de caixa.
    const invoiceContract = measurement ? null : manualContractForTitle(
      payable, manualInvoiceById, measurementsById, contractsById,
    );
    if (measurement) contractPayables.add(payable.id);
    const kind = invoiceContract ? "contract" : payableKind(payable, measurement);
    const timeline = titleFinancialTimeline(payable, history);
    if (!timeline.history_complete || !timeline.history_dates_complete) {
      errors.push(`Histórico por data pendente no título ${payable.id}.`);
      const affected = measurement ? itemsByMeasurement.get(measurement.id) : allocationsByPayable.get(payable.id);
      for (const item of affected ?? []) if (item.service_id) incompleteServices.add(item.service_id);
    }
    for (const event of timeline.entries) {
      const allocated = allocatePayable(payable,event.amount,measurement,itemsByMeasurement,allocationsByPayable,developmentServiceIds);
      if (invoiceContract) {
        for (const part of allocated) {
          if (part.serviceId && contractValueByContractService.has(`${invoiceContract}:${part.serviceId}`)) {
            part.contractId = invoiceContract;
            contractPayables.add(payable.id);
          }
        }
      }
      if (event.situation === "realized") actualPayments.push(...allocated.map(source => ({...source,kind,id:`${source.id}:${event.id}`,paidAt:event.date})));
      else {
        importedReviews.add(payable, allocated.reduce((sum, part) => sum + part.amount, 0));
        openPayables.push(...allocated.map(source => ({...source,kind,dueDate:event.date})));
      }
    }
  }

  const approvedGrossByContractService = new Map<string, number>();
  const validMeasurementIds = new Set(contractMeasurements.map((measurement) => measurement.id));
  for (const item of measurementItemsResult.data) {
    if (!validMeasurementIds.has(item.measurement_id)) continue;
    const key = `${item.contract_id}:${item.service_id}`;
    approvedGrossByContractService.set(key, number(approvedGrossByContractService.get(key)) + number(item.current_amount));
  }

  const actualByContractService = sumByContractService(actualPayments);
  const openByContractService = sumByContractService(openPayables);
  const commitments: Array<{ id: string; kind: "contract" | "purchase_order"; serviceId: string | null; amount: number; paymentDays?: number; dueDate?: string; fallbackDate?: string }> = [];
  for (const [key, contractValue] of contractValueByContractService.entries()) {
    const separator = key.indexOf(":");
    const contractId = key.slice(0, separator);
    const serviceId = key.slice(separator + 1);
    const contract = contractsById.get(contractId);
    if (!contract) continue;
    const approvedGross = number(approvedGrossByContractService.get(key));
    const actual = number(actualByContractService.get(key));
    const open = number(openByContractService.get(key));
    const { unbilled, approvedResidual } = contractRemainder(contractValue, approvedGross, actual, open);
    if (unbilled > 0) {
      commitments.push({
        id: `${contractId}:${serviceId}:unbilled`,
        kind: "contract",
        serviceId,
        amount: unbilled,
        paymentDays: contract.payment_days,
        fallbackDate: contract.end_date,
      });
    }
    if (approvedResidual > 0) {
      commitments.push({
        id: `${contractId}:${serviceId}:retained-or-deducted`,
        kind: "contract",
        serviceId,
        amount: approvedResidual,
        dueDate: addDays(contract.end_date, contract.payment_days),
      });
    }
  }

  // Pedidos de compra emitidos e ainda sem nota: comprometido na data do pedido + 30 dias,
  // rateado pelos serviços dos itens (regras em purchase-orders.mjs).
  const purchaseOrderResult = buildPurchaseOrderCommitments({
    orders: purchaseOrdersResult.data.map((order) => {
      const supplier = Array.isArray(order.suppliers) ? order.suppliers[0] : order.suppliers;
      return {
        id: order.id,
        orderNumber: order.order_number,
        supplierId: order.supplier_id,
        supplierName: supplier?.trade_name || supplier?.legal_name || null,
        issueDate: order.issue_date,
        createdAt: order.created_at,
        totalAmount: number(order.total_amount),
        invoicedAmount: number(order.invoiced_amount),
        imported: Boolean(order.source_system),
      };
    }),
    items: purchaseOrderItems.map((item) => ({
      orderId: item.order_id,
      serviceId: item.cost_center_service_id,
      totalAmount: number(item.total_amount),
      orderedQuantity: number(item.ordered_quantity),
      cancelledQuantity: number(item.cancelled_quantity),
    })),
    linkedInvoices: orderInvoices
      .filter((invoice) => !["cancelled", "rejected"].includes(invoice.status))
      .map((invoice) => ({ orderId: invoice.order_id, amount: number(invoice.invoice_total) })),
    supplierPayables: payablesResult.data
      .filter((payable) => payable.supplier_id && payable.status !== "cancelled" && !contractPayables.has(payable.id))
      .map((payable) => ({ supplierId: payable.supplier_id!, createdAt: payable.created_at, amount: number(payable.adjusted_amount) || number(payable.amount) })),
    excludedServiceIds: developmentServiceIds,
    asOfDate,
    paymentDays: PURCHASE_ORDER_PAYMENT_DAYS,
  });
  for (const serviceId of purchaseOrderResult.serviceIds) {
    if (forecastServices.some((service) => service.id === serviceId)) continue;
    const metadata = serviceMetadata.get(serviceId);
    forecastServices.push({ id: serviceId, code: metadata?.code ?? "", name: metadata?.description ?? "Serviço fora do orçamento", budgetAmount: 0 });
  }
  commitments.push(...purchaseOrderResult.commitments);
  const openPurchaseOrders: OpenPurchaseOrder[] = purchaseOrderResult.openOrders;

  const input = {
    incompleteData,
    incompleteServices,
    asOfDate,
    defaultPaymentDays: number(project?.forecast_default_payment_days ?? 30),
    workOnSaturday: baseline.work_on_saturday,
    services: forecastServices,
    activities: forecastActivities,
    actualPayments: actualPayments.map((source) => ({ id: source.id, kind: source.kind, serviceId: source.serviceId, amount: source.amount, paidAt: source.paidAt! })),
    openPayables: openPayables.map((source) => ({ id: source.id, kind: source.kind, serviceId: source.serviceId, amount: source.amount, dueDate: source.dueDate! })),
    commitments,
  };
  const forecast = buildUnifiedForecast(input);
  // Mesmo orçamento, títulos, medições e regras nos dois cenários. Só as datas variam.
  const scenario = scenarioDates?.size ? buildUnifiedForecast({
    ...input,
    activities: forecastActivities.map(activity => {
      const next = scenarioDates.get(activity.id);
      if (!next) return activity;
      return { ...activity, currentStart: next.plannedStart, currentFinish: next.plannedFinish };
    }),
  }) : undefined;

  return {
    scenario,
    project,
    baseline,
    baselines,
    budget,
    budgetItems,
    services,
    activities,
    progressMeasurements,
    assignedCosts,
    serviceFinancialModes,
    openPurchaseOrders,
    importedReviews: importedReviews.rows(),
    forecast,
    errors,
  };
}
