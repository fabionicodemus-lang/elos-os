import type { ReportSpec } from '../spec.mjs';
/* eslint-disable @typescript-eslint/no-explicit-any */
export function buildMeasurementBulletinSpec(input: { scopeLabel: string; today: string; measurement: any; contract: any | null; supplierName: string; supplierTaxId: string | null; items: any[]; payable: { due_date: string } | null }): ReportSpec;
export function buildMeasurementsListSpec(input: { scopeLabel: string; today: string; measurements: any[]; contractMap: Map<string, any>; supplierName: (supplierId: string) => string; filtersLabel: string;
  totals: { count: number; submitted: number; grossApproved: number; netApproved: number; inFinance: number; paid: number } }): ReportSpec;
