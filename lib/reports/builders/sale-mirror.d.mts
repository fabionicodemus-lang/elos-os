import type { ReportSpec } from '../spec.mjs';
import type { buildSaleReport } from '../../finance/sale-report.mjs';
type Title = Parameters<typeof buildSaleReport>[0][number] & { id: string; sequence_number: number; sequence_total: number; paid_at: string | null };
export function buildSaleMirrorSpec(input: {
  sale: { number: string; sale_date: string; contract_number: string | null; broker_name: string | null; total_amount: number; status: string };
  clientName: string; taxId: string | null; unitLabel: string; projectName: string; indexLabel: string; correctionRule: string; commissionText: string;
  report: ReturnType<typeof buildSaleReport<Title>>; today: string;
}): ReportSpec;
