// Client-facing print layout for the sale mirror (A4 portrait).
// Pure helpers: they only regroup the rows already computed by buildSaleReport,
// so every value printed matches the on-screen mirror to the cent.

const cents = value => {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new TypeError('Valor financeiro inválido.');
  return (BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))) * (match[1] ? -1n : 1n);
};
const money = value => Number(value) / 100;

const KNOWN = {
  entry: ['Entrada', 'Entrada'],
  monthly: ['Mensal', 'Mensais'],
  reinforcement: ['Reforço', 'Reforços'],
  keys: ['Chaves', 'Chaves'],
  post_keys: ['Pós-chaves', 'Pós-chaves'],
};
const BY_INTERVAL = {12: ['Anual', 'Anuais'], 6: ['Semestral', 'Semestrais'], 3: ['Trimestral', 'Trimestrais'], 2: ['Bimestral', 'Bimestrais']};

const monthIndex = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
function medianGap(dates) {
  const gaps = [];
  for (let i = 1; i < dates.length; i++) gaps.push(monthIndex(dates[i]) - monthIndex(dates[i - 1]));
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

/**
 * Names a series. Explicit categories keep their name; imported titles
 * (category "other", e.g. eObra) are named by their periodicity, so the client
 * sees "Mensais / Anuais / Parcela única" instead of a single "Outra" line.
 * Short monthly-spaced series (< 6 parcels) are extra payments: "Reforços".
 */
export function seriesLabel(category, dueDates) {
  if (KNOWN[category]) return KNOWN[category];
  if (dueDates.length === 1) return ['Única', 'Parcela única'];
  const gap = medianGap([...dueDates].sort());
  if (BY_INTERVAL[gap]) return BY_INTERVAL[gap];
  if (gap === 1) return dueDates.length >= 6 ? ['Mensal', 'Mensais'] : ['Reforço', 'Reforços'];
  return ['Parcela', 'Parcelas'];
}

const STATUS = {
  'Quitada': ['Paga', 'paid'],
  'Vencida': ['Em atraso', 'late'],
  'Em aberto': ['A vencer', 'open'],
  'Parcial': ['Parcial', 'open'],
  'Parcial · vencida': ['Parcial · em atraso', 'late'],
  'Cancelada': ['Cancelada', 'cancelled'],
};

/** reportRows: buildSaleReport(...).rows */
export function buildSalePrintPlan(reportRows) {
  const active = reportRows.filter(item => item.row.status !== 'cancelled');
  const seriesMap = new Map();
  for (const item of active) {
    const key = `${item.row.category || 'other'}|${item.row.sequence_total ?? 1}`;
    if (!seriesMap.has(key)) seriesMap.set(key, []);
    seriesMap.get(key).push(item);
  }
  const series = [...seriesMap.entries()].map(([key, items]) => {
    const category = key.split('|')[0];
    const dates = items.map(item => item.row.due_date).sort();
    const [singular, plural] = seriesLabel(category, dates);
    const sum = field => money(items.reduce((total, item) => total + cents(item.values[field]), 0n));
    const originals = new Set(items.map(item => item.values.original_amount));
    return {
      key, singular, label: plural, count: items.length,
      paidCount: items.filter(item => item.row.status === 'paid').length,
      firstDue: dates[0], lastDue: dates[dates.length - 1],
      unitOriginal: originals.size === 1 ? items[0].values.original : null,
      base: sum('original_amount'), updated: sum('updated_amount'), received: sum('paid_amount'), remaining: sum('remaining_amount'),
    };
  }).sort((a, b) => a.firstDue.localeCompare(b.firstDue) || b.count - a.count);
  const labelByKey = new Map(series.map(item => [item.key, item.singular]));
  const highlight = new Set(series.filter(item => !['Mensal'].includes(item.singular)).map(item => item.key));

  const rows = active.map(item => {
    const key = `${item.row.category || 'other'}|${item.row.sequence_total ?? 1}`;
    const [statusLabel, tone] = STATUS[item.status] ?? [item.status, 'open'];
    return {...item, typeLabel: labelByKey.get(key), highlight: highlight.has(key), statusLabel, tone};
  });
  const years = [];
  for (const row of rows) {
    const year = row.row.due_date.slice(0, 4);
    let bucket = years[years.length - 1];
    if (!bucket || bucket.year !== year) { bucket = {year, rows: [], updated: 0n, paidCount: 0}; years.push(bucket); }
    bucket.rows.push(row);
    bucket.updated += cents(row.values.updated_amount);
    if (row.row.status === 'paid') bucket.paidCount++;
  }
  const openRows = rows.filter(item => item.values.remaining > 0);
  return {
    series,
    years: years.map(bucket => ({...bucket, updated: money(bucket.updated)})),
    nextDue: openRows.find(item => !item.overdue) ?? null,
    overdueRows: openRows.filter(item => item.overdue),
    lastDue: openRows.length ? openRows[openRows.length - 1].row.due_date : null,
    cancelledCount: reportRows.length - active.length,
  };
}

export function formatTaxId(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return value || '—';
}
