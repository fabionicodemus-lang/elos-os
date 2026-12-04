import { dateBR, money, number, percent, plural, reportFileName } from '../format.mjs';

const TRANSFER = { not_started: 'Não iniciado', documents_pending: 'Documentos', submitted: 'Enviado ao banco', approved: 'Aprovado', contracting: 'Contratação', released: 'Liberado', failed: 'Pendência', cancelled: 'Cancelado' };
const sum = (rows, k) => rows.reduce((t, r) => t + Math.round(Number(r[k] ?? 0) * 100), 0) / 100;

/** Carteira da incorporadora: vendas por cliente e unidade (Comercial). */
export function buildPortfolioSpec({ scopeLabel, today, summary: s, rows, filtersLabel }) {
  const contracted = Number(s.contracted_amount ?? 0), received = Number(s.received_amount ?? 0);
  const blocks = [
    { type: 'kpis', title: 'Carteira contratual', items: [
      { label: 'VGV contratado ativo', value: money(contracted), note: plural(Number(s.active_sales ?? 0), 'venda ativa', 'vendas ativas') },
      { label: 'Recebido', value: money(received), tone: 'ok', note: 'baixado na carteira' },
      { label: 'Inadimplência', value: money(s.overdue_amount), tone: Number(s.overdue_amount) > 0 ? 'late' : undefined, note: plural(Number(s.overdue_installments ?? 0), 'parcela vencida', 'parcelas vencidas') },
      { label: 'Saldo a receber', value: money(s.open_amount), tone: 'dark', note: 'parcelas abertas' },
    ] },
    { type: 'progress', pct: contracted > 0 ? received / contracted * 100 : 0, left: `${percent(contracted > 0 ? received / contracted * 100 : 0)} do VGV contratado já recebido`, right: plural(Number(s.cancelled_sales ?? 0), 'venda cancelada', 'vendas canceladas') },
    { type: 'alerts', items: [
      { label: 'Permutas / dações', value: money(s.barter_amount), tone: 'accent', note: 'aceitas na composição das vendas' },
      { label: 'Repasse pendente', value: number(s.repasse_pending), note: 'processos ainda não liberados' },
      { label: 'Cobrança ativa', value: number(s.collection_open), tone: Number(s.collection_open) > 0 ? 'warn' : undefined, note: 'casos em acompanhamento' },
      { label: 'Distratos em análise', value: number(s.terminations_open), tone: Number(s.terminations_open) > 0 ? 'late' : undefined, note: 'rascunho ou aprovado' },
    ] },
    { type: 'table', title: 'Unidades comercializadas', hint: `${plural(rows.length, 'venda', 'vendas')}${filtersLabel ? ` · ${filtersLabel}` : ''}`, dense: rows.length > 30,
      legend: [{ label: 'Com parcelas vencidas', tone: 'late' }],
      columns: [{ label: 'Venda', width: .1 }, { label: 'Cliente · unidade', width: .24 }, { label: 'Contrato', width: .09 }, { label: 'Valor', align: 'right', width: .12 }, { label: 'Recebido', align: 'right', width: .12 }, { label: 'Em aberto', align: 'right', width: .12 }, { label: 'Vencido', align: 'right', width: .11 }, { label: 'Repasse', align: 'center', width: .1 }],
      rows: rows.map(r => ({ key: r.sale_id, tone: r.sale_status !== 'active' ? 'muted' : Number(r.overdue_amount) > 0 ? 'late' : undefined, cells: [
        { text: r.sale_number, strong: true, sub: dateBR(r.sale_date) },
        { text: r.client_name, strong: true, sub: `Unid. ${r.unit_code}${Number(r.barter_amount) > 0 ? ` · permuta ${money(r.barter_amount)}` : ''}${r.sale_status !== 'active' ? ' · cancelada' : ''}` },
        { text: r.contract_number || '—', sub: r.termination_status ? `Distrato: ${r.termination_status}` : undefined },
        money(r.total_amount), money(r.received_amount), money(r.open_amount),
        Number(r.overdue_amount) > 0 ? { text: money(r.overdue_amount), tone: 'late', strong: true, sub: `${r.overdue_count} parc.` } : { text: '—', tone: 'muted' },
        { text: TRANSFER[r.transfer_status] ?? r.transfer_status, chip: true, tone: r.transfer_status === 'released' ? 'ok' : r.transfer_status === 'failed' ? 'late' : 'open' },
      ] })),
      empty: 'Nenhuma venda encontrada para os filtros atuais.',
      total: ['Total', plural(rows.length, 'venda', 'vendas'), '', money(sum(rows, 'total_amount')), money(sum(rows, 'received_amount')), money(sum(rows, 'open_amount')), money(sum(rows, 'overdue_amount')), ''] },
    { type: 'notes', title: 'Critérios', items: [
      'Valores da carteira financeira das vendas: recebido = baixas registradas; em aberto = saldo atualizado das parcelas; vencido = parcelas em atraso na data da posição.',
      'O espelho de cada venda (composição, correção e extrato de parcelas) é impresso na tela da venda.',
    ] },
  ];
  return {
    kicker: 'Comercial', title: 'Carteira da incorporadora', subtitle: scopeLabel,
    position: `Posição em ${dateBR(today)}${filtersLabel ? ` · ${filtersLabel}` : ''}`,
    tag: Number(s.overdue_amount) > 0 ? { label: `${money(s.overdue_amount)} vencido`, tone: 'late' } : { label: 'Sem atrasos', tone: 'ok' },
    orientation: 'portrait', fileName: reportFileName('Carteira da incorporadora', scopeLabel, today), blocks,
  };
}
