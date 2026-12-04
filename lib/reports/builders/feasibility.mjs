import { dateBR, money, number, percent, plural, reportFileName } from '../format.mjs';

const thousand = v => number(Number(v ?? 0) / 1000, 1);
const pctOr = v => v == null || !Number.isFinite(Number(v)) ? '—' : percent(Number(v));

/**
 * Estudo de viabilidade (Incorporação) — A4 horizontal.
 * metrics: calculateFeasibility(...) / approved_metrics; cashflow rows carry `label` (mês).
 */
export function buildFeasibilitySpec({ study, metrics: m, cashflow, unitTypes, constructionAreas = [], today, monthLabel }) {
  const vgv = Number(m.available_vgv ?? 0);
  const share = v => vgv > 0 ? percent(Number(v ?? 0) / vgv * 100) : '—';
  const approved = study.status === 'converted';
  const blocks = [
    { type: 'kpis', title: 'Resumo executivo', items: [
      { label: 'VGV disponível', value: money(m.available_vgv), note: `${plural(Number(m.available_units ?? 0), 'unidade comercializável', 'unidades comercializáveis')}` },
      { label: 'Lucro projetado', value: money(m.profit), tone: Number(m.profit) >= 0 ? 'ok' : 'neg', note: 'após todos os custos estimados' },
      { label: 'Margem', value: pctOr(m.margin_pct), tone: Number(m.margin_pct) >= 20 ? 'ok' : 'warn', note: 'sobre o VGV disponível' },
      { label: 'Exposição máxima', value: money(m.exposure_max), tone: 'dark', note: `maior necessidade de caixa · ${monthLabel(Number(m.exposure_month ?? 0))}` },
    ] },
    { type: 'kpis', items: [
      { label: 'TIR do projeto', value: pctOr(m.irr_annual_pct), note: m.irr_monthly_pct == null ? 'fluxo ainda insuficiente' : `${pctOr(m.irr_monthly_pct)} a.m.` },
      { label: 'VPL', value: money(m.npv), note: `taxa de desconto ${pctOr(study.discount_rate_annual_pct)} a.a.` },
      { label: 'Payback', value: m.payback_month == null ? '—' : monthLabel(Number(m.payback_month)), note: 'retorno acumulado ao caixa positivo' },
      { label: 'Custo total', value: money(m.total_cost), note: `${share(m.total_cost)} do VGV disponível` },
    ] },
    { type: 'kpis', items: [
      { label: 'VGV bruto', value: money(m.gross_vgv), note: plural(Number(m.total_units ?? 0), 'unidade', 'unidades') },
      { label: 'Permuta física', value: money(m.barter_vgv), note: `${plural(Number(m.barter_units ?? 0), 'unidade', 'unidades')} fora do VGV disponível` },
      { label: 'Área construída', value: `${number(m.built_area_m2)} m²`, note: `${number(m.apartment_area_m2)} m² em apartamentos` },
      { label: 'Custo da obra', value: money(m.construction_cost), note: Number(m.built_area_m2) > 0 ? `${money(Number(m.construction_cost) / Number(m.built_area_m2))}/m² médio` : '—' },
    ] },
    { type: 'fields', title: 'Identificação e premissas', items: [
      { label: 'Estudo', value: [study.code, study.name].filter(Boolean).join(' · '), span: 2 },
      { label: 'Cidade', value: [study.city, study.state].filter(Boolean).join('/') || '—' },
      { label: 'Situação', value: approved ? 'Aprovado (baseline congelado)' : 'Em elaboração' },
      { label: 'Início da obra', value: dateBR(study.construction_start_date) },
      { label: 'Prazo de obra', value: study.construction_duration_months ? `${study.construction_duration_months} meses` : '—' },
      { label: 'Regime tributário', value: [study.tax_regime, study.tax_rate_pct != null ? pctOr(study.tax_rate_pct) : null].filter(Boolean).join(' · ') || '—' },
      { label: 'Comissão', value: pctOr(study.commission_pct) },
    ] },
  ];
  if (unitTypes.length) blocks.push({ type: 'table', title: 'Produto', hint: 'tipologias e VGV',
    columns: [{ label: 'Tipologia', width: .3 }, { label: 'Unidades', align: 'center', width: .1 }, { label: 'Permuta', align: 'center', width: .1 }, { label: 'Área privativa', align: 'right', width: .14 }, { label: 'R$/m²', align: 'right', width: .14 }, { label: 'VGV', align: 'right', width: .22 }],
    rows: unitTypes.map(u => ({ key: u.id, cells: [{ text: u.name, strong: true }, String(u.quantity), String(u.barter_units ?? 0), `${number(u.private_area_m2, 2)} m²`, money(u.sale_price_m2), money(Number(u.quantity) * Number(u.private_area_m2) * Number(u.sale_price_m2))] })),
    total: ['Total', String(unitTypes.reduce((n, u) => n + Number(u.quantity), 0)), String(unitTypes.reduce((n, u) => n + Number(u.barter_units ?? 0), 0)), `${number(unitTypes.reduce((n, u) => n + Number(u.quantity) * Number(u.private_area_m2), 0), 2)} m²`, '', money(m.gross_vgv)] });
  const costs = [['Terreno e viabilização', m.land_cost], ['Projetos e aprovações', m.design_cost], ['Obra', m.construction_cost], ['Comercial / comissão', m.commission_cost], ['Marketing', m.marketing_cost], ['Impostos sobre vendas', m.tax_cost], ['Escritório central', m.central_office_cost], ['Financeiro', m.financial_cost], ['Contingência', m.contingency_cost]];
  blocks.push({ type: 'table', title: 'Resultado econômico', hint: 'composição dos custos',
    columns: [{ label: 'Conta', width: .5 }, { label: 'Valor', align: 'right', width: .3 }, { label: '% do VGV disponível', align: 'right', width: .2 }],
    rows: [
      ...costs.map(([label, value]) => ({ key: label, cells: [label, money(value), share(value)] })),
      { key: 'total', tone: 'total', cells: [{ text: 'Custo total', strong: true }, { text: money(m.total_cost), strong: true }, share(m.total_cost)] },
      { key: 'vgv', cells: ['VGV disponível', money(m.available_vgv), '100,0%'] },
    ],
    total: ['Lucro', { text: money(m.profit), tone: Number(m.profit) < 0 ? 'neg' : 'ok' }, pctOr(m.margin_pct)] });
  blocks.push({ type: 'alerts', items: [
    { label: 'Permuta física pelo VGV', value: money(m.barter_vgv), note: 'reduz o VGV disponível' },
    { label: 'Terreno em caixa', value: money(m.land_cost), note: 'desembolsos do terreno e viabilização' },
    { label: 'Carga econômica do terreno', value: money(Number(m.barter_vgv) + Number(m.land_cost)), tone: 'accent', note: Number(m.gross_vgv) > 0 ? `${percent((Number(m.barter_vgv) + Number(m.land_cost)) / Number(m.gross_vgv) * 100)} do VGV bruto` : '' },
  ] });
  if (constructionAreas.length) blocks.push({ type: 'table', title: 'Áreas e custo de obra', columns: [{ label: 'Área', width: .46 }, { label: 'm²', align: 'right', width: .16 }, { label: 'R$/m²', align: 'right', width: .16 }, { label: 'Custo', align: 'right', width: .22 }],
    rows: constructionAreas.map(a => ({ key: a.id, cells: [a.name, number(a.area_m2, 2), money(a.cost_m2), money(Number(a.area_m2) * Number(a.cost_m2))] })) });

  if (cashflow.length) {
    const worst = cashflow.reduce((low, row) => row.cumulative < low.cumulative ? row : low, cashflow[0]);
    blocks.push({ type: 'columns', title: 'Fluxo projetado', hint: `${plural(cashflow.length, 'mês simulado', 'meses simulados')} · caixa do mês e acumulado`,
      series: ['Caixa do mês'], labels: cashflow.map(r => r.label), values: [cashflow.map(r => r.net)], line: { label: 'Acumulado', values: cashflow.map(r => r.cumulative) }, format: 'money' });
    const cols = [['Vendas', 'sales'], ['Receb.', 'receipts'], ['Terreno', 'land'], ['Projetos', 'projects'], ['Obra', 'construction'], ['Comissão', 'commission'], ['Impostos', 'taxes'], ['Marketing', 'marketing'], ['Central', 'centralOffice'], ['Financeiro', 'financial'], ['Conting.', 'contingency'], ['Caixa mês', 'net'], ['Acumulado', 'cumulative']];
    blocks.push({ type: 'table', title: 'Fluxo mensal', hint: 'valores em R$ mil', dense: true, breakBefore: true,
      legend: [{ label: 'Maior necessidade de caixa', tone: 'late' }],
      columns: [{ label: 'Mês', width: .07 }, ...cols.map(([label]) => ({ label, align: 'right' }))],
      rows: cashflow.map(r => ({ key: String(r.month), tone: r === worst ? 'late' : undefined, cells: [{ text: r.label, strong: true }, ...cols.map(([, k]) => k === 'net' || k === 'cumulative' ? { text: thousand(r[k]), strong: k === 'cumulative', tone: r[k] < 0 ? 'neg' : undefined } : thousand(r[k]))] })),
      total: ['Total', ...cols.map(([, k]) => k === 'cumulative' ? thousand(cashflow.at(-1).cumulative) : thousand(cashflow.reduce((t, r) => t + Number(r[k] ?? 0), 0)))] });
  }
  blocks.push({ type: 'notes', title: 'Critérios', items: [
    'A permuta física reduz o VGV disponível; ela aparece como carga econômica do terreno para comparar oportunidades, sem ser somada de novo ao custo.',
    'Exposição máxima = menor saldo acumulado do fluxo projetado (mês de maior necessidade de caixa, destacado no fluxo mensal).',
    approved ? 'Estudo aprovado: valores congelados no baseline econômico do empreendimento.' : 'Estudo em elaboração: valores recalculados a cada alteração das premissas.',
  ] });
  return {
    kicker: 'Incorporação · Viabilidade', title: 'Estudo de viabilidade', subtitle: [study.code, study.name].filter(Boolean).join(' · '),
    position: `Posição em ${dateBR(today)} · ${approved ? 'baseline aprovado' : 'estudo em elaboração'}`,
    tag: Number(m.profit) < 0 ? { label: 'Resultado negativo', tone: 'late' } : approved ? { label: 'Aprovado', tone: 'ok' } : { label: 'Em elaboração', tone: 'warn' },
    orientation: 'landscape', fileName: reportFileName('Estudo de viabilidade', study.name, today), blocks,
  };
}
