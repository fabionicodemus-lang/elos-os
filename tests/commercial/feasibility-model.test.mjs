import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateModel, calculateStatic, defaultModel, normalizeModel, parseNumber, studyColumns } from '../../lib/commercial/feasibility-model.mjs';
import { paradiseR07 } from './paradise-r07.mjs';

const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test('reproduz o estudo Paradise Beach Home R07', () => {
  const { totals: t, areas, phases } = calculateStatic(paradiseR07);
  assert.equal(t.total_units, 165); assert.equal(t.barter_units, 14); assert.equal(t.available_units, 151);
  near(t.private_area_m2, 8603); near(t.barter_area_m2, 712.38); near(t.commercial_area_m2, 7890.62); near(t.built_area_m2, 17490.31);
  near(t.average_price_m2, 8600);
  assert.deepEqual(phases.map(p => p.revenue), [25249984, 20121081, 22488267]);
  near(t.available_vgv, 67859332); near(t.barter_vgv, 5222698.83); near(t.gross_vgv, 73082030.83);
  assert.equal(areas[0].construction, 3873089.17); assert.equal(areas[3].construction, 21383176.48);
  near(t.construction_only, 38098500.50); near(t.finishes, 1900000); near(t.works, 39998500.50);
  near(t.total_cost, 52162472.75); near(t.profit, 15696859.25);
  assert.equal(t.margin_pct.toFixed(2), '23.13');
});

test('fluxo de caixa fecha com o resultado estático', () => {
  const r = calculateModel(paradiseR07);
  const sum = k => r.flow.reduce((s, x) => s + x[k], 0);
  near(sum('sales'), r.totals.available_vgv, 0.05);
  near(sum('receipts'), r.totals.available_vgv, 0.05);
  near(r.flow.at(-1).cumulative, r.totals.profit, 0.05);
  assert.equal(r.plan.reduce((s, p) => s + p.units, 0), 151);
  assert.ok(r.metrics.exposure_max > 0);
  assert.ok(r.metrics.irr_annual_pct == null || Number.isFinite(r.metrics.irr_annual_pct));
  assert.equal(r.metrics.construction_cost, r.totals.works);
  assert.equal(r.cashflow.length, r.flow.length);
});

test('aceita números digitados em formato brasileiro e limpa entradas inválidas', () => {
  assert.equal(parseNumber('8.000,50'), 8000.5);
  assert.equal(parseNumber('R$ 1.900.000,00'), 1900000);
  assert.equal(parseNumber('41.8'), 41.8);
  assert.equal(parseNumber('8.000'), 8000);
  assert.equal(parseNumber('10.091.25'), null);
  assert.equal(parseNumber('0.7637925155'), 0.7637925155);
  assert.equal(parseNumber('-3'), -3);
  assert.equal(parseNumber(''), null);
  const m = normalizeModel({ info: { name: ' X ', state: 'sc' }, expenses: [{ kind: 'pct', value: 250, category: 'nada' }], typologies: 'x' });
  assert.equal(m.info.name, 'X'); assert.equal(m.info.state, 'SC');
  assert.equal(m.expenses[0].value, 100); assert.equal(m.expenses[0].category, 'other');
  assert.deepEqual(m.typologies, []);
});

test('avisa quando pesos e forma de pagamento não fecham 100%', () => {
  const m = defaultModel();
  m.phases[0].weight_pct = 50;
  m.payment.keys_pct = 0;
  const w = calculateStatic(m).warnings.join(' ');
  assert.match(w, /pesos das fases somam 110%/);
  assert.match(w, /forma de pagamento soma 80%/);
});

test('grava no estudo as colunas usadas pelo resto do sistema', () => {
  const c = studyColumns(paradiseR07);
  assert.equal(c.commission_pct, 6); assert.equal(c.tax_rate_pct, 4);
  assert.equal(c.cost_cub_base_value, 2774.29); assert.equal(c.cost_cub_reference_month, '2023-07-01');
  assert.equal(c.construction_duration_months, 48);
  const empty = studyColumns({ info: { name: 'A' } });
  assert.equal(empty.cost_cub_index_name, null);
});
