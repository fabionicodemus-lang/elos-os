import { compactMoney, dateBR, money, number, percent, plural, reportFileName } from '../format.mjs';

const SEVERITY = { high: ['Crítico', 'late'], medium: ['Atenção', 'warn'], low: ['Informativo', 'open'] };

/**
 * Dashboard geral da obra (Diretoria). Sections are null when the user cannot see them.
 */
export function buildDashboardSpec({ scopeLabel, today, status, physical, schedule, cost, commercial, cash, cashMonths, physicalMonths, stages, budget, quality, risks }) {
  const blocks = [];
  const first = [];
  if (physical) first.push({ label: 'Avanço físico', value: percent(physical.actual), tone: physical.actual - physical.planned < -2 ? 'late' : 'ok', note: `previsto ${percent(physical.planned)} · desvio ${physical.actual - physical.planned >= 0 ? '+' : ''}${number(physical.actual - physical.planned, 1)} p.p.` });
  if (schedule) first.push({ label: 'Prazo · SPI', value: schedule.spi === null ? '—' : number(schedule.spi, 2), tone: schedule.spi !== null && schedule.spi < 1 ? 'warn' : undefined, note: schedule.spi === null ? 'cronograma sem linha de base' : schedule.spi >= 1 ? 'ritmo no plano ou acima' : 'ritmo abaixo do previsto' });
  if (cost) first.push({ label: 'Custo · CPI', value: cost.cpi === null ? '—' : number(cost.cpi, 2), tone: cost.cpi !== null && cost.cpi < 1 ? 'warn' : undefined, note: cost.cpi === null ? 'consolide orçamento e custos' : cost.cpi >= 1 ? 'custo favorável ao avanço' : 'custo acima do valor agregado' });
  if (commercial) first.push({ label: 'Vendas · VGV', value: commercial.total ? percent(commercial.sold / commercial.total * 100, 0) : '—', note: commercial.total ? `${commercial.sold} de ${commercial.total} unidades · ${compactMoney(commercial.vgvSold)}` : 'cadastre as unidades' });
  const second = [];
  if (cash) second.push({ label: 'Saldo · próximos 9 meses', value: `${cash.nextNine >= 0 ? '+' : ''}${compactMoney(cash.nextNine)}`, tone: cash.nextNine < 0 ? 'neg' : 'ok', note: cash.nextNine >= 0 ? 'caixa projetado positivo' : 'necessidade de caixa projetada' });
  if (schedule) second.push({ label: 'Folga de prazo', value: schedule.slack === null ? '—' : `${Math.abs(schedule.slack)} dias`, tone: schedule.slack !== null && schedule.slack < 0 ? 'late' : undefined, note: schedule.slack === null ? 'informe a entrega da obra' : schedule.slack >= 0 ? `folga até a entrega${schedule.delivery ? ` (${dateBR(schedule.delivery)})` : ''}` : 'atraso projetado' });
  if (quality) second.push({ label: 'Qualidade · nota', value: quality.score === null ? '—' : number(quality.score, 1), note: quality.firstApproval === null ? 'sem vistorias concluídas' : `${percent(quality.firstApproval, 0)} aprovação na 1ª inspeção` });
  if (quality) second.push({ label: 'Vistorias', value: `${quality.pending} ${quality.pending === 1 ? 'pendente' : 'pendentes'}`, tone: quality.blocked ? 'late' : undefined, note: quality.blocked ? `${plural(quality.blocked, 'serviço bloqueado', 'serviços bloqueados')}` : 'nenhum bloqueio ativo' });
  if (first.length) blocks.push({ type: 'kpis', title: 'Indicadores da obra', items: first });
  if (second.length) blocks.push({ type: 'kpis', items: second });
  if (physical) blocks.push({ type: 'progress', pct: physical.actual, left: `${percent(physical.actual)} executado · previsto ${percent(physical.planned)}`, right: physical.forecast ? `término projetado ${dateBR(physical.forecast)}` : plural(physical.delayed, 'atividade atrasada', 'atividades atrasadas'), tone: physical.actual - physical.planned < -2 ? 'accent' : 'ok' });

  if (risks?.length) blocks.push({ type: 'table', title: 'Pontos críticos', hint: plural(risks.length, 'indicador automático', 'indicadores automáticos'),
    columns: [{ label: 'Nível', align: 'center', width: .12 }, { label: 'Ponto', width: .36 }, { label: 'Detalhe', width: .52 }],
    rows: risks.map(r => ({ key: r.id, cells: [{ text: SEVERITY[r.severity][0], chip: true, tone: SEVERITY[r.severity][1] }, { text: r.title, strong: true }, { text: r.description, tone: 'muted' }] })) });
  else if (risks) blocks.push({ type: 'alerts', items: [{ label: 'Pontos críticos', value: 'Nenhum ponto crítico', tone: 'ok', note: 'todos os indicadores automáticos dentro do plano' }] });

  if (physicalMonths?.length) {
    const current = physicalMonths.findIndex(m => m.current);
    blocks.push({ type: 'lines', title: 'Avanço físico — curva S', hint: '% acumulado · previsto × realizado × reprogramado', series: ['Previsto', 'Realizado', 'Reprogramado'], labels: physicalMonths.map(m => m.label),
      values: [physicalMonths.map(m => m.planned), physicalMonths.map(m => m.actual), physicalMonths.map(m => m.reprogrammed ?? null)], marker: current >= 0 ? { index: current, label: 'hoje' } : undefined, format: 'percent' });
  }
  if (cashMonths?.length) blocks.push({ type: 'columns', title: 'Fluxo de caixa', hint: '3 meses anteriores + 6 projetados', series: ['Entradas', 'Saídas'], labels: cashMonths.map(m => m.label),
    values: [cashMonths.map(m => m.received + m.receivable), cashMonths.map(m => -(m.paid + m.payable))], line: { label: 'Saldo acumulado', values: cashMonths.map(m => m.cumulative) }, format: 'money' });
  if (budget) {
    const value = amount => amount === null ? '—' : money(amount);
    if (budget.rows) blocks.push({ type: 'table', title: 'Orçamento do empreendimento', hint: 'Obra + demais custos · valores cadastrados',
      columns: [{ label: 'Grupo', width: .20 }, { label: 'Orçado', align: 'right', width: .20 }, { label: 'Pago', align: 'right', width: .20 }, { label: 'Comprometido a pagar', align: 'right', width: .20 }, { label: 'Saldo', align: 'right', width: .20 }],
      rows: [...budget.rows, { key: 'total', label: 'Total', budget: budget.total, paid: budget.paid, committed: budget.committed, balance: budget.remaining }].map(row => ({ key: row.key, cells: [{ text: row.label, strong: row.key === 'total' }, value(row.budget), value(row.paid), value(row.committed), { text: value(row.balance), tone: row.balance !== null && row.balance < 0 ? 'neg' : undefined }] })) });
    else blocks.push({ type: 'kpis', title: 'Orçamento', items: [{ label: 'Orçado', value: value(budget.total) }, { label: 'Pago', value: value(budget.paid) }, { label: 'Comprometido a pagar', value: value(budget.committed) }, { label: 'Saldo', value: value(budget.remaining) }] });
    blocks.push({ type: 'notes', title: 'Composição do orçamento', items: [
      'Demais custos incluem terreno, projetos, outorga, vendas, impostos, administração e outros custos da incorporação.',
      'Comprometido corresponde ao saldo dos títulos lançados a pagar. Saldo = orçado menos pago e comprometido; valores negativos indicam excesso.',
      ...(budget.warnings ?? []),
    ] });
  }
  if (commercial) blocks.push({ type: 'alerts', items: [
    { label: 'Unidades vendidas', value: `${commercial.sold} de ${commercial.total}`, tone: 'ok', note: commercial.total ? `${percent(commercial.sold / commercial.total * 100, 0)} vendido` : '' },
    ...(commercial.available !== undefined ? [{ label: 'Disponíveis para venda', value: `${commercial.available} un.`, note: `${commercial.reserved ?? 0} reservadas · ${commercial.barter ?? 0} permutas` }] : []),
    { label: 'VGV vendido', value: money(commercial.vgvSold), note: 'contratos ativos' },
    { label: 'VGV disponível', value: money(commercial.vgvAvailable), tone: 'accent', note: 'estoque a preço de tabela' },
  ] });
  if (stages?.length) blocks.push({ type: 'table', title: 'Avanço por etapa', hint: 'realizado × meta prevista',
    columns: [{ label: 'Etapa', width: .52 }, { label: 'Previsto', align: 'right', width: .16 }, { label: 'Realizado', align: 'right', width: .16 }, { label: 'Desvio', align: 'right', width: .16 }],
    rows: stages.map(s => ({ key: s.key, tone: s.actual - s.planned < -5 ? 'late' : undefined, cells: [{ text: s.label, strong: true }, percent(s.planned), percent(s.actual), { text: `${s.actual - s.planned >= 0 ? '+' : ''}${number(s.actual - s.planned, 1)} p.p.`, tone: s.actual - s.planned < 0 ? 'neg' : 'ok' }] })) });
  blocks.push({ type: 'notes', title: 'Critérios', items: [
    'SPI = avanço realizado ÷ avanço previsto; CPI = valor agregado (orçado × avanço) ÷ custo pago. Acima de 1,00 é favorável.',
    'Saldo dos próximos 9 meses = contas a receber menos contas a pagar com vencimento até o fim do 9º mês.',
    'Pontos críticos são calculados automaticamente a partir dos dados cadastrados no Elos OS.',
  ] });
  return {
    kicker: 'Diretoria', title: 'Dashboard geral da obra', subtitle: scopeLabel,
    position: `Posição em ${dateBR(today)}`,
    tag: status === 'critical' ? { label: 'Situação: crítica', tone: 'late' } : status === 'attention' ? { label: 'Situação: atenção', tone: 'warn' } : { label: 'Dentro do plano', tone: 'ok' },
    orientation: 'portrait', fileName: reportFileName('Dashboard geral da obra', scopeLabel, today), blocks,
  };
}
