export type LateFeePolicyRow = { sale_id: string | null; fine_percent: number | string };
export type LateFeePolicy = { percent: number; source: "contract" | "project" };
export type LateFeeComponents = {
  amount?: number | string | null;
  correction_amount?: number | string | null;
  installment_interest_amount?: number | string | null;
  other_accrual_amount?: number | string | null;
  paid_amount?: number | string | null;
};
export function resolveLateFeePolicy(policies: LateFeePolicyRow[] | null | undefined, saleId: string | null | undefined): LateFeePolicy | null;
export function lateFeeBase(components: LateFeeComponents | null | undefined): number;
export function suggestLateFee(input: { components: LateFeeComponents | null | undefined; dueDate: string | null | undefined; today: string; policy: LateFeePolicy | null }): {
  base: number; overdue: boolean; amount: number | null; reason: "missing" | "not_overdue" | "ok";
};
export function adjustedTotal(components: LateFeeComponents | null | undefined, lateFee: number | string, discount: number | string): number;
