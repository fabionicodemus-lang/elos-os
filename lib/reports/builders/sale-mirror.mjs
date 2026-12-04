import { buildSalePrintPlan } from '../../finance/sale-print-plan.mjs';
import { dateBR, formatTaxId, money, monthYear, number, plural, reportFileName } from '../format.mjs';

/**
 * Espelho de venda (A4 vertical). Values come from buildSaleReport(...).
 * input: { sale, clientName, taxId, unitLabel, projectName, indexLabel, correctionRule, commissionText, report, today }
 */
export function buildSaleMirrorSpec(input) {
  const { report, today } = input;
  const totals = report.total;
  const plan = buildSalePrintPlan(report.rows);
  const paidPct = totals.updated > 0 ? Math.min(100, (totals.received / totals.updated) * 100) : 0;
  const notDue = Math.round((totals.remaining - totals.overdue) * 100) / 100;
  const notDueCount = totals.openCount - totals.overdueCount;
  const blocks = [];

  blocks.push({ type: 'fields', title: 'Dados da venda', items: [
    { label: 'Comprador(a)', value: input.clientName, span: 2 },
    { label: 'CPF / CNPJ', value: formatTaxId(input.taxId) },
    { label: 'Data da venda', value: dateBR(input.sale.sale_date) },
    { label: 'Empreendimento · Unidade', value: `${input.projectName} · ${input.unitLabel}`, span: 2 },
    { label: 'Contrato', value: input.sale.contract_number || 'Sem numeração' },
    { label: 'Índice de reajuste', value: input.indexLabel },
    { label: 'Corretor', value: input.sale.broker_name || '—', span: 2, widenWhenInternalHidden: true },
    { label: 'Comissão', value: input.commissionText, span: 2, internal: true },
  ] });

  blocks.push({ type: 'kpis', title: 'Resumo financeiro', items: [
    { label: 'Valor contratado', value: money(input.sale.total_amount), note: 'Valor original do contrato' },
    { label: 'Valor atualizado', value: money(totals.updated), note: `Correção: ${totals.correction >= 0 ? '+' : '−'}${money(Math.abs(totals.correction))}` },
    { label: 'Total pago', value: money(totals.received), tone: 'ok', note: `${plural(totals.paidCount, 'parcela quitada', 'parcelas quitadas')}${totals.partialCount ? ` · ${totals.partialCount} ${totals.partialCount === 1 ? 'parcial' : 'parciais'}` : ''}` },
    { label: 'Saldo a pagar', value: money(totals.remaining), tone: 'dark', note: plural(totals.openCount, 'parcela em aberto', 'parcelas em aberto') },
  ] });
  blocks.push({ type: 'progress', pct: paidPct, left: `${number(paidPct, 1)}% do valor atualizado já pago`, right: `${totals.paidCount} de ${totals.count} parcelas quitadas` });
  blocks.push({ type: 'alerts', items: [
    { label: 'Em atraso', value: money(totals.overdue), tone: totals.overdue > 0 ? 'late' : undefined,
      note: totals.overdueCount ? `${plural(totals.overdueCount, 'parcela', 'parcelas')} · venc. ${plan.overdueRows.map(item => dateBR(item.row.due_date)).join(', ')}` : 'Nenhuma parcela em atraso' },
    { label: 'Próximo vencimento', value: plan.nextDue ? money(plan.nextDue.values.remaining) : '—', tone: 'accent',
      note: plan.nextDue ? `${dateBR(plan.nextDue.row.due_date)} · ${plan.nextDue.typeLabel.toLowerCase()} ${plan.nextDue.row.sequence_number}/${plan.nextDue.row.sequence_total}` : 'Sem parcelas a vencer' },
    { label: 'A vencer', value: money(notDue),
      note: notDueCount > 0 ? `${plural(notDueCount, 'parcela', 'parcelas')}${plan.lastDue ? ` até ${dateBR(plan.lastDue)}` : ''}` : 'Sem saldo a vencer' },
  ] });

  blocks.push({ type: 'table', title: 'Condição de pagamento', hint: 'composição do plano por tipo de parcela',
    columns: [{ label: 'Tipo' }, { label: 'Parcelas' }, { label: 'Período' }, { label: 'Total original', align: 'right' }, { label: 'Total atualizado', align: 'right' }, { label: 'Pago', align: 'right' }, { label: 'Saldo', align: 'right' }, { label: 'Pagas', align: 'center' }],
    rows: plan.series.map(item => ({ key: item.key, cells: [
      { text: item.label, strong: true },
      item.unitOriginal != null ? `${item.count} × ${money(item.unitOriginal)}` : plural(item.count, 'parcela', 'parcelas'),
      item.count === 1 ? dateBR(item.firstDue) : `${monthYear(item.firstDue)} a ${monthYear(item.lastDue)}`,
      { text: money(item.base), tone: 'muted' }, money(item.updated), money(item.received), { text: money(item.remaining), strong: true }, `${item.paidCount}/${item.count}`,
    ] })),
    empty: 'Nenhuma condição de pagamento cadastrada.',
    total: ['Total', plural(totals.count, 'parcela', 'parcelas'), '', money(totals.base), money(totals.updated), money(totals.received), money(totals.remaining), `${totals.paidCount}/${totals.count}`],
  });
  blocks.push({ type: 'notes', items: [
    `Reajuste: ${input.correctionRule}. Valores atualizados até a data da posição; parcelas pagas mostram o valor efetivamente recebido e o saldo em aberto segue sujeito ao reajuste previsto em contrato até o pagamento.${plan.cancelledCount ? ` ${plural(plan.cancelledCount, 'parcela cancelada não aparece', 'parcelas canceladas não aparecem')} no extrato e não compõe(m) o saldo.` : ''}`,
  ] });

  const rows = [];
  for (const year of plan.years) {
    rows.push({ key: `y-${year.year}`, group: year.year, note: `${plural(year.rows.length, 'parcela', 'parcelas')} · ${money(year.updated)} atualizado${year.paidCount ? ` · ${plural(year.paidCount, 'paga', 'pagas')}` : ''}` });
    for (const item of year.rows) rows.push({ key: item.row.id, tone: item.tone === 'late' ? 'late' : item.highlight ? 'hl' : undefined, cells: [
      { text: String(item.row.sequence_number), strong: true, sub: `/${item.row.sequence_total}` },
      { text: item.typeLabel, tone: item.highlight ? 'accent' : 'muted', strong: item.highlight },
      dateBR(item.row.due_date),
      { text: money(item.values.original), tone: 'muted' },
      money(item.values.updated),
      item.values.paid ? money(item.values.paid) : { text: '—', tone: 'muted' },
      { text: item.row.paid_at ? dateBR(item.row.paid_at) : '—', tone: 'muted' },
      item.values.remaining ? { text: money(item.values.remaining), strong: true } : { text: '—', tone: 'muted' },
      { text: item.statusLabel, chip: true, tone: item.tone === 'paid' ? 'ok' : item.tone },
    ] });
  }
  blocks.push({ type: 'table', title: 'Extrato de parcelas', hint: `${plural(totals.count, 'parcela', 'parcelas')} em ordem de vencimento`, dense: true,
    legend: [{ label: 'Reforços, anuais e demais parcelas extras', tone: 'hl' }, { label: 'Em atraso', tone: 'late' }],
    columns: [{ label: 'Parcela' }, { label: 'Tipo' }, { label: 'Vencimento' }, { label: 'Original', align: 'right' }, { label: 'Atualizado', align: 'right' }, { label: 'Valor pago', align: 'right' }, { label: 'Data pgto.', align: 'center' }, { label: 'Saldo', align: 'right' }, { label: 'Situação', align: 'center' }],
    rows, empty: 'Nenhuma parcela cadastrada para esta venda.',
    total: [{ text: 'Total da venda' }, '', '', money(totals.base), money(totals.updated), money(totals.received), '', money(totals.remaining), ''],
  });

  return {
    kicker: 'Espelho de venda',
    title: `Venda nº ${input.sale.number}`,
    subtitle: `${input.projectName} · ${input.unitLabel}`,
    position: `Posição financeira em ${dateBR(today)} · valores corrigidos pelo ${input.indexLabel}`,
    tag: input.sale.status === 'active' ? { label: 'Venda ativa', tone: 'ok' } : { label: 'Venda cancelada', tone: 'late' },
    orientation: 'portrait',
    fileName: reportFileName(`Espelho de venda ${input.sale.number}`, input.projectName, input.unitLabel, today),
    blocks,
  };
}
