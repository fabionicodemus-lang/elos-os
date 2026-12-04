import { dateBR, formatTaxId, money, number, plural, reportFileName } from '../format.mjs';

const CATEGORY = { entry: 'Entrada', monthly: 'Mensal', reinforcement: 'Reforço', keys: 'Chaves', post_keys: 'Pós-chaves', other: 'Parcela' };
const amount = v => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };

/**
 * Inadimplência geral ou por cliente (tela Gestão de Inadimplências).
 * overview: RPC finance_delinquency_overview (todos os devedores);
 * installmentsByClient: Map client_id -> RPC finance_delinquency_installments;
 * client: id do cliente selecionado (relatório individual) ou null.
 */
export function buildDelinquencySpec({ scopeLabel, today, overview, installmentsByClient, client = null, search = '', notes = [] }) {
  const overdue = amount(overview.overdue_amount);
  const aging = [['1 a 30 dias', overview.aging_1_30], ['31 a 60 dias', overview.aging_31_60], ['61 a 90 dias', overview.aging_61_90], ['Acima de 90 dias', overview.aging_91_plus]]
    .map(([label, value]) => ({ label, value: amount(value) }));
  const single = client ? installmentsByClient.get(client) ?? null : null;
  const debtors = (overview.debtors ?? []).filter(d => !client || d.client_id === client);
  const blocks = [];

  if (single) {
    const debtor = debtors[0];
    blocks.push({ type: 'fields', title: 'Cliente', items: [
      { label: 'Cliente', value: single.client_name, span: 2 },
      { label: 'CPF / CNPJ', value: formatTaxId(debtor?.tax_id) },
      { label: 'Atraso máximo', value: debtor ? `${number(debtor.max_days_overdue)} dias` : '—' },
      { label: 'Empreendimento(s)', value: debtor?.projects || scopeLabel, span: 4 },
    ] });
    blocks.push({ type: 'kpis', title: 'Posição do cliente', items: [
      { label: 'Vencido', value: money(single.overdue_amount), tone: 'late', note: plural(Number(single.overdue_installments), 'parcela em atraso', 'parcelas em atraso') },
      { label: 'A vencer', value: money(amount(single.open_amount) - amount(single.overdue_amount)), note: plural(Number(single.open_installments) - Number(single.overdue_installments), 'parcela', 'parcelas') },
      { label: 'Total em aberto', value: money(single.open_amount), tone: 'dark', note: plural(Number(single.open_installments), 'parcela em aberto', 'parcelas em aberto') },
      { label: 'Mais antiga', value: dateBR(debtor?.oldest_due_date), note: debtor ? `${number(debtor.max_days_overdue)} dias de atraso` : '' },
    ] });
  } else {
    blocks.push({ type: 'kpis', title: 'Resumo da inadimplência', items: [
      { label: 'Total vencido', value: money(overdue), tone: 'late', note: 'saldo das parcelas em atraso' },
      { label: 'Clientes inadimplentes', value: number(overview.debtor_count), note: 'com ao menos uma parcela vencida' },
      { label: 'Parcelas vencidas', value: number(overview.overdue_installments), note: 'ainda com saldo a receber' },
      { label: 'Total em aberto', value: money(overview.open_amount), tone: 'dark', note: plural(Number(overview.open_installments), 'parcela vencida e futura', 'parcelas vencidas e futuras') },
    ] });
    const openTotal = amount(overview.open_amount);
    blocks.push({ type: 'progress', pct: openTotal > 0 ? overdue / openTotal * 100 : 0, tone: 'late', left: `${number(openTotal > 0 ? overdue / openTotal * 100 : 0, 1)}% da carteira em aberto está vencida`, right: `posição em ${dateBR(overview.as_of_date || today)}` });
    blocks.push({ type: 'bars', title: 'Há quanto tempo as parcelas estão vencidas', series: ['Saldo vencido'],
      rows: aging.map(a => ({ label: a.label, note: overdue > 0 ? `${number(a.value / overdue * 100, 1)}%` : undefined, values: [a.value] })), format: 'money' });
    blocks.push({ type: 'table', title: 'Inadimplentes por cliente', hint: `${plural(debtors.length, 'cliente', 'clientes')} · maior saldo vencido primeiro${search ? ` · busca "${search}"` : ''}`,
      columns: [{ label: 'Cliente', width: .3 }, { label: 'Empreendimento', width: .2 }, { label: 'Vencidas', align: 'center', width: .08 }, { label: 'Mais antiga', align: 'center', width: .12 }, { label: 'Vencido', align: 'right', width: .15 }, { label: 'Em aberto', align: 'right', width: .15 }],
      rows: debtors.map(d => ({ key: d.client_id, cells: [
        { text: d.client_name, strong: true, sub: d.tax_id ? formatTaxId(d.tax_id) : undefined },
        { text: d.projects || '—', tone: 'muted' },
        `${number(d.overdue_installments)}/${number(d.open_installments)}`,
        { text: dateBR(d.oldest_due_date), sub: `${number(d.max_days_overdue)} dias` },
        { text: money(d.overdue_amount), tone: 'late', strong: true },
        money(d.open_amount),
      ] })),
      empty: 'Nenhum cliente com parcelas vencidas.',
      total: ['Total', '', number(debtors.reduce((n, d) => n + Number(d.overdue_installments), 0)), '', money(debtors.reduce((n, d) => n + amount(d.overdue_amount), 0)), money(debtors.reduce((n, d) => n + amount(d.open_amount), 0))] });
  }

  const detail = [];
  for (const debtor of debtors) {
    const report = installmentsByClient.get(debtor.client_id);
    if (!report) continue;
    const items = (report.installments ?? []).filter(item => single || item.is_overdue);
    if (!items.length) continue;
    if (!single) detail.push({ key: `g-${debtor.client_id}`, group: debtor.client_name, note: `${plural(items.length, 'parcela vencida', 'parcelas vencidas')} · ${money(debtor.overdue_amount)}` });
    for (const item of items) detail.push({ key: item.id, tone: item.is_overdue ? 'late' : undefined, cells: [
      { text: `Unid. ${item.unit_code || '—'}`, strong: true, sub: [item.project_code || item.project_name, item.sale_number ? `Venda ${item.sale_number}` : null].filter(Boolean).join(' · ') },
      { text: `${CATEGORY[item.category] ?? item.category} ${item.sequence_number}/${item.sequence_total}`, sub: item.description || undefined },
      dateBR(item.due_date), money(item.adjusted_amount), amount(item.paid_amount) ? money(item.paid_amount) : { text: '—', tone: 'muted' },
      { text: money(item.balance), strong: true, tone: item.is_overdue ? 'late' : undefined },
      { text: item.is_overdue ? `${number(item.days_overdue)} dias` : 'A vencer', chip: true, tone: item.is_overdue ? 'late' : 'open' },
    ] });
  }
  if (detail.length || single) blocks.push({ type: 'table', title: single ? 'Parcelas em aberto' : 'Parcelas vencidas por cliente', hint: single ? 'vencidas e a vencer' : 'somente parcelas em atraso', dense: true, breakBefore: !single,
    columns: [{ label: 'Unidade', width: .2 }, { label: 'Parcela', width: .22 }, { label: 'Vencimento', width: .1 }, { label: 'Atualizado', align: 'right', width: .13 }, { label: 'Recebido', align: 'right', width: .11 }, { label: 'Saldo', align: 'right', width: .13 }, { label: 'Atraso', align: 'center', width: .11 }],
    rows: detail, empty: 'Nenhuma parcela com saldo em aberto.' });
  blocks.push({ type: 'notes', title: 'Critérios', items: [
    `Posição em ${dateBR(overview.as_of_date || today)}. Valores corrigidos, descontando recebimentos parciais; parcelas quitadas ou canceladas não entram.`,
    ...(client ? [] : ['Os indicadores e as faixas de atraso consideram todo o empreendimento selecionado; a busca por cliente filtra apenas a lista.']),
    ...notes,
  ] });
  const title = single ? 'Inadimplência do cliente' : 'Inadimplência';
  return {
    kicker: 'Financeiro · Cobrança', title, subtitle: single ? `${single.client_name} · ${scopeLabel}` : scopeLabel,
    position: `Posição em ${dateBR(overview.as_of_date || today)}`,
    tag: overdue > 0 || (single && amount(single.overdue_amount) > 0) ? { label: `${money(single ? single.overdue_amount : overdue)} vencido`, tone: 'late' } : { label: 'Sem atrasos', tone: 'ok' },
    orientation: 'portrait',
    fileName: reportFileName(title, single?.client_name, scopeLabel, today),
    blocks,
  };
}
