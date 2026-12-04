import { dateBR, money, number, percent, plural, reportFileName } from '../format.mjs';

const CLASS = { Excelente: 'ok', Bom: 'ok', 'Atenção': 'warn', 'Crítico': 'late', 'Sem histórico': 'open' };
const supplierName = r => r.trade_name || r.legal_name;

/** Indicadores de compras e fornecedores (Suprimentos). */
export function buildProcurementIndicatorsSpec({ scopeLabel, today, from, to, k, cycle, volumes, suppliers }) {
  const evaluated = suppliers.filter(s => s.overall_score != null);
  const ranking = [...evaluated].sort((a, b) => Number(b.overall_score) - Number(a.overall_score));
  return { kicker: 'Suprimentos', title: 'Indicadores de compras e fornecedores', subtitle: scopeLabel, position: `Período ${dateBR(from)} a ${dateBR(to)} · cobertura e estoque na posição de ${dateBR(today)}`,
    tag: k.delayed || k.blockedInvoices || cycle.coverageRisk ? { label: 'Pontos de atenção', tone: 'warn' } : { label: 'Ciclo em dia', tone: 'ok' },
    orientation: 'portrait', fileName: reportFileName('Indicadores de suprimentos', scopeLabel, today), blocks: [
      { type: 'kpis', title: 'Velocidade e competição', items: [
        { label: 'Solicitação → pedido', value: `${number(k.requestToOrder, 1)} dias`, note: plural(k.requestToOrderCount, 'ciclo medido', 'ciclos medidos') },
        { label: 'Pedido → 1ª entrega', value: `${number(k.orderToReceipt, 1)} dias`, note: plural(k.orderToReceiptCount, 'pedido recebido', 'pedidos recebidos') },
        { label: 'Sem cotação / emergencial', value: number(k.noQuotation), tone: k.noQuotation ? 'warn' : undefined, note: `${volumes.orders ? percent(100 * k.noQuotation / volumes.orders) : '0%'} dos pedidos` },
        { label: 'Economia estimada', value: money(k.savings), tone: 'ok', note: 'vencedor × média das propostas' },
      ] },
      { type: 'kpis', title: 'Entrega e qualidade', items: [
        { label: 'Pedidos atrasados', value: number(k.delayed), tone: k.delayed ? 'late' : undefined, note: `${k.partial} com entrega parcial` },
        { label: 'NF-e bloqueadas', value: number(k.blockedInvoices), tone: k.blockedInvoices ? 'late' : undefined, note: 'aguardam correção ou dispensa' },
        { label: 'Divergências abertas', value: number(k.openDivergences), tone: k.openDivergences ? 'warn' : undefined, note: `${number(k.resolutionDays, 1)} dias para resolver` },
        { label: 'Rejeição de materiais', value: percent(k.rejectionRate), tone: k.rejectionRate > 2 ? 'late' : undefined, note: `${number(k.rejectedQty, 3)} ${k.rejectedQty === 1 ? 'unidade rejeitada' : 'unidades rejeitadas'}` },
      ] },
      { type: 'table', title: 'Cobertura do ciclo de materiais', hint: 'planejado, comprometido e realizado',
        columns: [{ label: 'Etapa', width: .45 }, { label: 'Valor', align: 'right', width: .3 }, { label: '% do planejado', align: 'right', width: .25 }],
        rows: [['Planejado a comprar', cycle.planned], ['Comprometido (pedidos)', cycle.committed], ['Recebido', cycle.received], ['Faturado', cycle.invoiced], ['Estoque atual', cycle.stock]]
          .map(([label, v], i) => ({ key: String(i), cells: [{ text: label, strong: i === 0 }, { text: money(v), strong: true }, cycle.planned ? percent(100 * v / cycle.planned) : '—'] })) },
      { type: 'alerts', items: [
        { label: 'Riscos de falta de material', value: plural(cycle.coverageRisk, 'insumo', 'insumos'), tone: cycle.coverageRisk ? 'late' : 'ok', note: 'ruptura, crítico ou comprar agora' },
        { label: 'Solicitações abertas', value: number(volumes.openRequests), note: 'no período' },
        { label: 'Quantidade consumida', value: number(cycle.consumed, 3), note: 'material aplicado na obra' },
      ] },
      { type: 'table', title: 'Volumes processados no período',
        columns: [{ label: 'Fluxo', width: .5 }, { label: 'Quantidade', align: 'center', width: .2 }, { label: 'Valor', align: 'right', width: .3 }],
        rows: [['Solicitações', volumes.requests, null], ['Cotações', volumes.quotations, null], ['Pedidos', volumes.orders, volumes.ordersValue], ['Recebimentos', volumes.receipts, volumes.receiptsValue], ['NF-e', volumes.invoices, volumes.invoicesValue], ['Fornecedores avaliados', evaluated.length, null]]
          .map(([label, n, v], i) => ({ key: String(i), cells: [{ text: label, strong: true }, number(n), v == null ? { text: '—', tone: 'muted' } : money(v)] })) },
      { type: 'table', title: 'Desempenho dos fornecedores', hint: ranking.length ? 'melhores e piores notas da obra' : 'sem fornecedores avaliados',
        columns: [{ label: '#', align: 'center', width: .06 }, { label: 'Fornecedor', width: .42 }, { label: 'Nota', align: 'center', width: .1 }, { label: 'Pedidos', align: 'center', width: .1 }, { label: 'Valor pedido', align: 'right', width: .18 }, { label: 'Classe', align: 'center', width: .14 }],
        rows: (ranking.length > 12 ? [...ranking.slice(0, 6), ...ranking.slice(-6)] : ranking).map(s => ({ key: s.supplier_id, cells: [String(ranking.indexOf(s) + 1), { text: supplierName(s), strong: true }, { text: number(s.overall_score, 1), strong: true }, number(s.order_count), money(s.ordered_value), { text: s.classification, chip: true, tone: CLASS[s.classification] ?? 'open' }] })),
        empty: 'Ainda não existem fornecedores com pedidos suficientes.' },
      { type: 'notes', title: 'Critérios', items: ['O período se aplica aos fluxos concluídos (solicitações, cotações, pedidos, recebimentos e NF-e); cobertura e estoque refletem o saldo atual.', 'O ranking completo com todos os critérios está no relatório Desempenho de fornecedores.'] },
    ] };
}

/** Desempenho de fornecedores: nota por critério e evidências. */
export function buildSupplierPerformanceSpec({ scopeLabel, today, rows, totals, filtersLabel }) {
  const pct = (a, b) => b ? percent(100 * a / b, 0) : '—';
  return { kicker: 'Suprimentos · Fornecedores', title: 'Desempenho de fornecedores', subtitle: scopeLabel, position: `Posição em ${dateBR(today)}${filtersLabel ? ` · ${filtersLabel}` : ''}`,
    orientation: 'landscape', fileName: reportFileName('Desempenho de fornecedores', scopeLabel, today), blocks: [
      { type: 'kpis', title: 'Resumo', items: [
        { label: 'Fornecedores avaliados', value: number(totals.evaluated), note: `${totals.withoutHistory} sem histórico` },
        { label: 'Nota média', value: number(totals.average, 1), tone: 'dark', note: 'escala de 0 a 100' },
        { label: 'Excelentes', value: number(totals.excellent), tone: 'ok', note: 'nota igual ou acima de 90' },
        { label: 'Críticos', value: number(totals.critical), tone: totals.critical ? 'late' : undefined, note: `${number(totals.rejected, 3)} ${totals.rejected === 1 ? 'unidade rejeitada' : 'unidades rejeitadas'}` },
      ] },
      { type: 'table', title: 'Ranking da obra', hint: `${plural(rows.length, 'fornecedor', 'fornecedores')} · pesos: pontualidade 30% · entrega 20% · qualidade 20% · preço 15% · resolução 10% · documentos 5%`, dense: rows.length > 25,
        columns: [{ label: '#', align: 'center', width: .04 }, { label: 'Fornecedor', width: .22 }, { label: 'Nota', align: 'center', width: .06 }, { label: 'Pontualidade', align: 'center', width: .08 }, { label: 'Entrega', align: 'center', width: .07 }, { label: 'Qualidade', align: 'center', width: .07 }, { label: 'Preço', align: 'center', width: .06 }, { label: 'Resolução', align: 'center', width: .07 }, { label: 'Documentos', align: 'center', width: .08 }, { label: 'Evidências', width: .15 }, { label: 'Classe', align: 'center', width: .1 }],
        rows: rows.map((s, i) => ({ key: s.supplier_id, tone: s.classification === 'Crítico' ? 'late' : undefined, cells: [String(i + 1), { text: supplierName(s), strong: true, sub: s.category || undefined }, { text: number(s.overall_score, 1), strong: true },
          number(s.punctuality_score, 0), number(s.completeness_score, 0), number(s.quality_score, 0), number(s.price_score, 0), number(s.resolution_score, 0), number(s.documentation_score, 0),
          { text: `${plural(s.order_count, 'pedido', 'pedidos')} · ${money(s.ordered_value)}`, sub: `no prazo ${pct(s.on_time_receipts, s.receipt_count)} · ${plural(Number(s.discrepancy_count), 'divergência', 'divergências')}` },
          { text: s.classification, chip: true, tone: CLASS[s.classification] ?? 'open' }] })),
        empty: 'Nenhum fornecedor para os filtros selecionados.' },
    ] };
}
