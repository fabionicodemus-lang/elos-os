// Runtime helpers for ReportSpec (types in spec.d.mts).
import { money, number, percent } from './format.mjs';

export const SERIES_COLORS = ['#1d2740', '#b07a45', '#2f7d5b', '#8a96ad', '#b3412f', '#5b7fa6'];

export function formatValue(value, format = 'money') {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  if (format === 'percent') return percent(value);
  if (format === 'number') return number(value);
  return money(value);
}

export const cellText = cell => typeof cell === 'string' ? cell : cell?.text ?? '';

/** Fixed, readable chart scale including negatives (cash flow balances). */
export function chartScale(values) {
  const finite = values.filter(v => typeof v === 'number' && Number.isFinite(v));
  let min = Math.min(0, ...finite), max = Math.max(0, ...finite);
  if (min === max) max = min + 1;
  const pad = (max - min) * 0.06;
  if (max > 0) max += pad;
  if (min < 0) min -= pad;
  return { min, max, y: (value, height) => height - ((value - min) / (max - min)) * height };
}

/** Converts the Elos IA financial report model into the shared ReportSpec. */
export function financialReportToSpec(report, { scope, fileName }) {
  const landscape = report.kind === 'fluxo_de_caixa';
  const blocks = [];
  blocks.push({ type: 'kpis', title: 'Resumo', items: report.metrics.map((m, i) => ({ label: m.label, value: m.value, tone: i === report.metrics.length - 1 && landscape ? 'dark' : undefined })) });
  const rows = report.chart?.rows ?? [];
  if (rows.length > 6) blocks.push({ type: 'columns', title: report.chart.title, series: report.chart.series, labels: rows.map(r => r.label), values: report.chart.series.map((_, i) => rows.map(r => r.values[i] ?? 0)), format: 'money' });
  else if (rows.length) blocks.push({ type: 'bars', title: report.chart.title, series: report.chart.series, rows, format: 'money' });
  for (const section of report.sections) {
    if (!section.rows.length) continue;
    blocks.push({
      type: 'table', title: section.title, hint: `${number(section.rows.length)} registro(s)`, dense: section.rows.length > 40,
      columns: section.columns.map((label, i) => ({ label, align: section.aligns?.[i] ?? 'left', width: section.widths?.[i] })),
      rows: section.rows.map(cells => ({ cells })),
    });
  }
  if (report.notes?.length) blocks.push({ type: 'notes', title: 'Critérios e cobertura', items: report.notes });
  return {
    kicker: report.kind.startsWith('inadimplencia') ? 'Financeiro · Inadimplência' : 'Financeiro',
    title: report.title,
    subtitle: [scope, report.party].filter(Boolean).join(' · '),
    position: report.period,
    orientation: landscape ? 'landscape' : 'portrait',
    fileName,
    blocks,
  };
}

export { percent };
