import type {buildSaleReport} from './sale-report.mjs';
type ReportRow = ReturnType<typeof buildSaleReport>['rows'][number];
export type PrintRow<R = ReportRow> = R & {typeLabel: string; highlight: boolean; statusLabel: string; tone: 'paid' | 'late' | 'open' | 'cancelled'};
export type PrintSeries = {key: string; singular: string; label: string; count: number; paidCount: number; firstDue: string; lastDue: string; unitOriginal: number | null; base: number; updated: number; received: number; remaining: number};
export type SalePrintPlan<R = ReportRow> = {
  series: PrintSeries[];
  years: {year: string; rows: PrintRow<R>[]; updated: number; paidCount: number}[];
  nextDue: PrintRow<R> | null;
  overdueRows: PrintRow<R>[];
  lastDue: string | null;
  cancelledCount: number;
};
export function seriesLabel(category: string, dueDates: string[]): [string, string];
export function buildSalePrintPlan<R extends ReportRow>(reportRows: R[]): SalePrintPlan<R>;
export function formatTaxId(value: string | null | undefined): string;
