import type { ReportSpec } from '../spec.mjs';
export type LedgerRow = { id: string; partyId?: string | null; party: string; partyNote?: string | null; reference: string; detail?: string; dueDate: string; original: number; updated: number; paid: number; remaining: number; status: 'open' | 'paid' | 'cancelled'; partial?: boolean; paidAt?: string | null; account?: string | null };
export function buildLedgerSpec(input: { direction: 'in' | 'out'; rows: LedgerRow[]; today: string; scopeLabel: string; filtersLabel: string; notes?: string[] }): ReportSpec;
