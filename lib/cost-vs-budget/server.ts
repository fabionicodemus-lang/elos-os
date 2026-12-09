import { allocateTitleValues } from "./allocated-title-values.mjs";
import { documentCoverage } from "./document-coverage.mjs";
import { titleFinancialValues } from "../finance/title-balances.mjs";
import { loadNativeMeasurementTitles } from "./native-measurement-titles";
import { fetchAllRows } from "@/lib/supabase-pagination";

const UNALLOCATED_COST_ID = "__unallocated_cost__";
const BUDGET_WITHOUT_SERVICE_ID = "__budget_without_service__";

type SupabaseClientLike = Awaited<
  ReturnType<(typeof import("@/lib/workspace"))["requireCompanyPermission"]>
>["supabase"];

type Project = {
  id: string;
  code: string | null;
  name: string;
};

export type CostVsBudgetBudget = {
  id: string;
  code: string;
  name: string;
  version: string;
  status: "draft" | "in_progress" | "review" | "approved" | "archived";
  is_base: boolean;
  updated_at: string;
};

type BudgetItem = {
  id: string;
  service_id: string | null;
  code: string | null;
  description: string;
  total_direct_cost: number;
};

type Service = {
  id: string;
  code: string;
  description: string;
  development_cost_category: string | null;
};

type InventoryMovement = {
  cost_center_service_id: string | null;
  cost_center_code: string | null;
  cost_center_name: string | null;
  movement_type:
    | "receipt"
    | "adjustment_in"
    | "issue"
    | "adjustment_out"
    | "return_to_stock"
    | "return_to_supplier";
  total_value: number;
};

type InventoryBalance = {
  total_value: number;
};

type PurchaseOrder = {
  id: string;
  status: "confirmed" | "partially_received" | "received" | "closed";
  source_system: string | null;
  source_id: string | null;
};

type PurchaseOrderItem = {
  order_id: string;
  cost_center_service_id: string | null;
  cost_center_code: string | null;
  cost_center_name: string | null;
  ordered_quantity: number;
  cancelled_quantity: number;
  delivered_unit_cost: number;
  total_amount: number;
};

type ContractMeasurement = {
  id: string;
  payable_id: string | null;
  status: "approved" | "invoiced" | "paid";
};

type ContractMeasurementItem = {
  measurement_id: string;
  service_id: string;
  service_code: string;
  service_name: string;
  current_amount: number;
};

type ManualInvoice = {
  id: string;
  status: "approved";
  measurement_id: string | null;
  material_receipt_id: string | null;
};

type ManualInvoiceItem = {
  invoice_id: string;
  service_id: string;
  service_code: string;
  service_name: string;
  total_amount: number;
};

type ElectronicInvoice = {
  id: string;
  order_id: string | null;
  status: "approved";
};

type ElectronicInvoiceItem = {
  invoice_id: string;
  cost_center_service_id: string | null;
  description: string;
  total_amount: number;
  order_item_id: string | null;
  receipt_item_id: string | null;
};

type Payable = {
  id: string;
  status: "open" | "paid" | "cancelled";
  source_id: string | null;
  amount: number;
  adjusted_amount: number | null;
  paid_amount: number | null;
};

type PayableCostAllocation = {
  payable_id: string;
  service_id: string | null;
  budget_item_id: string | null;
  wbs_code_snapshot: string | null;
  service_name_snapshot: string | null;
  allocation_amount: number;
  evidence: unknown;
};

type WorkingRow = {
  id: string;
  serviceId: string | null;
  code: string;
  name: string;
  budgetAmount: number;
  materialCost: number;
  serviceCost: number;
  directCost: number;
  purchaseOrderCost: number;
  coveredPurchaseOrderCost: number;
  payablePaidCost: number;
  payableOpenCost: number;
  /** Material que entrou no estoque da obra para este serviço e ainda não foi aplicado. */
  stockValue: number;
};

export type CostVsBudgetStatus =
  | "ok"
  | "attention"
  | "over"
  | "no_budget"
  | "unallocated";

export type CostVsBudgetRow = WorkingRow & {
  allocatedCost: number;
  /** Tudo o que compõe o custo previsto e ainda não foi pago (custo previsto − títulos pagos). */
  unpaidCost: number;
  openCommitment: number;
  forecastCost: number;
  balance: number;
  consumptionPercent: number;
  status: CostVsBudgetStatus;
};

export type CostVsBudgetTotals = {
  budget: number;
  allocated: number;
  committed: number;
  forecast: number;
  unallocated: number;
  recognized: number;
  balance: number;
  consumptionPercent: number;
  overBudgetCount: number;
  attentionCount: number;
  withoutBudgetCount: number;
  budgetWithoutService: number;
  payableAllocated: number;
  payablePaid: number;
  payableOpen: number;
  payableUnallocated: number;
  /** Títulos pagos dos centros de custo comparáveis. */
  paid: number;
  /** Custo previsto ainda não pago (previsto − pago). */
  unpaid: number;
  /** Valor total em estoque na obra (saldo do almoxarifado). */
  stockOnHand: number;
  /** Parte do estoque que não pôde ser ligada a um serviço. */
  stockWithoutService: number;
};

export type CostVsBudgetContext = {
  project: Project | null;
  budgets: CostVsBudgetBudget[];
  budget: CostVsBudgetBudget | null;
  rows: CostVsBudgetRow[];
  totals: CostVsBudgetTotals;
  errors: string[];
};

function number(value: number | string | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function activeOrderItemValue(item: PurchaseOrderItem) {
  const orderedQuantity = Math.max(0, number(item.ordered_quantity));
  const cancelledQuantity = Math.min(
    orderedQuantity,
    Math.max(0, number(item.cancelled_quantity)),
  );
  const activeQuantity = Math.max(0, orderedQuantity - cancelledQuantity);
  const totalAmount = Math.max(0, number(item.total_amount));
  if (orderedQuantity > 0 && totalAmount > 0)
    return (totalAmount * activeQuantity) / orderedQuantity;
  return activeQuantity * Math.max(0, number(item.delivered_unit_cost));
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nativeOrderSourceIds(evidence: unknown) {
  const nativeEvidence = object(object(evidence).nativeEvidence);
  const values = [
    ...(Array.isArray(nativeEvidence.purchaseIds)
      ? nativeEvidence.purchaseIds
      : []),
    ...(Array.isArray(nativeEvidence.orderSourceIds)
      ? nativeEvidence.orderSourceIds
      : []),
  ];
  return [
    ...new Set(values.map((value) => String(value).trim()).filter(Boolean)),
  ];
}

function emptyTotals(): CostVsBudgetTotals {
  return {
    budget: 0,
    allocated: 0,
    committed: 0,
    forecast: 0,
    unallocated: 0,
    recognized: 0,
    balance: 0,
    consumptionPercent: 0,
    overBudgetCount: 0,
    attentionCount: 0,
    withoutBudgetCount: 0,
    budgetWithoutService: 0,
    payableAllocated: 0,
    payablePaid: 0,
    payableOpen: 0,
    payableUnallocated: 0,
    paid: 0,
    unpaid: 0,
    stockOnHand: 0,
    stockWithoutService: 0,
  };
}

function classifyRow(
  row: WorkingRow,
  forecastCost: number,
): CostVsBudgetStatus {
  if (row.id === UNALLOCATED_COST_ID || row.id === BUDGET_WITHOUT_SERVICE_ID)
    return "unallocated";
  if (row.budgetAmount <= 0 && forecastCost > 0.01) return "no_budget";
  if (forecastCost > row.budgetAmount + 0.01) return "over";
  if (row.budgetAmount > 0 && forecastCost / row.budgetAmount >= 0.9)
    return "attention";
  return "ok";
}

export async function loadCostVsBudget({
  supabase,
  companyId,
  projectId,
  budgetId,
}: {
  supabase: SupabaseClientLike;
  companyId: string;
  projectId: string | null;
  budgetId?: string | null;
}): Promise<CostVsBudgetContext> {
  if (!projectId) {
    return {
      project: null,
      budgets: [],
      budget: null,
      rows: [],
      totals: emptyTotals(),
      errors: [],
    };
  }

  const [projectResult, budgetsResult, servicesResult] = await Promise.all([
    supabase
      .from("projects")
      .select("id, code, name")
      .eq("company_id", companyId)
      .eq("id", projectId)
      .maybeSingle(),
    fetchAllRows<CostVsBudgetBudget>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_budgets")
        .select("id, code, name, version, status, is_base, updated_at")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .neq("status", "archived")
        .order("updated_at", { ascending: false })
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as CostVsBudgetBudget[], error };
    }),
    fetchAllRows<Service>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_services")
        .select("id, code, description, development_cost_category")
        .eq("company_id", companyId)
        .order("code")
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as Service[], error };
    }),
  ]);

  const budgets = budgetsResult.data;
  const budget =
    budgets.find((item) => item.id === budgetId) ??
    budgets.find((item) => item.is_base) ??
    budgets.find((item) => item.status === "approved") ??
    budgets[0] ??
    null;
  const initialErrors = [
    projectResult.error?.message,
    budgetsResult.error?.message,
    servicesResult.error?.message,
  ].filter(Boolean) as string[];

  if (!budget) {
    return {
      project: projectResult.data as Project | null,
      budgets,
      budget: null,
      rows: [],
      totals: emptyTotals(),
      errors: initialErrors,
    };
  }

  const [
    budgetItemsResult,
    movementsResult,
    purchaseOrdersResult,
    purchaseOrderItemsResult,
    measurementsResult,
    measurementItemsResult,
    manualInvoicesResult,
    manualInvoiceItemsResult,
    electronicInvoicesResult,
    electronicInvoiceItemsResult,
    payablesResult,
    payableAllocationsResult,
    inventoryBalancesResult,
    manualLinks,
    electronicLinks,
    taxLinks,
    receipts,
  ] = await Promise.all([
    fetchAllRows<BudgetItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_budget_items")
        .select("id, service_id, code, description, total_direct_cost")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .eq("budget_id", budget.id)
        .eq("status", "active")
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as BudgetItem[], error };
    }),
    fetchAllRows<InventoryMovement>(async (from, to) => {
      const { data, error } = await supabase
        .from("procurement_inventory_movements")
        .select(
          "cost_center_service_id, cost_center_code, cost_center_name, movement_type, total_value",
        )
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .in("movement_type", [
          "receipt",
          "adjustment_in",
          "issue",
          "adjustment_out",
          "return_to_stock",
          "return_to_supplier",
        ])
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as InventoryMovement[], error };
    }),
    fetchAllRows<PurchaseOrder>(async (from, to) => {
      const { data, error } = await supabase
        .from("procurement_purchase_orders")
        .select("id, status, source_system, source_id")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .in("status", ["confirmed", "partially_received", "received", "closed"])
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as PurchaseOrder[], error };
    }),
    fetchAllRows<PurchaseOrderItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("procurement_purchase_order_items")
        .select(
          "order_id, cost_center_service_id, cost_center_code, cost_center_name, ordered_quantity, cancelled_quantity, delivered_unit_cost, total_amount",
        )
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as PurchaseOrderItem[], error };
    }),
    fetchAllRows<ContractMeasurement>(async (from, to) => {
      const { data, error } = await supabase
        .from("execution_contract_measurements")
        .select("id, status, payable_id")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .in("status", ["approved", "invoiced", "paid"])
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as ContractMeasurement[], error };
    }),
    fetchAllRows<ContractMeasurementItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("execution_contract_measurement_items")
        .select(
          "measurement_id, service_id, service_code, service_name, current_amount",
        )
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as ContractMeasurementItem[], error };
    }),
    fetchAllRows<ManualInvoice>(async (from, to) => {
      const { data, error } = await supabase
        .from("finance_manual_invoices")
        .select("id, status, measurement_id, material_receipt_id")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .eq("status", "approved")
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as ManualInvoice[], error };
    }),
    fetchAllRows<ManualInvoiceItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("finance_manual_invoice_items")
        .select(
          "invoice_id, service_id, service_code, service_name, total_amount",
        )
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as ManualInvoiceItem[], error };
    }),
    fetchAllRows<ElectronicInvoice>(async (from, to) => {
      const { data, error } = await supabase
        .from("finance_electronic_invoices")
        .select("id, status, order_id")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .eq("status", "approved")
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as ElectronicInvoice[], error };
    }),
    fetchAllRows<ElectronicInvoiceItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("finance_electronic_invoice_items")
        .select(
          "invoice_id, cost_center_service_id, description, total_amount, order_item_id, receipt_item_id",
        )
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as ElectronicInvoiceItem[], error };
    }),
    fetchAllRows<Payable>(async (from, to) => {
      const { data, error } = await supabase
        .from("payables")
        .select("id, status, source_id, amount, adjusted_amount, paid_amount")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as Payable[], error };
    }),
    fetchAllRows<PayableCostAllocation>(async (from, to) => {
      const { data, error } = await supabase
        .from("payable_cost_allocations")
        .select(
          "payable_id, service_id, budget_item_id, wbs_code_snapshot, service_name_snapshot, allocation_amount, evidence",
        )
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as PayableCostAllocation[], error };
    }),
    fetchAllRows<InventoryBalance>(async (from, to) => {
      const { data, error } = await supabase
        .from("procurement_inventory_balances")
        .select("id, total_value")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .gt("quantity_on_hand", 0)
        .order("id")
        .range(from, to);
      return { data: (data ?? []) as InventoryBalance[], error };
    }),
    ...(
      [
        ["finance_manual_invoice_installments", "id,invoice_id,payable_id"],
        ["finance_electronic_invoice_installments", "id,invoice_id,payable_id"],
        ["finance_tax_obligations", "id,manual_invoice_id,payable_id"],
        ["procurement_material_receipts", "id,order_id"],
      ] as const
    ).map(([table, columns]) =>
      fetchAllRows<{
        id: string;
        invoice_id?: string;
        manual_invoice_id?: string;
        payable_id?: string | null;
        order_id?: string | null;
      }>(async (from, to) => {
        const { data, error } = await supabase
          .from(table)
          .select(columns)
          .eq("company_id", companyId)
          .eq("project_id", projectId)
          .order("id")
          .range(from, to);
        return {
          data: (data ?? []) as unknown as {
            id: string;
            invoice_id?: string;
            manual_invoice_id?: string;
            payable_id?: string | null;
            order_id?: string | null;
          }[],
          error,
        };
      }),
    ),
  ]);

  const errors = [
    ...initialErrors,
    manualLinks.error?.message,
    electronicLinks.error?.message,
    taxLinks.error?.message,
    receipts.error?.message,
    budgetItemsResult.error?.message,
    movementsResult.error?.message,
    purchaseOrdersResult.error?.message,
    purchaseOrderItemsResult.error?.message,
    measurementsResult.error?.message,
    measurementItemsResult.error?.message,
    manualInvoicesResult.error?.message,
    manualInvoiceItemsResult.error?.message,
    electronicInvoicesResult.error?.message,
    electronicInvoiceItemsResult.error?.message,
    payablesResult.error?.message,
    payableAllocationsResult.error?.message,
    inventoryBalancesResult.error?.message,
  ].filter(Boolean) as string[];

  const serviceById = new Map(
    servicesResult.data.map((service) => [service.id, service]),
  );
  // Centros de incorporação (terreno, outorga, projetos, comissões...) são controlados no Resultado da incorporação.
  const developmentServiceIds = new Set(
    servicesResult.data
      .filter((service) => service.development_cost_category)
      .map((service) => service.id),
  );
  const rows = new Map<string, WorkingRow>();

  const ensureRow = (
    id: string,
    serviceId: string | null,
    fallbackCode: string,
    fallbackName: string,
  ) => {
    const current = rows.get(id);
    if (current) return current;
    const service = serviceId ? serviceById.get(serviceId) : null;
    const next: WorkingRow = {
      id,
      serviceId,
      code: service?.code || fallbackCode || "—",
      name:
        service?.description ||
        fallbackName ||
        "Centro de custo não identificado",
      budgetAmount: 0,
      materialCost: 0,
      serviceCost: 0,
      directCost: 0,
      purchaseOrderCost: 0,
      coveredPurchaseOrderCost: 0,
      payablePaidCost: 0,
      payableOpenCost: 0,
      stockValue: 0,
    };
    rows.set(id, next);
    return next;
  };

  for (const item of budgetItemsResult.data) {
    const id = item.service_id ?? BUDGET_WITHOUT_SERVICE_ID;
    const row = ensureRow(
      id,
      item.service_id,
      item.service_id ? (item.code ?? "—") : "SEM-CENTRO",
      item.service_id
        ? item.description
        : "Itens do orçamento sem serviço vinculado",
    );
    row.budgetAmount += number(item.total_direct_cost);
  }

  for (const movement of movementsResult.data) {
    const id = movement.cost_center_service_id ?? UNALLOCATED_COST_ID;
    const row = ensureRow(
      id,
      movement.cost_center_service_id,
      movement.cost_center_code ?? "SEM-APROPRIAÇÃO",
      movement.cost_center_name ?? "Materiais consumidos sem centro de custo",
    );
    const value = number(movement.total_value);
    // Consumo: saídas para a obra (devolução ao estoque estorna o consumo).
    if (
      movement.movement_type === "issue" ||
      movement.movement_type === "adjustment_out"
    )
      row.materialCost += value;
    if (movement.movement_type === "return_to_stock") row.materialCost -= value;
    // Estoque do serviço: entradas menos saídas com o mesmo centro de custo.
    if (
      ["receipt", "adjustment_in", "return_to_stock"].includes(
        movement.movement_type,
      )
    )
      row.stockValue += value;
    else row.stockValue -= value;
  }

  const activePurchaseOrderIds = new Set(
    purchaseOrdersResult.data.map((order) => order.id),
  );
  const activePurchaseOrderBySource = new Map(
    purchaseOrdersResult.data
      .filter((order) => order.source_id)
      .map((order) => [order.source_id!, order.id]),
  );
  const payableById = new Map(
    payablesResult.data.map((payable) => [payable.id, payable]),
  );
  const budgetItemById = new Map(
    budgetItemsResult.data.map((item) => [item.id, item]),
  );
  const coveredAmountByOrder = new Map<string, number>();

  const allocationsByPayable = new Map<string, PayableCostAllocation[]>();
  for (const a of payableAllocationsResult.data)
    allocationsByPayable.set(a.payable_id, [
      ...(allocationsByPayable.get(a.payable_id) ?? []),
      a,
    ]);
  const financialAmounts = new Map<
    PayableCostAllocation,
    { principal: number; paid: number; open: number }
  >();
  let unallocatedFinancial = 0;
  for (const payable of payableById.values()) {
    const allocated = allocationsByPayable.get(payable.id) ?? [];
    const values = allocateTitleValues(payable, allocated);
    values.rows.forEach((v, i) => financialAmounts.set(allocated[i], v));
    unallocatedFinancial += values.unallocated;
  }
  const financialRows: {
    payableId: string;
    serviceId: string | null;
    principal: number;
  }[] = [];
  for (const allocation of payableAllocationsResult.data) {
    const payable = payableById.get(allocation.payable_id);
    if (!payable) continue;
    const budgetItem = allocation.budget_item_id
      ? budgetItemById.get(allocation.budget_item_id)
      : null;
    const serviceId = allocation.service_id ?? budgetItem?.service_id ?? null;
    const id = serviceId ?? UNALLOCATED_COST_ID;
    const row = ensureRow(
      id,
      serviceId,
      allocation.wbs_code_snapshot ?? "SEM-APROPRIAÇÃO",
      allocation.service_name_snapshot ??
        "Título financeiro sem serviço identificado",
    );
    const values = financialAmounts.get(allocation);
    if (!values || (!values.paid && !values.open)) continue;
    const amount = values.principal;
    row.payablePaidCost += values.paid;
    row.payableOpenCost += values.open;
    financialRows.push({ payableId: payable.id, serviceId, principal: amount });
  }

  const approvedMeasurementIds = new Set(
    measurementsResult.data.map((measurement) => measurement.id),
  );
  for (const item of measurementItemsResult.data) {
    if (!approvedMeasurementIds.has(item.measurement_id)) continue;
    const row = ensureRow(
      item.service_id,
      item.service_id,
      item.service_code,
      item.service_name,
    );
    row.serviceCost += number(item.current_amount);
  }

  const approvedDirectManualInvoices = new Set(
    manualInvoicesResult.data
      .filter((invoice) => !invoice.measurement_id)
      .map((invoice) => invoice.id),
  );
  for (const item of manualInvoiceItemsResult.data) {
    if (!approvedDirectManualInvoices.has(item.invoice_id)) continue;
    const row = ensureRow(
      item.service_id,
      item.service_id,
      item.service_code,
      item.service_name,
    );
    row.directCost += number(item.total_amount);
  }

  const approvedElectronicInvoiceIds = new Set(
    electronicInvoicesResult.data.map((invoice) => invoice.id),
  );
  for (const item of electronicInvoiceItemsResult.data) {
    if (!approvedElectronicInvoiceIds.has(item.invoice_id)) continue;
    if (item.order_item_id || item.receipt_item_id) continue;
    const id = item.cost_center_service_id ?? UNALLOCATED_COST_ID;
    const row = ensureRow(
      id,
      item.cost_center_service_id,
      item.cost_center_service_id ? "—" : "SEM-APROPRIAÇÃO",
      item.cost_center_service_id
        ? item.description
        : "Notas diretas sem centro de custo",
    );
    row.directCost += number(item.total_amount);
  }

  const native = await loadNativeMeasurementTitles(
    supabase,
    companyId,
    projectId,
  );
  errors.push(...native.errors);
  const fallbackTitleIds = new Set<string>();
  for (const allocation of native.allocations) {
    if (allocationsByPayable.has(allocation.title.id)) continue;
    const row = ensureRow(
      allocation.serviceId,
      allocation.serviceId,
      allocation.code,
      allocation.name,
    );
    row.payablePaidCost += allocation.title.paidAllocatedAmount;
    row.payableOpenCost += allocation.title.openAllocatedAmount;
    const payable = payableById.get(allocation.title.id);
    const values = payable ? titleFinancialValues(payable) : null;
    const share =
      values && values.paid + values.remaining > 0
        ? allocation.title.allocatedAmount / (values.paid + values.remaining)
        : 0;
    financialRows.push({
      payableId: allocation.title.id,
      serviceId: allocation.serviceId,
      principal: share * (values?.original ?? 0),
    });
    fallbackTitleIds.add(allocation.title.id);
  }
  for (const id of fallbackTitleIds) {
    const p = payableById.get(id);
    if (p) {
      const v = titleFinancialValues(p);
      unallocatedFinancial -= v.paid + v.remaining;
    }
  }

  const measurementPayables = new Map(
    measurementsResult.data.map((m) => [
      m.id,
      new Set(m.payable_id ? [m.payable_id] : []),
    ]),
  );
  const manualPayables = new Map(
    manualInvoicesResult.data.map((i) => [i.id, new Set<string>()]),
  );
  const electronicPayables = new Map(
    electronicInvoicesResult.data.map((i) => [i.id, new Set<string>()]),
  );
  for (const link of manualLinks.data)
    if (link.invoice_id && link.payable_id)
      manualPayables.get(link.invoice_id)?.add(link.payable_id);
  for (const link of taxLinks.data)
    if (link.manual_invoice_id && link.payable_id)
      manualPayables.get(link.manual_invoice_id)?.add(link.payable_id);
  for (const link of electronicLinks.data)
    if (link.invoice_id && link.payable_id)
      electronicPayables.get(link.invoice_id)?.add(link.payable_id);
  for (const invoice of manualInvoicesResult.data)
    if (invoice.measurement_id)
      for (const id of manualPayables.get(invoice.id) ?? [])
        measurementPayables.get(invoice.measurement_id)?.add(id);
  const documents = [
    ...measurementsResult.data.map((m) => ({
      payableIds: [...(measurementPayables.get(m.id) ?? [])],
      items: measurementItemsResult.data
        .filter((i) => i.measurement_id === m.id)
        .map((i) => ({ serviceId: i.service_id, amount: i.current_amount })),
    })),
    ...manualInvoicesResult.data
      .filter((i) => !i.measurement_id)
      .map((m) => ({
        payableIds: [...(manualPayables.get(m.id) ?? [])],
        items: manualInvoiceItemsResult.data
          .filter((i) => i.invoice_id === m.id)
          .map((i) => ({ serviceId: i.service_id, amount: i.total_amount })),
      })),
    ...electronicInvoicesResult.data.map((m) => ({
      payableIds: [...(electronicPayables.get(m.id) ?? [])],
      items: electronicInvoiceItemsResult.data
        .filter(
          (i) =>
            i.invoice_id === m.id && !i.order_item_id && !i.receipt_item_id,
        )
        .map((i) => ({
          serviceId: i.cost_center_service_id,
          amount: i.total_amount,
        })),
    })),
  ];
  const coveredOperations = documentCoverage(documents, financialRows);
  // The same payable can be linked via both evidence and invoice: keep one cover per order.
  const orderTitleIds = new Map<string, Set<string>>();
  const linkOrder = (
    orderId: string | null | undefined,
    ids: Iterable<string>,
  ) => {
    if (!orderId) return;
    const set = orderTitleIds.get(orderId) ?? new Set<string>();
    for (const id of ids) set.add(id);
    orderTitleIds.set(orderId, set);
  };
  for (const invoice of electronicInvoicesResult.data)
    linkOrder(invoice.order_id, electronicPayables.get(invoice.id) ?? []);
  const receiptOrders = new Map(receipts.data.map((r) => [r.id, r.order_id]));
  for (const invoice of manualInvoicesResult.data)
    linkOrder(
      receiptOrders.get(invoice.material_receipt_id ?? ""),
      manualPayables.get(invoice.id) ?? [],
    );
  for (const allocation of payableAllocationsResult.data) {
    const ids = nativeOrderSourceIds(allocation.evidence)
      .map((id) => activePurchaseOrderBySource.get(id))
      .filter((id): id is string => Boolean(id));
    if (ids.length === 1) linkOrder(ids[0], [allocation.payable_id]);
  }
  for (const [orderId, ids] of orderTitleIds)
    coveredAmountByOrder.set(
      orderId,
      financialRows
        .filter((r) => ids.has(r.payableId))
        .reduce((sum, r) => sum + r.principal, 0),
    );

  const purchaseOrderItemsByOrder = new Map<string, PurchaseOrderItem[]>();
  for (const item of purchaseOrderItemsResult.data) {
    if (!activePurchaseOrderIds.has(item.order_id)) continue;
    purchaseOrderItemsByOrder.set(item.order_id, [
      ...(purchaseOrderItemsByOrder.get(item.order_id) ?? []),
      item,
    ]);
  }
  for (const [orderId, items] of purchaseOrderItemsByOrder) {
    const orderTotal = items.reduce(
      (sum, item) => sum + activeOrderItemValue(item),
      0,
    );
    const coveredRatio =
      orderTotal > 0
        ? Math.min(
            1,
            Math.max(0, coveredAmountByOrder.get(orderId) ?? 0) / orderTotal,
          )
        : 0;
    for (const item of items) {
      const id = item.cost_center_service_id ?? UNALLOCATED_COST_ID;
      const row = ensureRow(
        id,
        item.cost_center_service_id,
        item.cost_center_code ?? "SEM-APROPRIAÇÃO",
        item.cost_center_name ?? "Pedidos de compra sem centro de custo",
      );
      const itemValue = activeOrderItemValue(item);
      row.purchaseOrderCost += itemValue;
      row.coveredPurchaseOrderCost += itemValue * coveredRatio;
    }
  }

  const statusOrder: Record<CostVsBudgetStatus, number> = {
    over: 0,
    no_budget: 1,
    attention: 2,
    unallocated: 3,
    ok: 4,
  };

  const resultRows = [...rows.values()]
    .map<CostVsBudgetRow>((row) => {
      const allocatedCost =
        row.materialCost +
        Math.max(
          0,
          row.serviceCost +
            row.directCost -
            (coveredOperations.get(row.serviceId) ?? 0),
        ) +
        row.payablePaidCost;
      const residualPurchaseOrder = Math.max(
        0,
        row.purchaseOrderCost -
          row.coveredPurchaseOrderCost -
          Math.max(0, row.materialCost),
      );
      const openCommitment = row.payableOpenCost + residualPurchaseOrder;
      const forecastCost = allocatedCost + openCommitment;
      const balance = row.budgetAmount - forecastCost;
      const unpaidCost = forecastCost - row.payablePaidCost;
      const consumptionPercent =
        row.budgetAmount > 0
          ? (forecastCost / row.budgetAmount) * 100
          : forecastCost > 0
            ? 100
            : 0;
      return {
        ...row,
        stockValue: Math.max(0, row.stockValue),
        allocatedCost,
        unpaidCost,
        openCommitment,
        forecastCost,
        balance,
        consumptionPercent,
        status: classifyRow(row, forecastCost),
      };
    })
    .filter(
      (row) => !(row.serviceId && developmentServiceIds.has(row.serviceId)),
    )
    .filter(
      (row) =>
        Math.abs(row.budgetAmount) > 0.01 || Math.abs(row.forecastCost) > 0.01,
    )
    .sort(
      (a, b) =>
        statusOrder[a.status] - statusOrder[b.status] ||
        a.code.localeCompare(b.code, "pt-BR", { numeric: true }),
    );

  const totals = resultRows.reduce<CostVsBudgetTotals>((summary, row) => {
    summary.budget += row.budgetAmount;
    summary.recognized += row.allocatedCost;
    if (row.id === UNALLOCATED_COST_ID) {
      summary.unallocated += row.forecastCost;
    } else {
      summary.allocated += row.allocatedCost;
      summary.committed += row.openCommitment;
    }
    if (row.id === BUDGET_WITHOUT_SERVICE_ID)
      summary.budgetWithoutService += row.budgetAmount;
    if (row.status === "over") summary.overBudgetCount += 1;
    if (row.status === "attention") summary.attentionCount += 1;
    if (row.status === "no_budget") summary.withoutBudgetCount += 1;
    return summary;
  }, emptyTotals());

  totals.payablePaid = resultRows.reduce(
    (sum, row) => sum + row.payablePaidCost,
    0,
  );
  totals.payableOpen = resultRows.reduce(
    (sum, row) => sum + row.payableOpenCost,
    0,
  );
  totals.payableAllocated = totals.payablePaid + totals.payableOpen;
  totals.payableUnallocated = Math.max(0, unallocatedFinancial);

  totals.forecast = totals.allocated + totals.committed;
  totals.balance = totals.budget - totals.forecast;
  totals.paid = resultRows
    .filter((row) => row.id !== UNALLOCATED_COST_ID)
    .reduce((sum, row) => sum + row.payablePaidCost, 0);
  totals.unpaid = totals.forecast - totals.paid;
  totals.stockOnHand = inventoryBalancesResult.data.reduce(
    (sum, balance) => sum + Math.max(0, number(balance.total_value)),
    0,
  );
  const stockByService = resultRows
    .filter((row) => row.id !== UNALLOCATED_COST_ID)
    .reduce((sum, row) => sum + row.stockValue, 0);
  totals.stockWithoutService = Math.max(0, totals.stockOnHand - stockByService);
  totals.consumptionPercent =
    totals.budget > 0 ? (totals.forecast / totals.budget) * 100 : 0;

  return {
    project: projectResult.data as Project | null,
    budgets,
    budget,
    rows: resultRows,
    totals,
    errors,
  };
}
