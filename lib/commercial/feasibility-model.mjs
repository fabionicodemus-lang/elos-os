// Estudo de viabilidade — modelo por etapas (versão 2).
// Segue a forma como a incorporação monta o estudo: tipologias, permutas, preço por fase de venda,
// custo de obra por área (área × fator × CUB do mês do estudo, mais acabamentos em R$), despesas
// em % do VGV ou valor fixo, e um fluxo de caixa mensal para TIR, VPL e exposição.
import { monthlyIrr } from './feasibility.mjs';

export const MODEL_VERSION = 2;
export const LIMITS = { rows: 200, text: 300, notes: 4000 };

export const EXPENSE_CATEGORIES = [
  ['land', 'Terreno e outorga', 'no início'],
  ['projects', 'Projetos e aprovações', 'durante a pré-obra'],
  ['marketing', 'Marketing', 'durante as vendas'],
  ['commission', 'Comissões sobre vendas', 'a cada venda'],
  ['taxes', 'Impostos sobre recebimentos', 'a cada recebimento'],
  ['admin', 'Administração e aluguel', 'mensal até a entrega'],
  ['financial', 'Custo financeiro', 'durante a obra'],
  ['other', 'Outras despesas', 'durante a obra'],
];
const CATEGORY_KEYS = EXPENSE_CATEGORIES.map(([key]) => key);

export function defaultModel() {
  return {
    version: MODEL_VERSION,
    info: { name: '', code: '', city: '', state: '', project_type: 'residential', revision: 'R01', base_date: null, notes: '' },
    cub: { index_name: 'CUB-SC R8-N', reference_month: null, value: null },
    schedule: { construction_start_date: null, preconstruction_months: 6, construction_months: 36, discount_rate_annual_pct: 15 },
    payment: { entry_pct: 10, monthly_pct: 40, monthly_installments: 36, annual_pct: 0, annual_installments: 1, annual_first_month: 12, keys_pct: 20, post_keys_pct: 30, post_keys_months: 24 },
    typologies: [{ name: 'Apartamento tipo', quantity: null, area_m2: null, note: '' }],
    barters: [],
    phases: [
      { name: 'Pré-lançamento', price_m2: null, weight_pct: 40, start_month: -3, units_per_month: null },
      { name: 'Lançamento', price_m2: null, weight_pct: 30, start_month: 3, units_per_month: null },
      { name: 'Lote final', price_m2: null, weight_pct: 30, start_month: 18, units_per_month: null },
    ],
    areas: [{ name: 'Térreo', area_m2: null, factor: null, finishes: null }],
    expenses: [
      { name: 'Projetos e despesas iniciais', kind: 'pct', value: 2, category: 'projects' },
      { name: 'Marketing', kind: 'pct', value: 2, category: 'marketing' },
      { name: 'Comissões de vendas', kind: 'pct', value: 5, category: 'commission' },
      { name: 'Impostos (RET)', kind: 'pct', value: 4, category: 'taxes' },
    ],
    assumptions: [],
  };
}

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function txt(v, max = LIMITS.text) { return v == null ? '' : String(v).trim().slice(0, max); }
/** Accepts numbers or pt-BR / plain strings ("8.000,50", "8000.5"). Empty → null. */
export function parseNumber(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim().replace(/\s|R\$|%|m²/g, '');
  if (!s) return null;
  // pt-BR: "8.000,50" or "8.000" (thousands with dots); a lone dot with other than 3 digits is a decimal ("41.8").
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
function num(v, { min = -1e12, max = 1e12, int = false } = {}) {
  const n = parseNumber(v);
  if (n == null) return null;
  const c = Math.min(max, Math.max(min, n));
  return int ? Math.trunc(c) : c;
}
function date(v) { const s = txt(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) ? s : null; }
function rows(list, map) { return (Array.isArray(list) ? list : []).slice(0, LIMITS.rows).filter(isObj).map(map); }

/** Cleans any input into a complete model. Never throws for incomplete drafts; values are clamped. */
export function normalizeModel(input) {
  const d = defaultModel(), p = isObj(input) ? input : {};
  const info = isObj(p.info) ? p.info : {}, cub = isObj(p.cub) ? p.cub : {}, sc = isObj(p.schedule) ? p.schedule : {}, pay = isObj(p.payment) ? p.payment : {};
  const state = txt(info.state, 2).toUpperCase();
  return {
    version: MODEL_VERSION,
    info: {
      name: txt(info.name), code: txt(info.code, 40), city: txt(info.city, 120), state: state.length === 2 ? state : '',
      project_type: ['residential', 'commercial', 'mixed', 'land', 'industrial', 'other'].includes(info.project_type) ? info.project_type : 'residential',
      revision: txt(info.revision, 20), base_date: date(info.base_date), notes: txt(info.notes, LIMITS.notes),
    },
    cub: { index_name: txt(cub.index_name, 80) || d.cub.index_name, reference_month: date(cub.reference_month), value: num(cub.value, { min: 0 }) },
    schedule: {
      construction_start_date: date(sc.construction_start_date),
      preconstruction_months: num(sc.preconstruction_months, { min: 0, max: 60, int: true }) ?? d.schedule.preconstruction_months,
      construction_months: num(sc.construction_months, { min: 1, max: 180, int: true }) ?? d.schedule.construction_months,
      discount_rate_annual_pct: num(sc.discount_rate_annual_pct, { min: -99, max: 500 }) ?? d.schedule.discount_rate_annual_pct,
    },
    payment: {
      entry_pct: num(pay.entry_pct, { min: 0, max: 100 }) ?? 0, monthly_pct: num(pay.monthly_pct, { min: 0, max: 100 }) ?? 0,
      monthly_installments: num(pay.monthly_installments, { min: 1, max: 240, int: true }) ?? 1,
      annual_pct: num(pay.annual_pct, { min: 0, max: 100 }) ?? 0,
      annual_installments: num(pay.annual_installments, { min: 1, max: 20, int: true }) ?? 1,
      annual_first_month: num(pay.annual_first_month, { min: 1, max: 240, int: true }) ?? 12,
      keys_pct: num(pay.keys_pct, { min: 0, max: 100 }) ?? 0, post_keys_pct: num(pay.post_keys_pct, { min: 0, max: 100 }) ?? 0,
      post_keys_months: num(pay.post_keys_months, { min: 1, max: 240, int: true }) ?? 1,
    },
    typologies: rows(p.typologies, r => ({ name: txt(r.name), quantity: num(r.quantity, { min: 0, max: 100000, int: true }), area_m2: num(r.area_m2, { min: 0, max: 1e7 }), note: txt(r.note, 60) })),
    barters: rows(p.barters, r => ({ name: txt(r.name), units: num(r.units, { min: 0, max: 100000, int: true }), area_m2: num(r.area_m2, { min: 0, max: 1e7 }), value: num(r.value, { min: 0 }) })),
    phases: rows(p.phases, r => ({ name: txt(r.name), price_m2: num(r.price_m2, { min: 0, max: 1e7 }), weight_pct: num(r.weight_pct, { min: 0, max: 100 }), start_month: num(r.start_month, { min: -60, max: 240, int: true }), units_per_month: num(r.units_per_month, { min: 0, max: 10000 }) })),
    areas: rows(p.areas, r => ({ name: txt(r.name), area_m2: num(r.area_m2, { min: -1e7, max: 1e7 }), factor: num(r.factor, { min: 0, max: 100 }), finishes: num(r.finishes, { min: 0 }) })),
    expenses: rows(p.expenses, r => ({ name: txt(r.name), kind: r.kind === 'fixed' ? 'fixed' : 'pct', value: num(r.value, { min: 0, max: r.kind === 'fixed' ? 1e12 : 100 }), category: CATEGORY_KEYS.includes(r.category) ? r.category : 'other' })),
    assumptions: (Array.isArray(p.assumptions) ? p.assumptions : []).slice(0, 50).map(a => txt(a, 600)).filter(Boolean),
  };
}

const z = v => (v == null ? 0 : v);
const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;

function constructionWeights(months) {
  const raw = Array.from({ length: months }, (_, i) => Math.sin(Math.PI * (i + 0.5) / months) ** 1.4);
  const total = raw.reduce((a, b) => a + b, 0) || 1;
  return raw.map(v => v / total);
}

/** Static result exactly as the study is read: areas, VGV, cost of works, expenses, profit. */
export function calculateStatic(model) {
  const m = normalizeModel(model);
  const cub = z(m.cub.value);
  const typologies = m.typologies.map(t => ({ ...t, total_area_m2: r2(z(t.quantity) * z(t.area_m2)) }));
  const totalUnits = typologies.reduce((s, t) => s + z(t.quantity), 0);
  const privateArea = r2(typologies.reduce((s, t) => s + t.total_area_m2, 0));
  const barterUnits = m.barters.reduce((s, b) => s + z(b.units), 0);
  const barterArea = r2(m.barters.reduce((s, b) => s + z(b.area_m2), 0));
  const barterValue = r2(m.barters.reduce((s, b) => s + z(b.value), 0));
  const commercialArea = r2(Math.max(0, privateArea - barterArea));
  const availableUnits = Math.max(0, totalUnits - barterUnits);

  const weightTotal = m.phases.reduce((s, p) => s + z(p.weight_pct), 0);
  const phases = m.phases.map(p => ({ ...p, revenue: r2(commercialArea * z(p.price_m2) * z(p.weight_pct) / 100) }));
  const availableVgv = r2(phases.reduce((s, p) => s + p.revenue, 0));
  const averagePrice = commercialArea > 0 ? availableVgv / commercialArea : 0;
  const grossVgv = r2(availableVgv + barterValue);

  const areas = m.areas.map(a => {
    const construction = r2(z(a.area_m2) * z(a.factor) * cub);
    return { ...a, construction, total: r2(construction + z(a.finishes)) };
  });
  const builtArea = r2(areas.reduce((s, a) => s + z(a.area_m2), 0));
  const constructionOnly = r2(areas.reduce((s, a) => s + a.construction, 0));
  const finishes = r2(areas.reduce((s, a) => s + z(a.finishes), 0));
  const works = r2(constructionOnly + finishes);

  const expenses = m.expenses.map(e => ({ ...e, amount: r2(e.kind === 'pct' ? availableVgv * z(e.value) / 100 : z(e.value)) }));
  const byCategory = Object.fromEntries(CATEGORY_KEYS.map(k => [k, r2(expenses.filter(e => e.category === k).reduce((s, e) => s + e.amount, 0))]));
  const expensesTotal = r2(expenses.reduce((s, e) => s + e.amount, 0));
  const totalCost = r2(works + expensesTotal);
  const profit = r2(availableVgv - totalCost);
  const marginPct = availableVgv > 0 ? profit / availableVgv * 100 : 0;

  const warnings = [];
  if (!cub) warnings.push('Informe o valor do CUB do mês do estudo para calcular o custo de construção.');
  if (m.phases.length && Math.abs(weightTotal - 100) > 0.001) warnings.push(`Os pesos das fases somam ${weightTotal.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%; o correto é 100%.`);
  if (barterArea > privateArea) warnings.push('A área permutada é maior que a área privativa total.');
  if (barterUnits > totalUnits) warnings.push('Há mais unidades permutadas do que unidades no produto.');
  const pay = m.payment, payTotal = pay.entry_pct + pay.monthly_pct + pay.annual_pct + pay.keys_pct + pay.post_keys_pct;
  if (Math.abs(payTotal - 100) > 0.001) warnings.push(`A forma de pagamento soma ${payTotal.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%; o correto é 100%.`);
  if (typologies.some(t => t.quantity == null || t.area_m2 == null)) warnings.push('Há tipologias sem quantidade ou área.');
  if (m.areas.some(a => a.area_m2 == null || a.factor == null)) warnings.push('Há áreas de obra sem área ou fator.');
  if (m.phases.some(p => p.price_m2 == null)) warnings.push('Há fases de venda sem preço por m².');

  return {
    model: m, typologies, phases, areas, expenses, warnings,
    totals: {
      total_units: totalUnits, barter_units: barterUnits, available_units: availableUnits,
      private_area_m2: privateArea, barter_area_m2: barterArea, commercial_area_m2: commercialArea, built_area_m2: builtArea,
      weight_total_pct: weightTotal, average_price_m2: averagePrice,
      available_vgv: availableVgv, barter_vgv: barterValue, gross_vgv: grossVgv,
      cub, construction_only: constructionOnly, finishes, works,
      construction_cost_m2: builtArea > 0 ? constructionOnly / builtArea : 0, works_cost_m2: builtArea > 0 ? works / builtArea : 0,
      expenses_total: expensesTotal, by_category: byCategory, total_cost: totalCost, profit, margin_pct: marginPct,
      works_pct: availableVgv > 0 ? works / availableVgv * 100 : 0, expenses_pct: availableVgv > 0 ? expensesTotal / availableVgv * 100 : 0,
    },
  };
}

const FLOW_KEYS = ['sales', 'receipts', 'land', 'projects', 'construction', 'finishes', 'commission', 'taxes', 'marketing', 'admin', 'financial', 'other'];
function row(month) { return Object.fromEntries([['month', month], ...FLOW_KEYS.map(k => [k, 0]), ['net', 0], ['cumulative', 0]]); }
function put(flow, month, key, value) { if (!value) return; const i = Math.max(0, Math.trunc(month)); while (flow.length <= i) flow.push(row(flow.length)); flow[i][key] += value; }
function spread(flow, start, months, key, total) { const n = Math.max(1, Math.trunc(months)); for (let i = 0; i < n; i++) put(flow, start + i, key, total / n); }

/** Monthly sales plan: each phase sells its share of the units at its pace, from its start month. */
export function salesPlan(stat) {
  const { model: m, totals: t } = stat;
  const constructionStart = m.schedule.preconstruction_months;
  const plan = [];
  let remaining = t.available_units;
  const phases = stat.phases.filter(p => z(p.weight_pct) > 0);
  phases.forEach((p, idx) => {
    const last = idx === phases.length - 1;
    const units = last ? remaining : Math.min(remaining, Math.round(t.available_units * z(p.weight_pct) / Math.max(t.weight_total_pct, 1e-9)));
    remaining -= units;
    if (units <= 0 && p.revenue <= 0) return;
    const start = Math.max(0, constructionStart + z(p.start_month));
    const pace = z(p.units_per_month) > 0 ? p.units_per_month : Math.max(units, 1);
    const months = Math.max(1, Math.ceil(Math.max(units, 1) / pace));
    for (let i = 0; i < months; i++) {
      const sold = units > 0 ? Math.min(pace, units - pace * i) : 0;
      const share = units > 0 ? sold / units : 1 / months;
      plan.push({ month: start + i, phase: p.name, units: sold, value: p.revenue * share });
    }
  });
  return plan;
}

/** Full calculation: static result + monthly cash flow, TIR, VPL, exposure and payback. */
export function calculateModel(model) {
  const stat = calculateStatic(model);
  const { model: m, totals: t } = stat;
  const pre = m.schedule.preconstruction_months, dur = m.schedule.construction_months;
  const delivery = pre + dur - 1;
  const flow = [];
  for (let i = 0; i <= delivery; i++) flow.push(row(i));

  const plan = salesPlan(stat);
  const salesStart = plan.length ? Math.min(...plan.map(s => s.month)) : pre;
  const salesEnd = plan.length ? Math.max(...plan.map(s => s.month)) : pre;
  const pay = m.payment;
  // Keep the stated percentages even in incomplete drafts; never inflate 64% into 100%.
  const share = k => pay[k] / 100;
  const pct = cat => stat.expenses.filter(e => e.category === cat && e.kind === 'pct').reduce((s, e) => s + z(e.value), 0) / 100;
  const fixed = cat => stat.expenses.filter(e => e.category === cat && e.kind === 'fixed').reduce((s, e) => s + e.amount, 0);

  for (const s of plan) {
    put(flow, s.month, 'sales', s.value);
    put(flow, s.month, 'receipts', s.value * share('entry_pct'));
    if (pay.monthly_pct) spread(flow, s.month + 1, pay.monthly_installments, 'receipts', s.value * share('monthly_pct'));
    if (pay.annual_pct) {
      const installment = s.value * share('annual_pct') / pay.annual_installments;
      for (let i = 0; i < pay.annual_installments; i++) {
        put(flow, s.month + pay.annual_first_month + i * 12, 'receipts', installment);
      }
    }
    const keys = Math.max(delivery, s.month);
    put(flow, keys, 'receipts', s.value * share('keys_pct'));
    if (pay.post_keys_pct) spread(flow, keys + 1, pay.post_keys_months, 'receipts', s.value * share('post_keys_pct'));
  }
  // Percent lines follow the event they depend on; fixed values follow the category timing.
  const commissionRate = pct('commission'), taxRate = pct('taxes');
  for (const s of plan) put(flow, s.month, 'commission', s.value * commissionRate);
  put(flow, s0(plan, pre), 'commission', fixed('commission'));
  const weights = constructionWeights(dur);
  weights.forEach((w, i) => put(flow, pre + i, 'construction', t.construction_only * w));
  const finishStart = pre + Math.floor(dur * 2 / 3);
  spread(flow, finishStart, delivery - finishStart + 1, 'finishes', t.finishes);
  put(flow, 0, 'land', t.by_category.land);
  spread(flow, 0, Math.max(1, pre || 6), 'projects', t.by_category.projects);
  const mkStart = Math.max(0, salesStart - 2);
  spread(flow, mkStart, salesEnd - mkStart + 1, 'marketing', t.by_category.marketing);
  spread(flow, 0, delivery + 1, 'admin', t.by_category.admin);
  spread(flow, pre, dur, 'financial', t.by_category.financial);
  spread(flow, pre, dur, 'other', t.by_category.other);
  const fixedTaxes = fixed('taxes');
  if (fixedTaxes) spread(flow, pre, dur, 'taxes', fixedTaxes);

  let cumulative = 0;
  for (const r of flow) {
    r.taxes += r.receipts * taxRate;
    const out = r.land + r.projects + r.construction + r.finishes + r.commission + r.taxes + r.marketing + r.admin + r.financial + r.other;
    r.net = r.receipts - out;
    cumulative += r.net;
    r.cumulative = cumulative;
  }
  const nets = flow.map(r => r.net);
  const irrMonthly = monthlyIrr(nets);
  const minCash = flow.reduce((min, r) => Math.min(min, r.cumulative), 0);
  const exposureMonth = flow.findIndex(r => Math.abs(r.cumulative - minCash) < 0.01);
  const payback = flow.findIndex((r, i) => i > exposureMonth && r.cumulative >= 0);
  const rate = (1 + m.schedule.discount_rate_annual_pct / 100) ** (1 / 12) - 1;
  const npv = nets.reduce((s, v, i) => s + v / (1 + rate) ** i, 0);

  const metrics = {
    model_version: MODEL_VERSION,
    total_units: t.total_units, barter_units: t.barter_units, available_units: t.available_units,
    apartment_area_m2: t.private_area_m2, barter_area_m2: t.barter_area_m2, commercial_area_m2: t.commercial_area_m2,
    additional_area_m2: Math.max(0, t.built_area_m2 - t.private_area_m2), built_area_m2: t.built_area_m2,
    gross_vgv: t.gross_vgv, barter_vgv: t.barter_vgv, available_vgv: t.available_vgv, base_available_vgv: t.available_vgv,
    average_price_m2: t.average_price_m2, cub_value: t.cub,
    land_cost: t.by_category.land, design_cost: t.by_category.projects,
    construction_cost: t.works, construction_only_cost: t.construction_only, finishes_cost: t.finishes,
    commission_cost: t.by_category.commission, tax_cost: t.by_category.taxes, marketing_cost: t.by_category.marketing,
    central_office_cost: t.by_category.admin, financial_cost: t.by_category.financial, contingency_cost: 0, other_cost: t.by_category.other,
    total_cost: t.total_cost, profit: t.profit, margin_pct: t.margin_pct,
    exposure_max: Math.abs(Math.min(0, minCash)), exposure_month: exposureMonth,
    irr_monthly_pct: irrMonthly == null ? null : irrMonthly * 100,
    irr_annual_pct: irrMonthly == null ? null : ((1 + irrMonthly) ** 12 - 1) * 100,
    npv, payback_month: payback >= 0 ? payback : null, delivery_month: delivery,
    sales_start_month: salesStart, sales_end_month: salesEnd, sales_months: salesEnd - salesStart + 1,
  };
  // v1-compatible cash flow columns (finishes travel with construction; admin is "central"; other is "contingency").
  const cashflow = flow.map(r => ({
    month: r.month, sales: r.sales, receipts: r.receipts, land: r.land, projects: r.projects, construction: r.construction + r.finishes,
    commission: r.commission, taxes: r.taxes, marketing: r.marketing, centralOffice: r.admin, financial: r.financial, contingency: r.other,
    finishes: r.finishes, net: r.net, cumulative: r.cumulative,
  }));
  return { ...stat, plan, flow, metrics, cashflow };
}
function s0(plan, fallback) { return plan.length ? plan[0].month : fallback; }

/** Month label from the construction start date (month 0 = start of pre-construction). */
export function modelMonthLabel(model, month) {
  const start = model?.schedule?.construction_start_date;
  if (!start) return `Mês ${month + 1}`;
  const d = new Date(`${start}T12:00:00`);
  d.setMonth(d.getMonth() - Number(model.schedule.preconstruction_months ?? 0) + month);
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(2)}`;
}

/** Columns kept on the study row so the rest of Elos OS (result, CUB, IA) keeps reading the study. */
export function studyColumns(model) {
  const m = normalizeModel(model);
  const pctOf = cat => Math.min(100, m.expenses.filter(e => e.category === cat && e.kind === 'pct').reduce((s, e) => s + z(e.value), 0));
  const month = m.cub.reference_month ? `${m.cub.reference_month.slice(0, 7)}-01` : null;
  const cubComplete = Boolean(m.cub.index_name && month && m.cub.value);
  return {
    name: m.info.name, code: m.info.code || null, city: m.info.city || null, state: m.info.state || null, project_type: m.info.project_type,
    construction_start_date: m.schedule.construction_start_date, preconstruction_months: m.schedule.preconstruction_months,
    construction_duration_months: m.schedule.construction_months, discount_rate_annual_pct: m.schedule.discount_rate_annual_pct,
    commission_pct: pctOf('commission'), tax_rate_pct: pctOf('taxes'), notes: m.info.notes || null,
    cost_cub_index_name: cubComplete ? m.cub.index_name : null, cost_cub_reference_month: cubComplete ? month : null, cost_cub_base_value: cubComplete ? m.cub.value : null,
    vgv_cub_index_name: cubComplete ? m.cub.index_name : null, vgv_cub_reference_month: cubComplete ? month : null, vgv_cub_base_value: cubComplete ? m.cub.value : null,
  };
}
