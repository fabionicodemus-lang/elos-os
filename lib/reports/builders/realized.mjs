import { dateBR, money, monthYear, percent, plural, reportFileName } from '../format.mjs';

const cents = v => Math.round(Number(v ?? 0) * 100);
const sum = values => values.reduce((t, v) => t + cents(v), 0) / 100;

/**
 * Recebimentos e pagamentos realizados (tela Relatórios Financeiros).
 * movements: realized cash events { id, date, direction: 'in'|'out', party, reference, amount } (estornos negativos).
 */
export function buildRealizedSpec({ scopeLabel, periodLabel, today, totals, buckets, groupingLabel, movements, aging, topClients, topSuppliers, categories, notes = [] }) {
  const t = totals;
  const blocks = [
    { type: 'kpis', title: 'Realizado no período', items: [
      { label: 'Recebido', value: money(t.revenueRealized), tone: 'ok', note: 'entradas efetivas' },
      { label: 'Pago', value: money(t.expenseRealized), note: 'saídas efetivas' },
      { label: 'Resultado realizado', value: money(t.realizedResult), tone: t.realizedResult < 0 ? 'neg' : 'dark', note: 'recebido menos pago' },
      { label: 'Inadimplência da carteira', value: percent(t.delinquencyRate), tone: t.delinquencyRate > 0 ? 'late' : undefined, note: `${money(t.overdueTotal)} vencido no período` },
    ] },
    { type: 'kpis', items: [
      { label: 'A receber', value: money(t.revenueForecast), note: 'carteira em aberto' },
      { label: 'A pagar', value: money(t.expenseForecast), note: 'compromissos em aberto' },
      { label: 'Resultado projetado', value: money(t.projectedResult), tone: t.projectedResult < 0 ? 'neg' : undefined, note: 'receitas totais menos despesas totais' },
      { label: 'Movimentos realizados', value: plural(movements.length, 'movimento', 'movimentos'), note: plural(movements.filter(m => m.amount < 0).length, 'estorno', 'estornos') },
    ] },
  ];
  if (buckets.length) blocks.push({ type: 'columns', title: 'Evolução do realizado', hint: groupingLabel,
    series: ['Recebido', 'Pago'], labels: buckets.map(b => b.label), values: [buckets.map(b => b.revenueRealized), buckets.map(b => -b.expenseRealized)],
    line: { label: 'Resultado acumulado (realizado + previsto)', values: buckets.map(b => b.accumulated) }, format: 'money' });
  blocks.push({ type: 'table', title: 'Evolução financeira consolidada', hint: groupingLabel,
    columns: [{ label: 'Período' }, { label: 'Recebido', align: 'right' }, { label: 'A receber', align: 'right' }, { label: 'Pago', align: 'right' }, { label: 'A pagar', align: 'right' }, { label: 'Resultado', align: 'right' }, { label: 'Acumulado', align: 'right' }],
    rows: buckets.map(b => ({ key: b.key, cells: [{ text: b.label, strong: true }, money(b.revenueRealized), money(b.revenueForecast), money(b.expenseRealized), money(b.expenseForecast),
      { text: money(b.balance), tone: b.balance < 0 ? 'neg' : undefined }, { text: money(b.accumulated), strong: true, tone: b.accumulated < 0 ? 'neg' : undefined }] })),
    total: ['Total', money(t.revenueRealized), money(t.revenueForecast), money(t.expenseRealized), money(t.expenseForecast), money(t.projectedResult), ''] });
  if (aging.some(a => a.amount > 0)) blocks.push({ type: 'bars', title: 'Envelhecimento da carteira vencida', series: ['Saldo vencido'], rows: aging.map(a => ({ label: a.label, note: plural(a.count, 'título', 'títulos'), values: [a.amount] })), format: 'money' });
  blocks.push({ type: 'table', title: 'Maiores saldos a receber por cliente', columns: [{ label: '#', align: 'center', width: .06 }, { label: 'Cliente' }, { label: 'Saldo', align: 'right', width: .24 }],
    rows: topClients.map((c, i) => ({ key: c.id, cells: [String(i + 1), { text: c.name, strong: true }, money(c.amount)] })), empty: 'Não há carteira em aberto.' });
  blocks.push({ type: 'table', title: 'Maiores pagamentos por fornecedor', columns: [{ label: '#', align: 'center', width: .06 }, { label: 'Fornecedor' }, { label: 'Pago', align: 'right', width: .24 }],
    rows: topSuppliers.map((c, i) => ({ key: c.id, cells: [String(i + 1), { text: c.name, strong: true }, money(c.amount)] })), empty: 'Nenhum pagamento realizado.' });
  if (categories.length) blocks.push({ type: 'table', title: 'Composição das receitas por tipo de parcela', columns: [{ label: 'Tipo' }, { label: 'Títulos', align: 'center' }, { label: 'Atualizado', align: 'right' }, { label: 'Recebido', align: 'right' }, { label: 'Em aberto', align: 'right' }],
    rows: categories.map(c => ({ key: c.category, cells: [{ text: c.label, strong: true }, String(c.count), money(c.adjusted), money(c.paid), money(c.open)] })),
    total: ['Total', String(categories.reduce((n, c) => n + c.count, 0)), money(sum(categories.map(c => c.adjusted))), money(sum(categories.map(c => c.paid))), money(sum(categories.map(c => c.open)))] });

  const rows = [];
  let month = null;
  const sorted = [...movements].sort((a, b) => a.date.localeCompare(b.date) || a.direction.localeCompare(b.direction) || String(a.id).localeCompare(String(b.id)));
  for (const m of sorted) {
    const key = m.date.slice(0, 7);
    if (key !== month) {
      month = key;
      const inMonth = sorted.filter(x => x.date.startsWith(key));
      rows.push({ key: `m-${key}`, group: monthYear(`${key}-01`), note: `recebido ${money(sum(inMonth.filter(x => x.direction === 'in').map(x => x.amount)))} · pago ${money(sum(inMonth.filter(x => x.direction === 'out').map(x => x.amount)))}` });
    }
    rows.push({ key: m.id, tone: m.amount < 0 ? 'hl' : undefined, cells: [
      dateBR(m.date),
      { text: m.direction === 'in' ? 'Entrada' : 'Saída', chip: true, tone: m.direction === 'in' ? 'ok' : 'open' },
      { text: m.party, strong: true }, { text: m.reference, tone: 'muted' },
      { text: `${m.amount < 0 ? 'Estorno ' : ''}${money(m.amount)}`, tone: m.amount < 0 ? 'neg' : undefined, strong: true },
    ] });
  }
  blocks.push({ type: 'table', title: 'Recebimentos e pagamentos realizados', hint: `${plural(movements.length, 'movimento', 'movimentos')} em ordem de data`, dense: true, breakBefore: true,
    legend: [{ label: 'Estornos', tone: 'hl' }],
    columns: [{ label: 'Data', width: .1 }, { label: 'Movimento', align: 'center', width: .1 }, { label: 'Cliente / fornecedor', width: .34 }, { label: 'Referência', width: .28 }, { label: 'Valor', align: 'right', width: .18 }],
    rows, empty: 'Nenhum movimento realizado no período.',
    total: ['Saldo realizado', '', '', '', money(t.realizedResult)] });
  blocks.push({ type: 'notes', title: 'Critérios', items: [
    `Período: ${periodLabel}.`,
    'Regime de caixa: baixas parciais e estornos aparecem nas datas registradas no histórico financeiro, sem concentrar o valor na última baixa.',
    'Inadimplência da carteira = saldo vencido sobre toda a carteira em aberto.',
    ...notes,
  ] });
  return {
    kicker: 'Financeiro · Relatórios', title: 'Recebimentos e pagamentos', subtitle: `${scopeLabel} · realizado no período`,
    position: `Posição em ${dateBR(today)} · ${periodLabel}`,
    orientation: 'portrait', fileName: reportFileName('Recebimentos e pagamentos', scopeLabel, today), blocks,
  };
}
