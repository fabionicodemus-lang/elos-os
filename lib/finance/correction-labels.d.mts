import type { SupabaseClient } from '@supabase/supabase-js';
export function loadReceivableCorrectionLabels(args: {
  supabase: SupabaseClient; companyId: string; projectId: string; titleIds: readonly string[];
}): Promise<{ labels: Map<string, string>; unavailable: boolean }>;
export function receivableCorrectionLabel(row: {
  id: string; adjustment_index?: string | null; source_system?: string | null;
  correction_amount?: number | string | null;
}, labels: ReadonlyMap<string, string>): string;
