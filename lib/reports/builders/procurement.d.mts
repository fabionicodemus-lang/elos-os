import type { ReportSpec } from '../spec.mjs';
/* eslint-disable @typescript-eslint/no-explicit-any */
export function buildProcurementIndicatorsSpec(input: { scopeLabel: string; today: string; from: string; to: string;
  k: { requestToOrder: number; requestToOrderCount: number; orderToReceipt: number; orderToReceiptCount: number; noQuotation: number; savings: number; delayed: number; partial: number; blockedInvoices: number; openDivergences: number; resolutionDays: number; rejectionRate: number; rejectedQty: number };
  cycle: { planned: number; committed: number; received: number; invoiced: number; stock: number; consumed: number; coverageRisk: number };
  volumes: { requests: number; openRequests: number; quotations: number; orders: number; ordersValue: number; receipts: number; receiptsValue: number; invoices: number; invoicesValue: number };
  suppliers: any[] }): ReportSpec;
export function buildSupplierPerformanceSpec(input: { scopeLabel: string; today: string; rows: any[]; filtersLabel: string; totals: { evaluated: number; withoutHistory: number; average: number; excellent: number; critical: number; rejected: number } }): ReportSpec;
