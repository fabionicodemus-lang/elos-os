export type ExpenseCategory = 'land' | 'projects' | 'marketing' | 'commission' | 'taxes' | 'admin' | 'financial' | 'other';
export type FeasibilityModel = {
  version: 2;
  info: { name: string; code: string; city: string; state: string; project_type: string; revision: string; base_date: string | null; notes: string };
  cub: { index_name: string; reference_month: string | null; value: number | null };
  schedule: { construction_start_date: string | null; preconstruction_months: number; construction_months: number; discount_rate_annual_pct: number };
  payment: { entry_pct: number; monthly_pct: number; monthly_installments: number; annual_pct: number; annual_installments: number; annual_first_month: number; keys_pct: number; post_keys_pct: number; post_keys_months: number };
  typologies: { name: string; quantity: number | null; area_m2: number | null; note?: string }[];
  barters: { name: string; units: number | null; area_m2: number | null; value: number | null }[];
  phases: { name: string; price_m2: number | null; weight_pct: number | null; start_month: number | null; units_per_month: number | null }[];
  areas: { name: string; area_m2: number | null; factor: number | null; finishes: number | null }[];
  expenses: { name: string; kind: 'pct' | 'fixed'; value: number | null; category: ExpenseCategory }[];
  assumptions: string[];
};
export type ModelTotals = {
  total_units: number; barter_units: number; available_units: number;
  private_area_m2: number; barter_area_m2: number; commercial_area_m2: number; built_area_m2: number;
  weight_total_pct: number; average_price_m2: number; available_vgv: number; barter_vgv: number; gross_vgv: number;
  cub: number; construction_only: number; finishes: number; works: number; construction_cost_m2: number; works_cost_m2: number;
  expenses_total: number; by_category: Record<ExpenseCategory, number>; total_cost: number; profit: number; margin_pct: number;
  works_pct: number; expenses_pct: number;
};
export type StaticResult = {
  model: FeasibilityModel;
  typologies: (FeasibilityModel['typologies'][number] & { total_area_m2: number })[];
  phases: (FeasibilityModel['phases'][number] & { revenue: number })[];
  areas: (FeasibilityModel['areas'][number] & { construction: number; total: number })[];
  expenses: (FeasibilityModel['expenses'][number] & { amount: number })[];
  warnings: string[];
  totals: ModelTotals;
};
export type FlowRow = {
  month: number; sales: number; receipts: number; land: number; projects: number; construction: number; finishes: number;
  commission: number; taxes: number; marketing: number; admin: number; financial: number; other: number; net: number; cumulative: number;
};
export type ModelMetrics = Record<string, number | null> & {
  available_vgv: number; gross_vgv: number; profit: number; margin_pct: number; total_cost: number; construction_cost: number;
  built_area_m2: number; available_units: number; total_units: number;
  exposure_max: number; exposure_month: number; irr_annual_pct: number | null; irr_monthly_pct: number | null; npv: number;
  payback_month: number | null; delivery_month: number; sales_start_month: number; sales_end_month: number;
};
export type ModelResult = StaticResult & {
  plan: { month: number; phase: string; units: number; value: number }[];
  flow: FlowRow[];
  metrics: ModelMetrics;
  cashflow: Record<string, number>[];
};
export const MODEL_VERSION: 2;
export const LIMITS: { rows: number; text: number; notes: number };
export const EXPENSE_CATEGORIES: [ExpenseCategory, string, string][];
export function defaultModel(): FeasibilityModel;
export function parseNumber(value: unknown): number | null;
export function normalizeModel(input: unknown): FeasibilityModel;
export function calculateStatic(model: unknown): StaticResult;
export function salesPlan(stat: StaticResult): ModelResult['plan'];
export function calculateModel(model: unknown): ModelResult;
export function modelMonthLabel(model: FeasibilityModel, month: number): string;
export function studyColumns(model: unknown): Record<string, string | number | null>;
