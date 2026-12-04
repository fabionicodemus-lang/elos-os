import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSaleReport} from './sale-report.mjs';
import {buildSalePrintPlan, seriesLabel, formatTaxId} from './sale-print-plan.mjs';

const addMonths = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
// Mirrors an eObra import: every title is category "other"; only the series shape tells them apart.
function eobraLikePlan() {
  const rows = [];
  for (let i = 0; i < 24; i++) rows.push({id: `m${i}`, category: 'other', sequence_number: i + 1, sequence_total: 24, due_date: addMonths('2025-03-15', i), amount: '1700.00', adjusted_amount: i < 3 ? '1710.00' : '1800.00', status: i < 3 ? 'paid' : 'open', paid_amount: i < 3 ? '1710.00' : null, paid_at: i < 3 ? addMonths('2025-03-15', i) : null});
  rows.push({id: 'r1', category: 'other', sequence_number: 1, sequence_total: 2, due_date: '2025-05-15', amount: '27450.00', adjusted_amount: '27597.92', status: 'paid', paid_amount: '27597.92', paid_at: '2025-05-15'});
  rows.push({id: 'r2', category: 'other', sequence_number: 2, sequence_total: 2, due_date: '2025-06-15', amount: '27450.00', adjusted_amount: '27701.86', status: 'paid', paid_amount: '27701.86', paid_at: '2025-06-30'});
  for (let i = 0; i < 3; i++) rows.push({id: `a${i}`, category: 'other', sequence_number: i + 1, sequence_total: 3, due_date: `${2026 + i}-03-15`, amount: '33125.00', adjusted_amount: '36400.19', status: 'open', paid_amount: null});
  rows.push({id: 'u1', category: 'other', sequence_number: 1, sequence_total: 1, due_date: '2027-11-20', amount: '60000.00', adjusted_amount: '65932.42', status: 'open', paid_amount: null});
  rows.push({id: 'x1', category: 'other', sequence_number: 1, sequence_total: 1, due_date: '2025-04-01', amount: '500.00', adjusted_amount: '500.00', status: 'cancelled', paid_amount: null});
  return rows.sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id));
}

test('imported "other" titles are named by their periodicity instead of a single "Outra" line', () => {
  assert.deepEqual(seriesLabel('other', ['2025-01-15', '2025-02-15', '2025-03-15', '2025-04-15', '2025-05-15', '2025-06-15']), ['Mensal', 'Mensais']);
  assert.deepEqual(seriesLabel('other', ['2025-05-15', '2025-06-15']), ['Reforço', 'Reforços']);
  assert.deepEqual(seriesLabel('other', ['2026-03-15', '2027-03-15', '2028-03-15']), ['Anual', 'Anuais']);
  assert.deepEqual(seriesLabel('other', ['2029-11-20']), ['Única', 'Parcela única']);
  assert.deepEqual(seriesLabel('keys', ['2029-11-20']), ['Chaves', 'Chaves']);
  assert.deepEqual(seriesLabel('monthly', ['2029-11-20']), ['Mensal', 'Mensais']);
});

test('series, years and alerts reuse the report values to the cent and leave cancelled titles out', () => {
  const report = buildSaleReport(eobraLikePlan(), '2025-09-20');
  const plan = buildSalePrintPlan(report.rows);
  assert.deepEqual(plan.series.map(s => [s.label, s.count, s.paidCount]), [['Mensais', 24, 3], ['Reforços', 2, 2], ['Anuais', 3, 0], ['Parcela única', 1, 0]]);
  const sum = key => Math.round(plan.series.reduce((t, s) => t + s[key], 0) * 100) / 100;
  for (const [mine, theirs] of [['base', 'base'], ['updated', 'updated'], ['received', 'received'], ['remaining', 'remaining']]) assert.equal(sum(mine), report.total[theirs]);
  assert.equal(plan.series[0].unitOriginal, 1700);
  assert.equal(plan.cancelledCount, 1);
  assert.equal(plan.years.reduce((t, y) => t + y.rows.length, 0), report.total.count);
  assert.deepEqual(plan.years.map(y => y.year), ['2025', '2026', '2027', '2028']);
  assert.deepEqual(plan.overdueRows.map(r => r.row.due_date), ['2025-06-15', '2025-07-15', '2025-08-15', '2025-09-15']);
  assert.equal(plan.nextDue.row.due_date, '2025-10-15');
  assert.equal(plan.lastDue, '2028-03-15');
  const r1 = plan.years[0].rows.find(r => r.row.id === 'r1');
  assert.equal(r1.typeLabel, 'Reforço'); assert.equal(r1.highlight, true); assert.equal(r1.statusLabel, 'Paga');
  const late = plan.years[0].rows.find(r => r.row.due_date === '2025-06-15' && r.row.id.startsWith('m'));
  assert.equal(late.statusLabel, 'Em atraso'); assert.equal(late.tone, 'late'); assert.equal(late.highlight, false);
});

test('tax ids are formatted for print without inventing digits', () => {
  assert.equal(formatTaxId('61581380968'), '615.813.809-68');
  assert.equal(formatTaxId('12345678000190'), '12.345.678/0001-90');
  assert.equal(formatTaxId('ABC'), 'ABC');
  assert.equal(formatTaxId(null), '—');
});
