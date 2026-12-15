export const UNALLOCATED_SERVICE_ID: "__unallocated__";

export type ForecastBudgetService = {
  id: string;
  code?: string | null;
  name?: string | null;
  description?: string | null;
  budgetAmount?: number | string | null;
  budget_amount?: number | string | null;
  /** Parte do orçamento que é material/equipamento; o resto é mão de obra/empreitada. */
  materialBudget?: number | string | null;
  material_budget?: number | string | null;
  /** "payment_plan": previsão financeira pelas parcelas do contrato (títulos), sem distribuir pelo cronograma. */
  financialMode?: ForecastFinancialMode | null;
  financial_mode?: ForecastFinancialMode | null;
  /** Serviços com o mesmo grupo dividem as parcelas do contrato na proporção do orçamento. */
  planGroup?: string | null;
  plan_group?: string | null;
  /** "fixed_term": saldo dividido igualmente entre estes meses (início/fim), sem cronograma. */
  distributionStart?: string | null;
  distribution_start?: string | null;
  distributionEnd?: string | null;
  distribution_end?: string | null;
};

export type ForecastFinancialMode = "schedule" | "payment_plan" | "fixed_term";

export type ForecastActivity = {
  id: string;
  serviceId?: string | null;
  service_id?: string | null;
  plannedStart?: string | null;
  planned_start?: string | null;
  plannedFinish?: string | null;
  planned_finish?: string | null;
  currentStart?: string | null;
  current_start?: string | null;
  currentFinish?: string | null;
  current_finish?: string | null;
  actualStart?: string | null;
  actual_start?: string | null;
  actualFinish?: string | null;
  actual_finish?: string | null;
  progressPercent?: number | string | null;
  progress_percent?: number | string | null;
  assignedCost?: number | string | null;
  assigned_cost?: number | string | null;
};

/** material: pedido/nota de produto · contract: contrato/medição/nota de serviço · outro: sem classificação. */
export type ForecastSourceKind = "material" | "contract" | "purchase_order" | "unclassified";

export type ForecastDatedSource = {
  id: string;
  kind?: ForecastSourceKind | string | null;
  serviceId?: string | null;
  service_id?: string | null;
  amount: number | string;
  paidAt?: string | null;
  dueDate?: string | null;
  date?: string | null;
};

export type ForecastCommitmentSource = {
  id: string;
  kind: "contract" | "purchase_order" | string;
  serviceId?: string | null;
  service_id?: string | null;
  amount: number | string;
  paymentDays?: number | string | null;
  payment_days?: number | string | null;
  dueDate?: string | null;
  due_date?: string | null;
  fallbackDate?: string | null;
  fallback_date?: string | null;
};

export type ForecastMonth = {
  key: string;
  actual: number;
  committedPayable: number;
  committedFuture: number;
  committed: number;
  toCommit: number;
  /** Parte do a comprometer que é material ainda não comprado. */
  toBuy: number;
  /** Parte do a comprometer que é mão de obra/empreitada ainda não contratada. */
  toHire: number;
  projected: number;
  engineeringProjected: number;
  cumulativeActual: number;
  cumulativeCommitted: number;
  cumulativeToCommit: number;
  cumulativeProjected: number;
  cumulativeEngineeringProjected: number;
};

export type ForecastServiceRow = {
  reviewBalance: number;
  completedOn: string | null;
  id: string;
  code: string;
  name: string;
  budgetAmount: number;
  materialBudget: number;
  financialMode: ForecastFinancialMode;
  planGroup: string | null;
  distributionStart: string | null;
  distributionEnd: string | null;
  actual: number;
  committedPayable: number;
  committedFuture: number;
  committed: number;
  toCommit: number;
  toBuy: number;
  toHire: number;
  projectedCost: number;
  deviation: number;
  deviationPercent: number;
  monthly: Array<Pick<ForecastMonth, "key" | "actual" | "committedPayable" | "committedFuture" | "committed" | "toCommit" | "toBuy" | "toHire" | "projected" | "engineeringProjected">>;
};

export type UnifiedForecastResult = {
  asOfDate: string;
  defaultPaymentDays: number;
  services: ForecastServiceRow[];
  months: ForecastMonth[];
  totals: {
    reviewBalance: number;
    budget: number;
    actual: number;
    committedPayable: number;
    committedFuture: number;
    committed: number;
    toCommit: number;
    toBuy: number;
    toHire: number;
    projectedCost: number;
    deviation: number;
    deviationPercent: number;
    engineeringProjected: number;
  };
  warnings: Array<{ code: string; serviceId: string; message: string }>;
  profiles: Map<string, Map<string, number>>;
  boundaries: {
    openPayablesIncludedInCommitted: true;
    openPayablesExcludedFromEngineeringProjected: true;
    engineeringProjectedFormula: "committedFuture + toCommit";
  };
};

export function buildServiceScheduleProfiles(
  activities: ForecastActivity[],
  asOfDate: string,
  workOnSaturday?: boolean,
): Map<string, Map<string, number>>;

export function splitToCommit(input: {
  toCommit: number;
  budgetAmount: number;
  materialBudget: number;
  consumed?: { material: number; contract: number; unclassified: number } | null;
}): { toBuy: number; toHire: number };

export function buildUnifiedForecast(input: {
  incompleteData?: boolean;
  incompleteServices?: ReadonlySet<string>;
  asOfDate: string;
  defaultPaymentDays?: number;
  /** Dias entre o uso do material no cronograma e o pagamento (padrão 30: pago 30 dias após o uso). */
  materialPaymentDays?: number;
  workOnSaturday?: boolean;
  services: ForecastBudgetService[];
  activities?: ForecastActivity[];
  actualPayments?: ForecastDatedSource[];
  openPayables?: ForecastDatedSource[];
  commitments?: ForecastCommitmentSource[];
}): UnifiedForecastResult;
