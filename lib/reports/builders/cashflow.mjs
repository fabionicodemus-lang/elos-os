import { compactMoney, money, plural, reportFileName } from '../format.mjs';

/**
 * Fluxo de caixa realizado e projetado (A4 horizontal), from the cash-flow page totals.
 * buckets: { key, label, received, receivable, realized, payable, engineeringProjected, periodBalance, accumulatedBalance, accumulatedCompleteBalance }
 */
export function buildCashflowSpec({ scopeLabel, periodLabel, groupingLabel, today, totals, buckets, entriesCount, filtersLabel, notes = [] }) {
  const t = totals;
  const blocks = [
    { type: 'kpis', title: 'Resumo do período', items: [
      { label: 'Recebido', value: money(t.received), tone: 'ok', note: 'entradas realizadas' },
      { label: 'A receber', value: money(t.toReceive), note: 'carteira em aberto' },
      { label: 'Pago', value: money(t.realizedOut), note: 'saídas realizadas' },
      { label: 'A pagar', value: money(t.toPay), note: 'contas a pagar cadastradas' },
    ] },
    { type: 'kpis', items: [
      { label: 'Projetado Engenharia', value: money(t.engineeringProjected), tone: 'accent', note: 'contratos não faturados + a comprometer' },
      { label: 'Saldo atual', value: money(t.currentBalance), tone: t.currentBalance < 0 ? 'neg' : undefined, note: 'recebido menos pago' },
      { label: 'Saldo projetado', value: money(t.projectedBalance), tone: t.projectedBalance < 0 ? 'neg' : undefined, note: 'sem a projeção da Engenharia' },
      { label: 'Saldo projetado completo', value: money(t.completeProjectedBalance), tone: 'dark', note: 'inclui todas as camadas futuras' },
    ] },
  ];
  if (buckets.length) {
    blocks.push({ type: 'columns', title: 'Entradas, saídas e saldo acumulado', hint: `${groupingLabel} · ${plural(buckets.length, 'período', 'períodos')}`,
      series: ['Recebido', 'A receber', 'Pago', 'A pagar', 'Projetado Engenharia'],
      labels: buckets.map(b => b.label),
      values: [buckets.map(b => b.received), buckets.map(b => b.receivable), buckets.map(b => -b.realized), buckets.map(b => -b.payable), buckets.map(b => -b.engineeringProjected)],
      line: { label: 'Saldo acumulado completo', values: buckets.map(b => b.accumulatedCompleteBalance) },
      format: 'money' });
  }
  const worst = buckets.reduce((low, b) => (low === null || b.accumulatedCompleteBalance < low.accumulatedCompleteBalance ? b : low), null);
  blocks.push({ type: 'table', title: 'Fluxo por período', hint: groupingLabel, breakBefore: buckets.length > 0,
    columns: [{ label: 'Período', width: .08 }, { label: 'Recebido', align: 'right' }, { label: 'A receber', align: 'right' }, { label: 'Pago', align: 'right' }, { label: 'A pagar', align: 'right' }, { label: 'Proj. Engenharia', align: 'right' }, { label: 'Saldo do período', align: 'right' }, { label: 'Acumulado', align: 'right' }, { label: 'Acumulado completo', align: 'right' }],
    rows: buckets.map(b => ({ key: b.key, tone: b === worst && b.accumulatedCompleteBalance < 0 ? 'late' : undefined, cells: [
      { text: b.label, strong: true }, money(b.received), money(b.receivable), money(b.realized), money(b.payable), money(b.engineeringProjected),
      { text: money(b.periodBalance), tone: b.periodBalance < 0 ? 'neg' : undefined },
      { text: money(b.accumulatedBalance), tone: b.accumulatedBalance < 0 ? 'neg' : undefined },
      { text: money(b.accumulatedCompleteBalance), strong: true, tone: b.accumulatedCompleteBalance < 0 ? 'neg' : undefined },
    ] })),
    empty: 'Nenhum lançamento no período.',
    total: ['Total', money(t.received), money(t.toReceive), money(t.realizedOut), money(t.toPay), money(t.engineeringProjected), money(t.projectedBalance), '', money(buckets.at(-1)?.accumulatedCompleteBalance ?? 0)],
  });
  blocks.push({ type: 'notes', title: 'Critérios', items: [
    `Período: ${periodLabel}. ${plural(entriesCount, 'lançamento considerado', 'lançamentos considerados')}${filtersLabel ? ` · ${filtersLabel}` : ''}.`,
    'Projetado Engenharia: somente o comprometido futuro ainda não transformado em conta a pagar e o saldo a comprometer do orçamento; contas a pagar abertas ficam apenas em "A pagar" (sem dupla contagem).',
    'Saldo do fluxo não é saldo bancário. Títulos em aberto entram no vencimento original.',
    ...(worst && worst.accumulatedCompleteBalance < 0 ? [`Maior necessidade de caixa: ${worst.label}, saldo acumulado completo de ${compactMoney(worst.accumulatedCompleteBalance)} (linha destacada).`] : []),
    ...notes,
  ] });
  return {
    kicker: 'Financeiro', title: 'Fluxo de caixa', subtitle: `${scopeLabel} · realizado e projetado`,
    position: `Posição em ${today.split('-').reverse().join('/')} · ${periodLabel} · ${groupingLabel.toLowerCase()}`,
    tag: t.completeProjectedBalance < 0 ? { label: 'Saldo projetado negativo', tone: 'late' } : { label: 'Saldo projetado positivo', tone: 'ok' },
    orientation: 'landscape',
    fileName: reportFileName('Fluxo de caixa', scopeLabel, today),
    blocks,
  };
}
