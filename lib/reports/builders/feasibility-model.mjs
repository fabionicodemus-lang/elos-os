import { dateBR, money, number, percent, plural, reportFileName } from '../format.mjs';
import { EXPENSE_CATEGORIES, modelMonthLabel } from '../../commercial/feasibility-model.mjs';

const m2 = v => `${number(v, 2)} m²`;
const money0 = v => `${v < 0 ? '-' : ''}R$ ${number(Math.abs(Math.round(v)))}`;
const S = (text, extra = {}) => ({ text, ...extra });
const B = text => S(text, { strong: true });
const CATEGORY = Object.fromEntries(EXPENSE_CATEGORIES.map(([k, l]) => [k, l]));

const OUT_KEYS = ['land', 'projects', 'construction', 'finishes', 'commission', 'taxes', 'marketing', 'admin', 'financial', 'other'];
/** Groups the monthly cash flow in buckets (3, 6 or 12 months) so the chart keeps ~16 bars at most. */
function grouped(model, flow) {
  const size = flow.length <= 48 ? 3 : flow.length <= 96 ? 6 : 12;
  const out = [];
  for (let i = 0; i < flow.length; i += size) {
    const part = flow.slice(i, i + size);
    const outflow = part.reduce((s, r) => s + OUT_KEYS.reduce((a, k) => a + r[k], 0), 0);
    out.push({ label: modelMonthLabel(model, i), receipts: part.reduce((s, r) => s + r.receipts, 0), outflow, cumulative: part.at(-1).cumulative });
  }
  return { size, rows: out };
}

/** Calendar-year (or study-year) totals for the cash flow table. */
function yearly(model, flow) {
  const start = model.schedule.construction_start_date;
  const yearOf = i => {
    if (!start) return `Ano ${Math.floor(i / 12) + 1}`;
    const d = new Date(`${start}T12:00:00`); d.setMonth(d.getMonth() - model.schedule.preconstruction_months + i);
    return String(d.getFullYear());
  };
  const map = new Map();
  for (const r of flow) {
    const y = yearOf(r.month), cur = map.get(y) ?? { year: y, sales: 0, receipts: 0, works: 0, expenses: 0, net: 0, cumulative: 0 };
    cur.sales += r.sales; cur.receipts += r.receipts; cur.works += r.construction + r.finishes;
    cur.expenses += OUT_KEYS.filter(k => k !== 'construction' && k !== 'finishes').reduce((a, k) => a + r[k], 0);
    cur.net += r.net; cur.cumulative = r.cumulative; map.set(y, cur);
  }
  return [...map.values()];
}

/**
 * Estudo de viabilidade por etapas (modelo v2) — A4 em pé, mesmo padrão dos relatórios.
 * result = calculateModel(model).
 */
export function buildFeasibilityModelSpec({ result, status = 'draft', today }) {
  const { model, totals: t, metrics: k } = result;
  const info = model.info;
  const label = month => modelMonthLabel(model, month);
  const vgvShare = v => (t.available_vgv > 0 ? percent(v / t.available_vgv * 100) : '—');
  const where = [info.city, info.state].filter(Boolean).join('/');
  const position = [
    info.base_date ? `Base econômica ${dateBR(info.base_date)}` : null,
    info.revision ? `${info.revision} emitida em ${dateBR(today)}` : `Emitido em ${dateBR(today)}`,
    t.cub ? `${model.cub.index_name || 'CUB'} ${money(t.cub)}/m²${model.cub.reference_month ? ` (${model.cub.reference_month.slice(5, 7)}/${model.cub.reference_month.slice(0, 4)})` : ''}` : null,
    'valores nominais',
  ].filter(Boolean).join(' · ');

  const blocks = [
    { type: 'kpis', title: 'Resultado do estudo', items: [
      { label: 'VGV bruto', value: money(t.gross_vgv), note: t.barter_units ? `inclui ${plural(t.barter_units, 'permuta', 'permutas')}` : 'sem permutas' },
      { label: 'VGV disponível', value: money(t.available_vgv), note: plural(t.available_units, 'unidade comercializável', 'unidades comercializáveis') },
      { label: 'Lucro estimado', value: money(t.profit), note: 'após custos e despesas', tone: t.profit >= 0 ? 'ok' : 'neg' },
      { label: 'Margem líquida', value: percent(t.margin_pct, 2), note: 'sobre o VGV disponível', tone: 'dark' },
    ] },
    { type: 'fields', title: 'Resumo do empreendimento', items: [
      { label: 'Área construída', value: m2(t.built_area_m2) },
      { label: 'Área privativa', value: m2(t.private_area_m2) },
      { label: 'Área permutada', value: m2(t.barter_area_m2) },
      { label: 'Área comercializável', value: m2(t.commercial_area_m2) },
      { label: 'Unidades', value: t.barter_units ? `${number(t.total_units)} (${number(t.barter_units)} permutas)` : number(t.total_units) },
      { label: 'Preço médio', value: `${money(t.average_price_m2)}/m²` },
      { label: 'Obra (construção + acabamentos)', value: money(t.works) },
      { label: 'Investimento total', value: money(t.total_cost) },
    ] },
    { type: 'bars', title: 'Destinação do VGV disponível', hint: `${money(t.available_vgv)} em vendas estimadas`, series: ['Valor'], format: 'money', rows: [
      { label: 'Obra e acabamentos', values: [t.works], note: percent(t.works_pct, 2) },
      { label: 'Demais despesas', values: [t.expenses_total], note: percent(t.expenses_pct, 2) },
      { label: 'Lucro estimado', values: [Math.max(0, t.profit)], note: percent(t.margin_pct, 2) },
    ] },
    { type: 'table', title: 'Demonstrativo financeiro', hint: 'receita projetada sobre a área comercializável', columns: [{ label: 'Descrição', width: .46 }, { label: 'Base', width: .27 }, { label: 'Valor', align: 'right', width: .27 }], rows: [
      { cells: ['VGV bruto ponderado', m2(t.private_area_m2), money(t.gross_vgv)] },
      ...(t.barter_vgv ? [{ cells: ['(−) Permuta física', `${plural(t.barter_units, 'un.', 'un.')} · ${m2(t.barter_area_m2)}`, S(`−${money(t.barter_vgv)}`, { tone: 'muted' })] }] : []),
      { cells: [B('VGV disponível'), `${number(t.commercial_area_m2, 2)} m² × ${money(t.average_price_m2)}`, B(money(t.available_vgv))], tone: 'hl' },
      { group: 'Custos e despesas' },
      { cells: ['Construção', t.cub ? `área × fator × ${money(t.cub)}` : 'área × fator × CUB', money(t.construction_only)] },
      { cells: ['Decoração e acabamentos', 'por área', money(t.finishes)] },
      ...result.expenses.map(e => ({ cells: [e.name || CATEGORY[e.category], e.kind === 'pct' ? `${number(e.value ?? 0, 2)}% do VGV disponível` : CATEGORY[e.category], money(e.amount)] })),
      { cells: [B('Total de custos e despesas'), vgvShare(t.total_cost), B(money(t.total_cost))], tone: 'total' },
    ], total: [B(`Lucro líquido estimado · margem ${percent(t.margin_pct, 2)}`), '', S(money(t.profit), { strong: true, tone: t.profit >= 0 ? 'ok' : 'neg' })] },
    { type: 'kpis', title: 'Fluxo de caixa e retorno', hint: `obra de ${plural(model.schedule.construction_months, 'mês', 'meses')}${model.schedule.construction_start_date ? ` a partir de ${dateBR(model.schedule.construction_start_date)}` : ''}`, items: [
      { label: 'TIR do projeto', value: k.irr_annual_pct == null ? '—' : `${number(k.irr_annual_pct, 1)}% a.a.`, note: k.irr_monthly_pct == null ? 'fluxo insuficiente' : `${number(k.irr_monthly_pct, 2)}% a.m.` },
      { label: 'VPL', value: money(k.npv), note: `taxa de ${number(model.schedule.discount_rate_annual_pct, 1)}% a.a.` },
      { label: 'Exposição máxima', value: money(k.exposure_max), note: `em ${label(k.exposure_month)}`, tone: 'late' },
      { label: 'Payback', value: k.payback_month == null ? '—' : label(k.payback_month), note: 'caixa acumulado volta a positivo' },
    ] },
  ];

  const g = grouped(model, result.flow);
  if (g.rows.length > 1) blocks.push({ type: 'columns', breakBefore: true, title: 'Entradas, saídas e saldo acumulado', hint: g.size === 3 ? 'por trimestre' : g.size === 6 ? 'por semestre' : 'por ano', series: ['Recebimentos', 'Pagamentos'], labels: g.rows.map(r => r.label), values: [g.rows.map(r => r.receipts), g.rows.map(r => -r.outflow)], line: { label: 'Saldo acumulado', values: g.rows.map(r => r.cumulative) }, format: 'money' });
  const years = yearly(model, result.flow);
  const sum = key => years.reduce((s, y) => s + y[key], 0);
  blocks.push({ type: 'table', title: 'Fluxo de caixa por ano', hint: `estimativa · ${plural(result.flow.length, 'mês', 'meses')} simulados · vendas de ${label(k.sales_start_month)} a ${label(k.sales_end_month)} · entrega em ${label(k.delivery_month)}`,
    columns: [{ label: 'Ano', width: .1 }, { label: 'Vendas', align: 'right', width: .15 }, { label: 'Recebimentos', align: 'right', width: .15 }, { label: 'Obra', align: 'right', width: .15 }, { label: 'Despesas', align: 'right', width: .15 }, { label: 'Saldo do ano', align: 'right', width: .15 }, { label: 'Acumulado', align: 'right', width: .15 }],
    rows: years.map(y => ({ cells: [y.year, money0(y.sales), money0(y.receipts), money0(y.works), money0(y.expenses), S(money0(y.net), { tone: y.net < 0 ? 'neg' : undefined }), S(money0(y.cumulative), { strong: true, tone: y.cumulative < 0 ? 'neg' : 'ok' })]})),
    total: [B('Total'), B(money0(sum('sales'))), B(money0(sum('receipts'))), B(money0(sum('works'))), B(money0(sum('expenses'))), B(money0(sum('net'))), ''] });

  blocks.push(
    { type: 'table', breakBefore: true, title: 'Produto', hint: plural(t.total_units, 'unidade', 'unidades'), columns: [{ label: 'Tipologia', width: .38 }, { label: 'Unidades', align: 'right', width: .14 }, { label: 'Área unitária', align: 'right', width: .22 }, { label: 'Área privativa total', align: 'right', width: .26 }],
      rows: result.typologies.map(r => ({ cells: [r.name || '—', number(r.quantity ?? 0), S(m2(r.area_m2 ?? 0), r.note ? { sub: r.note } : {}), m2(r.total_area_m2)] })),
      total: [B('Total'), B(number(t.total_units)), '', B(m2(t.private_area_m2))] },
    { type: 'alerts', items: [
      { label: 'Área privativa', value: m2(t.private_area_m2), note: plural(t.total_units, 'unidade', 'unidades') },
      { label: 'Área permutada', value: m2(t.barter_area_m2), note: plural(t.barter_units, 'unidade', 'unidades'), tone: 'accent' },
      { label: 'Área comercializável', value: m2(t.commercial_area_m2), note: plural(t.available_units, 'unidade', 'unidades'), tone: 'ok' },
    ] },
    { type: 'table', title: 'Estratégia comercial', hint: 'preço por fase de venda', columns: [{ label: 'Fase', width: .28 }, { label: 'Preço médio', align: 'right', width: .2 }, { label: 'Peso', align: 'right', width: .1 }, { label: 'Início · ritmo', align: 'right', width: .18 }, { label: 'Receita ponderada', align: 'right', width: .24 }],
      rows: result.phases.map(p => ({ cells: [p.name || '—', `${money(p.price_m2 ?? 0)}/m²`, percent(p.weight_pct ?? 0, 0), S(p.start_month == null ? '—' : label(model.schedule.preconstruction_months + p.start_month), { sub: p.units_per_month ? `${number(p.units_per_month, 1)} un./mês` : undefined }), money(p.revenue)] })),
      total: [B('Total / média ponderada'), B(`${money(t.average_price_m2)}/m²`), B(percent(t.weight_total_pct, 0)), '', B(money(t.available_vgv))] },
  );
  if (result.phases.length > 1) blocks.push({ type: 'bars', title: 'Receita por fase', series: ['Receita'], format: 'money', rows: result.phases.map(p => ({ label: p.name || '—', values: [p.revenue], note: percent(p.weight_pct ?? 0, 0) })) });
  const pay = model.payment;
  blocks.push({ type: 'fields', title: 'Forma de pagamento', items: [
    { label: 'Entrada', value: percent(pay.entry_pct, 0) },
    { label: 'Mensais', value: `${percent(pay.monthly_pct, 0)} em ${pay.monthly_installments}x` },
    ...(pay.annual_pct ? [
      { label: 'Reforços anuais', value: `${percent(pay.annual_pct, 2)} em ${pay.annual_installments}x de ${percent(pay.annual_pct / pay.annual_installments, 2)} da venda` },
      { label: 'Vencimento dos reforços', value: `primeiro ${pay.annual_first_month} meses após a venda; demais a cada 12 meses` },
    ] : []),
    { label: 'Chaves', value: percent(pay.keys_pct, 0) },
    { label: 'Pós-chaves', value: pay.post_keys_pct ? `${percent(pay.post_keys_pct, 0)} em ${pay.post_keys_months}x` : '—' },
  ] });

  blocks.push(
    { type: 'table', breakBefore: true, title: 'Composição do custo de obra', hint: t.cub ? `${model.cub.index_name || 'CUB'} ${money(t.cub)}/m² · construção = área × fator × CUB` : 'construção = área × fator × CUB', dense: true,
      columns: [{ label: 'Pavimento / área', width: .24 }, { label: 'Área', align: 'right', width: .13 }, { label: 'Fator CUB', align: 'right', width: .1 }, { label: 'Construção', align: 'right', width: .18 }, { label: 'Acabamentos', align: 'right', width: .16 }, { label: 'Total', align: 'right', width: .19 }],
      rows: result.areas.map(a => ({ cells: [a.name || '—', m2(a.area_m2 ?? 0), number(a.factor ?? 0, 4), money(a.construction), a.finishes ? money(a.finishes) : '—', money(a.total)], tone: (a.area_m2 ?? 0) < 0 ? 'muted' : undefined })),
      total: [B('Total'), B(m2(t.built_area_m2)), '', B(money(t.construction_only)), B(money(t.finishes)), B(money(t.works))] },
  );
  const topAreas = [...result.areas].filter(a => a.total > 0).sort((a, b) => b.total - a.total).slice(0, 8);
  if (topAreas.length > 1) blocks.push({ type: 'bars', title: 'Custo total por área', hint: 'construção + acabamentos', series: ['Total'], format: 'money', rows: topAreas.map(a => ({ label: a.name || '—', values: [a.total], note: t.works ? percent(a.total / t.works * 100, 1) : '' })) });
  blocks.push({ type: 'alerts', items: [
    { label: 'Construção média', value: `${money(t.construction_cost_m2)}/m²`, note: `sobre ${m2(t.built_area_m2)}` },
    { label: 'Custo médio completo', value: `${money(t.works_cost_m2)}/m²`, note: 'com acabamentos', tone: 'accent' },
    { label: 'Obra sobre o VGV', value: percent(t.works_pct, 2), note: 'construção + acabamentos' },
  ] });

  if (model.barters.length) blocks.push({ type: 'table', title: 'Permutas do terreno', hint: `${plural(t.barter_units, 'unidade', 'unidades')} · ${m2(t.barter_area_m2)}`, columns: [{ label: 'Permutante', width: .4 }, { label: 'Unidades', align: 'right', width: .15 }, { label: 'Área', align: 'right', width: .2 }, { label: 'Valor', align: 'right', width: .25 }],
    rows: model.barters.map(b => ({ cells: [b.name || '—', number(b.units ?? 0), m2(b.area_m2 ?? 0), money(b.value ?? 0)] })),
    total: [B('Total'), B(number(t.barter_units)), B(m2(t.barter_area_m2)), B(money(t.barter_vgv))] });
  const assumptions = model.assumptions.map(a => a.trim()).filter(Boolean);
  if (assumptions.length) blocks.push({ type: 'notes', title: 'Premissas a validar', items: assumptions });
  if (info.notes) blocks.push({ type: 'notes', title: 'Observações', items: [info.notes] });

  return {
    kicker: 'Incorporação · Viabilidade econômica',
    title: 'Estudo de viabilidade',
    subtitle: [info.name, where, info.revision ? `Revisão ${info.revision.replace(/^R/i, '')}` : null].filter(Boolean).join(' · '),
    position,
    tag: status === 'converted' ? { label: 'Baseline aprovado', tone: 'ok' } : { label: `Margem líquida ${percent(t.margin_pct, 2)}`, tone: t.margin_pct >= 0 ? 'ok' : 'late' },
    orientation: 'portrait',
    fileName: reportFileName('Estudo de viabilidade', info.name, info.revision, today),
    blocks,
  };
}
