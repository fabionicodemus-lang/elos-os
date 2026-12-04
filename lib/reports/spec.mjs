// Runtime helpers for ReportSpec (types in spec.d.mts).
import { money, number, percent, plural, shortValue } from './format.mjs';

export const SERIES_COLORS = ['#008780', '#58706d', '#7fc4bd', '#b6c6c3', '#b8453f', '#946414'];

export function formatValue(value, format = 'money') {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  if (format === 'percent') return percent(value);
  if (format === 'number') return number(value);
  return money(value);
}

export const cellText = cell => typeof cell === 'string' ? cell : cell?.text ?? '';

function niceStep(raw) {
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * power >= raw) return m * power;
  return 10 * power;
}

/** Readable chart scale with round ticks, including negatives (cash flow balances). */
export function chartScale(values, { percent = false } = {}) {
  const finite = values.filter(v => typeof v === 'number' && Number.isFinite(v));
  let min = Math.min(0, ...finite), max = Math.max(0, ...finite);
  let step;
  if (percent && min >= 0 && max <= 100) { max = 100; step = 25; }
  else {
    step = niceStep(Math.max(max - min, 1e-9) / 4);
    max = Math.ceil(max / step - 1e-9) * step;
    min = Math.floor(min / step + 1e-9) * step;
    if (max === min) max = min + step;
  }
  const ticks = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { min, max, ticks, y: (value, height) => height - ((value - min) / (max - min)) * height };
}

export function tickLabel(value, format = 'money') {
  if (format === 'percent') return `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  return shortValue(value);
}

/** Values that define a column chart's scale, with headroom for the value printed on each bar. */
export function columnValues(block) {
  const all = [...block.values.flat(), ...(block.line?.values ?? [])].filter(v => typeof v === 'number' && Number.isFinite(v));
  const max = Math.max(0, ...all), min = Math.min(0, ...all), span = max - min || 1;
  return [...all, max + span * 0.16, min < 0 ? min - span * 0.16 : 0];
}

/** Label printed on each bar (K/M above 5 digits). */
export function barLabel(value, format = 'money', { currency = false } = {}) {
  if (format === 'percent') return `${Number(value ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  return shortValue(value, { currency: currency && format === 'money' });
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
      type: 'table', title: section.title, hint: plural(section.rows.length, 'registro', 'registros'), dense: section.rows.length > 40,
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
