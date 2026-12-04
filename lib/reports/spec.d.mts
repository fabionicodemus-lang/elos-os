/**
 * One report model for the whole system. Every report page builds a ReportSpec;
 * the same spec is rendered as the on-screen print document (components/report)
 * and as a real PDF by the Elos IA (lib/reports/pdf.mjs), so both look the same.
 */
export type Tone = 'ok' | 'late' | 'open' | 'warn' | 'muted' | 'neg' | 'accent' | 'dark';
export type Align = 'left' | 'right' | 'center';
export type RichCell = { text: string; tone?: Tone; chip?: boolean; strong?: boolean; sub?: string };
export type Cell = string | RichCell;
export type TableRow =
  | { cells: Cell[]; tone?: 'hl' | 'late' | 'muted' | 'total'; key?: string }
  | { group: string; note?: string; key?: string };
export type Column = { label: string; align?: Align; width?: number };

export type Block =
  | { type: 'fields'; title?: string; items: { label: string; value: string; span?: 1 | 2 | 4; internal?: boolean; widenWhenInternalHidden?: boolean }[] }
  | { type: 'kpis'; title?: string; hint?: string; items: { label: string; value: string; note?: string; tone?: Tone }[] }
  | { type: 'progress'; pct: number; left: string; right?: string; tone?: Tone }
  | { type: 'alerts'; items: { label: string; value: string; note?: string; tone?: Tone }[] }
  | { type: 'table'; title?: string; hint?: string; legend?: { label: string; tone: 'hl' | 'late' }[]; columns: Column[]; rows: TableRow[]; total?: Cell[]; empty?: string; dense?: boolean; breakBefore?: boolean }
  | { type: 'bars'; title?: string; hint?: string; series: string[]; rows: { label: string; values: number[]; note?: string }[]; format?: 'money' | 'percent' | 'number' }
  | { type: 'columns'; title?: string; hint?: string; series: string[]; labels: string[]; values: number[][]; line?: { label: string; values: number[] }; format?: 'money' | 'percent' | 'number' }
  | { type: 'lines'; title?: string; hint?: string; series: string[]; labels: string[]; values: (number | null)[][]; marker?: { index: number; label: string }; format?: 'money' | 'percent' | 'number' }
  | { type: 'notes'; title?: string; items: string[] }
  /** Printed only on screen reports (images are skipped by the server-side PDF). */
  | { type: 'photos'; title?: string; hint?: string; items: { url: string; caption?: string }[] }
  | { type: 'signatures'; items: { label: string; detail?: string }[] };

export type ReportSpec = {
  /** Small caps line above the title, e.g. "Financeiro". */
  kicker: string;
  title: string;
  /** Line under the title: obra, unit, client... */
  subtitle?: string;
  /** "Posição em 04/12/2026 · ..." line under the header. */
  position?: string;
  tag?: { label: string; tone?: Tone };
  orientation?: 'portrait' | 'landscape';
  /** Suggested PDF name (without extension). */
  fileName: string;
  blocks: Block[];
};

export type ReportBranding = {
  companyName: string;
  projectName?: string | null;
  companyLogo: string | null;
  projectLogo: string | null;
  /** YYYY-MM-DD, printed in the footer. */
  issuedOn: string;
};

export const SERIES_COLORS: string[];
export function formatValue(value: number | null | undefined, format?: 'money' | 'percent' | 'number'): string;
export function cellText(cell: Cell): string;
export function chartScale(values: (number | null | undefined)[], options?: { percent?: boolean }): { min: number; max: number; ticks: number[]; y: (value: number, height: number) => number };
export function columnValues(block: { values: number[][]; line?: { values: number[] } }): number[];
export function barLabel(value: number, format?: 'money' | 'percent' | 'number', options?: { currency?: boolean }): string;
export function tickLabel(value: number, format?: 'money' | 'percent' | 'number'): string;
export function financialReportToSpec(report: import('./financial.mjs').FinancialReport, options: { scope: string; fileName: string }): ReportSpec;
export function percent(value: number | null | undefined, digits?: number): string;
