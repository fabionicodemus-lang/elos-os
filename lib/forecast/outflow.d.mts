import type { UnifiedForecastResult } from "./engine.mjs";

export type OutflowLayers = { launched: number; noInvoice: number; toBuy: number; toHire: number; total: number };

export type OutflowMonth = OutflowLayers & { key: string; overdueLaunched: number; overdueNoInvoice: number };

export type OutflowServiceRow = OutflowLayers & {
  projectId: string;
  projectName: string;
  id: string;
  code: string;
  name: string;
  budget: number;
  actual: number;
  projectedCost: number;
  deviation: number;
};

export type OutflowPurchaseOrder = {
  id: string;
  orderNumber: string;
  supplierName: string;
  issueDate: string | null;
  dueDate: string;
  totalAmount: number;
  pendingAmount: number;
  imported: boolean;
  projectName: string;
  monthKey: string;
  late: boolean;
};

export type OutflowForecast = {
  asOfDate: string;
  currentMonth: string;
  months: OutflowMonth[];
  beyond: OutflowLayers;
  totals: OutflowLayers;
  thisMonth: OutflowLayers;
  nextThreeMonths: OutflowLayers;
  overdue: { launched: number; noInvoice: number; purchaseOrders: number };
  cost: { budget: number; actual: number; projectedCost: number; deviation: number; deviationPercent: number };
  services: OutflowServiceRow[];
  servicesByMonth: Record<string, Array<OutflowLayers & { projectName: string; code: string; name: string }>>;
  purchaseOrders: OutflowPurchaseOrder[];
  warnings: Array<{ projectName: string; code: string; message: string }>;
};

export function monthKeyOf(dateValue: string | null | undefined): string;
export function addMonthsToKey(key: string, months: number): string;

export function buildOutflowForecast(input: {
  asOfDate: string;
  horizonMonths?: number | null;
  projects: Array<{
    id: string;
    name: string;
    forecast: UnifiedForecastResult | null;
    openPurchaseOrders?: Array<Omit<OutflowPurchaseOrder, "projectName" | "monthKey" | "late">>;
    errors?: string[];
  }>;
}): OutflowForecast;
