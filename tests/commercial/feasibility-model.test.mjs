import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateModel, calculateStatic, defaultModel, normalizeModel, parseNumber, studyColumns } from '../../lib/commercial/feasibility-model.mjs';
import { paradiseR07 } from './paradise-r07.mjs';
import { buildFeasibilityModelSpec } from '../../lib/reports/builders/feasibility-model.mjs';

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

function annualSale() {
  const m = defaultModel();
  m.schedule.preconstruction_months = 0;
  m.schedule.construction_months = 48;
  m.typologies = [{ name: 'Unidade', quantity: 1, area_m2: 100 }];
  m.phases = [{ name: 'Venda', price_m2: 1000, weight_pct: 100, start_month: 0, units_per_month: 1 }];
  m.payment = { entry_pct: 10, monthly_pct: 54, monthly_installments: 100, annual_pct: 36, annual_installments: 8, annual_first_month: 12, keys_pct: 0, post_keys_pct: 0, post_keys_months: 1 };
  m.expenses = [{ name: 'Imposto', kind: 'pct', value: 4, category: 'taxes' }];
  return m;
}

test('10% entrada + 54% em 100 mensais + 8 reforços de 4,5% fecham 100% mês a mês', () => {
  const r = calculateModel(annualSale());
  const due = new Set([12, 24, 36, 48, 60, 72, 84, 96]);
  assert.equal(r.flow.length, 101);
  for (let month = 0; month <= 100; month++) {
    const expected = month === 0 ? 10000 : 540 + (due.has(month) ? 4500 : 0);
    near(r.flow[month].receipts, expected);
    near(r.flow[month].taxes, expected * .04);
  }
  near(r.flow.reduce((s, row) => s + row.receipts, 0), 100000);
  near(r.flow.reduce((s, row) => s + row.taxes, 0), 4000);
  assert.ok(!r.warnings.some(w => w.includes('forma de pagamento')));
});

test('reforços vencem em relação a cada venda e podem continuar após as mensais e a entrega', () => {
  const m = annualSale();
  m.phases[0].start_month = 5;
  m.payment.monthly_installments = 2;
  m.payment.annual_first_month = 18;
  const r = calculateModel(m);
  assert.equal(r.flow.length, 108);
  near(r.flow[5].receipts, 10000);
  near(r.flow[6].receipts, 27000);
  near(r.flow[7].receipts, 27000);
  const due = [23, 35, 47, 59, 71, 83, 95, 107];
  assert.deepEqual(r.flow.filter(x => x.month > 7 && x.receipts > 0).map(x => x.month), due);
  for (const month of due) near(r.flow[month].receipts, 4500);
});

test('rascunho de pagamento incompleto não transforma 64% de recebimentos em 100%', () => {
  const m = annualSale();
  m.payment.annual_pct = 0;
  const r = calculateModel(m);
  near(r.flow[0].receipts, 10000);
  near(r.flow[1].receipts, 540);
  near(r.flow.reduce((s, x) => s + x.receipts, 0), 64000);
  assert.ok(r.warnings.some(w => w.includes('soma 64%')));
});

test('modelos anteriores continuam sem reforços e condições novas persistem no modelo', () => {
  const old = normalizeModel(paradiseR07);
  assert.equal(old.payment.annual_pct, 0);
  const stored = normalizeModel(JSON.parse(JSON.stringify(annualSale())));
  assert.equal(stored.payment.annual_pct, 36);
  assert.equal(stored.payment.annual_installments, 8);
  assert.equal(stored.payment.annual_first_month, 12);
  assert.deepEqual(calculateModel(stored).flow, calculateModel(annualSale()).flow);
});

test('Paradise com reforços conserva VGV, custo, resultado e receita total', () => {
  const m = structuredClone(paradiseR07);
  m.payment = annualSale().payment;
  m.schedule = { construction_start_date: '2025-11-01', preconstruction_months: 12, construction_months: 48, discount_rate_annual_pct: 13 };
  m.phases.forEach((p, i) => Object.assign(p, { start_month: [-12, -7, 1][i], units_per_month: [12, 5.625, 6][i] }));
  const r = calculateModel(m);
  near(r.totals.available_vgv, 67859332);
  near(r.totals.total_cost, 52162472.75);
  near(r.totals.profit, 15696859.25);
  near(r.flow.reduce((s, x) => s + x.receipts, 0), r.totals.available_vgv, .05);
  near(r.flow.at(-1).cumulative, r.totals.profit, .05);
  assert.ok(!r.warnings.length);
});

test('relatório padrão inclui percentual, número e vencimento dos reforços', () => {
  const spec = buildFeasibilityModelSpec({ result: calculateModel(annualSale()), today: '2026-12-07' });
  const payment = spec.blocks.find(b => b.title === 'Forma de pagamento');
  assert.match(payment.items.find(i => i.label === 'Reforços anuais').value, /36,00% em 8x de 4,50%/);
  assert.match(payment.items.find(i => i.label === 'Vencimento dos reforços').value, /primeiro 12 meses após a venda; demais a cada 12 meses/);
});
