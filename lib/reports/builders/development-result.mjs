import { dateBR, money, number, percent, plural, reportFileName } from '../format.mjs';

const PROJECT_STATUS = { planning: 'Em planejamento', active: 'Em andamento', paused: 'Pausada', completed: 'Concluída', archived: 'Arquivada' };

const signed = v => Math.abs(Number(v)) < 0.005 ? money(0) : `${v > 0 ? '+' : '−'}${money(Math.abs(v))}`;
const signedPp = v => Math.abs(Number(v)) < 0.005 ? '0,0 p.p.' : `${v > 0 ? '+' : '−'}${number(Math.abs(v), 1)} p.p.`;
const tone = (v, good) => Math.abs(v) < 0.005 ? undefined : (v > 0) === good ? 'ok' : 'neg';
const CENTER = { ok: ['Dentro', 'ok'], attention: ['Atenção', 'warn'], over: ['Acima', 'late'], no_budget: ['Sem orçado', 'late'] };

/** Resultado do empreendimento (Incorporação): baseline aprovado × projeção atual. */
export function buildDevelopmentResultSpec({ project, scopeLabel, today, result: r, rows, hasBaseline, costDeviation, costDeviationPct, centers, centersTotals, centersProjectedTotal, rates, taxRegime, warnings }) {
  const health = r.result.health;
  const blocks = [
    { type: 'kpis', title: 'Resultado projetado no encerramento', items: [
      { label: 'Lucro projetado', value: money(r.result.projectedProfit), tone: 'dark', note: 'VGV atual + previsão vigente de custos' },
      { label: 'Margem projetada', value: percent(r.result.projectedMarginPct), tone: r.result.projectedMarginPct < r.baseline.marginPct ? 'warn' : 'ok', note: `baseline ${percent(r.baseline.marginPct)}` },
      { label: 'Desvio de lucro', value: signed(r.result.profitDeviation), tone: tone(r.result.profitDeviation, true), note: `${signedPp(r.result.marginDeviationPct)} de margem` },
      { label: 'Lucro do baseline', value: money(r.baseline.profit), note: hasBaseline ? 'estudo de viabilidade aprovado' : 'sem baseline vinculado' },
    ] },
    { type: 'kpis', title: 'Vendas e caixa', items: [
      { label: 'VGV vendido', value: money(r.commercial.soldVgv), tone: 'ok', note: plural(r.commercial.soldUnits, 'unidade ativa', 'unidades ativas') },
      { label: 'Estoque projetado', value: money(r.commercial.inventoryVgv), note: `${r.commercial.availableUnits} previstas · ${r.commercial.readyForSaleUnits ?? 0} disponíveis hoje · ${r.commercial.reservedUnits ?? 0} reservadas · ${r.commercial.barterUnits ?? 0} permutas fora do estoque` },
      { label: 'VGV projetado', value: money(r.commercial.projectedVgv), note: `${signed(r.commercial.vgvDeviation)} vs baseline` },
      { label: 'Ticket médio vendido', value: money(r.commercial.averageSoldTicket), note: `baseline ${money(r.baseline.averageTicket)}` },
    ] },
    { type: 'progress', pct: r.commercial.salesProgressPct, left: `${percent(r.commercial.salesProgressPct)} do estoque comercializável já vendido`, right: `${plural(Number(r.commercial.soldUnits), 'vendida', 'vendidas')} · ${r.commercial.availableUnits} em estoque` },
    { type: 'alerts', items: [
      { label: 'Recebido de clientes', value: money(r.cash.received), tone: 'ok', note: 'baixas financeiras' },
      { label: 'Saldo a receber', value: money(r.cash.receivableOpen), note: 'carteira em aberto' },
      { label: 'Inadimplência', value: money(r.cash.overdue), tone: r.cash.overdue > 0 ? 'late' : undefined, note: plural(r.cash.overdueCount, 'parcela vencida', 'parcelas vencidas') },
    ] },
    { type: 'table', title: 'Baseline × projeção atual', hint: 'visão gerencial do empreendimento (não é DRE contábil)',
      columns: [{ label: 'Indicador', width: .4 }, { label: 'Baseline', align: 'right', width: .2 }, { label: 'Projeção atual', align: 'right', width: .2 }, { label: 'Desvio', align: 'right', width: .2 }],
      rows: rows.map(row => ({ key: row.label, tone: row.strong ? 'total' : undefined, cells: [{ text: row.label, strong: row.strong }, money(row.baseline), money(row.current), { text: signed(row.delta), tone: tone(row.delta, row.good), strong: row.strong }] })),
      total: ['Margem', percent(r.baseline.marginPct), percent(r.result.projectedMarginPct), { text: signedPp(r.result.marginDeviationPct), tone: tone(r.result.marginDeviationPct, true) }] },
    { type: 'table', title: 'Caixa realizado e custo da obra até o fim',
      columns: [{ label: 'Caixa realizado', width: .3 }, { label: 'Valor', align: 'right', width: .2 }, { label: 'Obra (previsão financeira)', width: .3 }, { label: 'Valor', align: 'right', width: .2 }],
      rows: [
        ['Recebido de clientes', r.cash.received, 'Orçamento / referência', r.cost.engineeringBudget || r.baseline.engineeringCost],
        ['Pago pelo empreendimento', r.cash.paidOut, 'Realizado', r.cost.engineeringActual],
        ['Saldo de caixa realizado', r.cash.cashBalance, 'Comprometido', r.cost.engineeringCommitted],
        ['Contas a receber abertas', r.cash.receivableOpen, 'A contratar', r.cost.engineeringToCommit],
        ['Contas a pagar abertas', r.cash.payableOpen, 'Custo projetado ao final', r.cost.engineeringProjected],
      ].map(([a, av, b, bv], i) => ({ key: String(i), cells: [{ text: a, strong: i === 2 }, { text: money(av), strong: i === 2, tone: i === 2 && av < 0 ? 'neg' : undefined }, { text: b, strong: i === 4 }, { text: money(bv), strong: i === 4 }] })),
      total: ['', '', 'Desvio vs viabilidade', { text: `${signed(costDeviation)} · ${costDeviationPct >= 0 ? '+' : ''}${number(costDeviationPct, 1)}%`, tone: tone(costDeviation, false) }] },
    { type: 'fields', title: 'Empreendimento', items: [
      { label: 'Empreendimento', value: scopeLabel, span: 2 },
      { label: 'Situação', value: PROJECT_STATUS[project?.status ?? ''] ?? project?.status ?? '—' },
      { label: 'Área construída', value: `${number(project?.built_area_m2, 0)} m²` },
      { label: 'Início', value: dateBR(project?.construction_start_date) },
      { label: 'Entrega', value: dateBR(project?.delivery_date) },
      { label: 'Taxa de comissão', value: percent(rates.commissionRate) },
      { label: 'Regime / impostos', value: `${taxRegime ? taxRegime.toUpperCase() : '—'} · ${percent(rates.taxRate)}` },
    ] },
  ];
  if (centers.length) blocks.push({ type: 'table', title: 'Custos de incorporação', hint: 'centros de custo · orçado × apropriado', breakBefore: true,
    dense: true, columns: [{ label: 'Centro', width: .2 }, { label: 'Orçado', align: 'right', width: .105 }, { label: 'Pago', align: 'right', width: .1 }, { label: 'Em aberto', align: 'right', width: .1 }, { label: 'Apropriado', align: 'right', width: .105 }, { label: 'Saldo', align: 'right', width: .1 }, { label: 'Consumo', align: 'right', width: .07 }, { label: 'Status', align: 'center', width: .085 }, { label: 'Projeção', align: 'right', width: .105 }],
    rows: centers.map(c => ({ key: c.serviceId, tone: c.status === 'over' ? 'late' : undefined, cells: [
      { text: `${c.code} · ${c.name}`, strong: true, sub: plural(c.titleCount, 'título', 'títulos') }, money(c.budget), money(c.paid), money(c.open), money(c.appropriated),
      { text: signed(c.balance), tone: tone(c.balance, true) }, percent(c.consumptionPct),
      c.category === 'cancellations' ? { text: 'Grupo próprio', chip: true, tone: 'open' } : { text: CENTER[c.status][0], chip: true, tone: CENTER[c.status][1] }, money(c.projected)] })),
    total: ['Total', money(centersTotals.budget), money(centersTotals.paid), money(centersTotals.open), money(centersTotals.appropriated), signed(centersTotals.balance), '', '', money(centersProjectedTotal)] });
  blocks.push({ type: 'notes', title: 'Critérios e qualidade dos dados', items: [
    'O lucro projetado substitui o custo físico previsto na viabilidade pela previsão financeira atual da obra, atualiza o VGV pelo vendido + estoque e recalcula comissão e impostos.',
    ...(hasBaseline ? [] : ['Sem baseline de viabilidade vinculado: a comparação inicial fica incompleta.']),
    ...warnings,
  ] });
  return {
    kicker: 'Incorporação', title: 'Resultado do empreendimento', subtitle: `${scopeLabel} · baseline × projeção atual`,
    position: `Posição em ${dateBR(today)}`,
    tag: health === 'above' ? { label: 'Acima do baseline', tone: 'ok' } : health === 'attention' ? { label: 'Atenção à margem', tone: 'warn' } : { label: 'Abaixo do baseline', tone: 'late' },
    orientation: 'portrait', fileName: reportFileName('Resultado do empreendimento', scopeLabel, today), blocks,
  };
}
