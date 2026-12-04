// Shared formatting for every printed report (screen print and Elos IA PDF).

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = value => BRL.format(Number(value ?? 0));
export function compactMoney(value) {
  const n = Number(value ?? 0), abs = Math.abs(n), sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}R$ ${(abs / 1_000_000).toFixed(1).replace('.', ',')} mi`;
  if (abs >= 1_000) return `${sign}R$ ${Math.round(abs / 1_000)} mil`;
  return money(n);
}
/** Value for chart bars: up to 5 digits in full, above that K (mil) / M (milhão). */
export function shortValue(value, { currency = false } = {}) {
  const n = Number(value ?? 0), abs = Math.abs(n), sign = n < 0 ? '-' : '', prefix = currency ? 'R$ ' : '';
  const fmt = (v, digits) => v.toLocaleString('pt-BR', { maximumFractionDigits: digits });
  if (abs >= 999_500) return `${sign}${prefix}${fmt(abs / 1_000_000, 1)}M`;
  if (abs >= 100_000) return `${sign}${prefix}${fmt(Math.round(abs / 1_000), 0)}K`;
  return `${sign}${prefix}${fmt(Math.round(abs), 0)}`;
}
export const number = (value, digits = 0) => Number(value ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const percent = (value, digits = 1) => `${number(value, digits)}%`;
export const dateBR = value => {
  if (!value) return '—';
  const clean = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return String(value);
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
};
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const monthYear = value => value ? `${MONTHS[Number(String(value).slice(5, 7)) - 1]}/${String(value).slice(0, 4)}` : '—';
export const monthShort = value => value ? `${String(value).slice(5, 7)}/${String(value).slice(2, 4)}` : '—';
export const plural = (count, one, many) => `${number(count)} ${count === 1 ? one : many}`;

export function formatTaxId(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return value || '—';
}

/**
 * Suggested PDF file name: "Fluxo de caixa - Paradise Beach Home - 2026-12-04".
 * Browsers use document.title as the "Save as PDF" name, so it must be a valid
 * file name on Windows and macOS (no / \ : * ? " < > |) and reasonably short.
 */
export function reportFileName(...parts) {
  const text = parts.flat().filter(part => part !== null && part !== undefined && String(part).trim() !== '')
    .map(part => String(part).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean).join(' - ');
  return (text || 'Relatório').slice(0, 150).replace(/[ .-]+$/, '');
}

/** Date in São Paulo as YYYY-MM-DD. */
export function todayInBrazil(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
