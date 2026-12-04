import { dateBR, money, number, percent, plural, reportFileName } from '../format.mjs';

const STATUS = { ok: ['Dentro', 'ok'], attention: ['Atenção', 'warn'], over: ['Estourado', 'late'], no_budget: ['Sem orçamento', 'late'], unallocated: ['Sem apropriação', 'warn'] };

/** Custos × orçamento (Engenharia): grupos e centros de custo da revisão selecionada. */
export function buildCostVsBudgetSpec({ scopeLabel, today, budgetLabel, totals: t, totalStatus, groups, ungrouped, filtersLabel }) {
  const statusOf = s => ({ text: STATUS[s]?.[0] ?? s, chip: true, tone: STATUS[s]?.[1] ?? 'open' });
  const used = t.budget > 0 ? (t.paid + t.unpaid) / t.budget * 100 : 0;
  const rows = [];
  const service = r => ({ key: r.id, tone: r.status === 'over' || r.status === 'no_budget' ? 'late' : undefined, cells: [
    { text: `${r.displayCode} · ${r.displayName}` }, money(r.budgetAmount), money(r.payablePaidCost), money(r.unpaidCost),
    { text: r.stockValue ? money(r.stockValue) : '—', tone: r.stockValue ? undefined : 'muted' },
    { text: money(r.balance), tone: r.balance < -0.01 ? 'neg' : undefined, strong: true }, percent(r.consumptionPercent), statusOf(r.status)] });
  for (const { summary: g, children } of groups) {
    rows.push({ key: `g-${g.id}`, tone: 'hl', cells: [
      { text: `${g.code} · ${g.name}`, strong: true, sub: plural(children.length, 'serviço', 'serviços') }, { text: money(g.budgetAmount), strong: true }, { text: money(g.payablePaidCost), strong: true }, { text: money(g.unpaidCost), strong: true },
      money(g.stockValue), { text: money(g.balance), tone: g.balance < -0.01 ? 'neg' : undefined, strong: true }, { text: percent(g.consumptionPercent), strong: true }, statusOf(g.status)] });
    rows.push(...children.map(service));
  }
  if (ungrouped.length) { rows.push({ key: 'ungrouped', group: 'Sem grupo no orçamento' }); rows.push(...ungrouped.map(service)); }
  const blocks = [
    { type: 'kpis', title: 'Resumo da obra', hint: budgetLabel, items: [
      { label: 'Orçamento', value: money(t.budget), note: 'revisão selecionada' },
      { label: 'Total pago', value: money(t.paid), tone: 'ok', note: 'títulos já pagos' },
      { label: 'Total comprometido', value: money(t.unpaid), tone: 'accent', note: 'em aberto, pedidos, medições e consumos' },
      { label: 'Saldo', value: money(t.balance), tone: t.balance < -0.01 ? 'neg' : 'dark', note: `${percent(t.consumptionPercent)} do orçamento consumido` },
    ] },
    { type: 'progress', pct: used, tone: used > 100 ? 'late' : 'dark', left: `${percent(used)} do orçamento pago ou comprometido`, right: `${plural(t.overBudgetCount ?? 0, 'centro estourado', 'centros estourados')} · ${plural(t.attentionCount ?? 0, 'em atenção', 'em atenção')}` },
    { type: 'alerts', items: [
      { label: 'Estoque não aplicado', value: money(t.stockOnHand), note: 'informativo: já está no pago ou comprometido' },
      { label: 'Sem apropriação', value: money(t.unallocated), tone: t.unallocated > 0.01 ? 'warn' : undefined, note: 'custos sem serviço do orçamento (fora do saldo)' },
      { label: 'Situação geral', value: STATUS[totalStatus]?.[0] ?? '—', tone: STATUS[totalStatus]?.[1], note: t.budgetWithoutService > 0 ? `${money(t.budgetWithoutService)} do orçamento sem serviço vinculado` : 'orçamento vinculado aos serviços' },
    ] },
    { type: 'table', title: 'Estrutura do orçamento', hint: `${plural(groups.length, 'grupo', 'grupos')}${filtersLabel ? ` · ${filtersLabel}` : ''}`, dense: true,
      legend: [{ label: 'Subtotal do grupo', tone: 'hl' }, { label: 'Estourado / sem orçamento', tone: 'late' }],
      columns: [{ label: 'Grupo · centro de custo · serviço', width: .32 }, { label: 'Orçamento', align: 'right', width: .1 }, { label: 'Pago', align: 'right', width: .1 }, { label: 'Comprometido', align: 'right', width: .1 }, { label: 'Estoque', align: 'right', width: .08 }, { label: 'Saldo', align: 'right', width: .1 }, { label: 'Consumo', align: 'right', width: .07 }, { label: 'Situação', align: 'center', width: .13 }],
      rows, empty: 'Nenhum centro de custo para os filtros selecionados.',
      total: ['Total da obra', money(t.budget), money(t.paid), money(t.unpaid), money(t.stockOnHand), money(t.balance), percent(t.consumptionPercent), statusOf(totalStatus)] },
    { type: 'notes', title: 'Critérios', items: [
      'Saldo = orçamento − total pago − total comprometido. Comprometido inclui títulos em aberto, saldo de pedidos, medições e consumos ainda não pagos.',
      'Estoque é apenas informativo: o material no almoxarifado já está somado ao pago ou ao comprometido.',
    ] },
  ];
  return { kicker: 'Engenharia · Custos', title: 'Custos × orçamento', subtitle: `${scopeLabel} · ${budgetLabel}`, position: `Posição em ${dateBR(today)}`,
    tag: totalStatus === 'over' ? { label: 'Orçamento estourado', tone: 'late' } : totalStatus === 'attention' ? { label: 'Atenção', tone: 'warn' } : { label: 'Dentro do orçamento', tone: 'ok' },
    orientation: 'portrait', fileName: reportFileName('Custos x orçamento', scopeLabel, today), blocks };
}

/** Curva ABC de serviços ou insumos. */
export function buildAbcSpec({ scopeLabel, today, budgetLabel, kind, rows, summary }) {
  const total = rows.reduce((t, r) => t + Number(r.value), 0);
  const label = kind === 'inputs' ? 'Insumos' : 'Serviços';
  const tones = { A: 'dark', B: 'accent', C: 'open' };
  return {
    kicker: 'Engenharia · Orçamento', title: `Curva ABC de ${label.toLowerCase()}`, subtitle: `${scopeLabel} · ${budgetLabel}`, position: `Posição em ${dateBR(today)} · A até ~80% acumulado · B até ~95% · C restante`,
    orientation: 'portrait', fileName: reportFileName(`Curva ABC de ${label.toLowerCase()}`, scopeLabel, today),
    blocks: [
      { type: 'kpis', title: 'Resumo', items: [
        { label: 'Valor analisado', value: money(total), note: plural(rows.length, 'item', 'itens') },
        { label: 'Classe A', value: plural(summary.A.count, 'item', 'itens'), tone: 'dark', note: `${money(summary.A.value)} · ${total ? percent(summary.A.value / total * 100) : '—'}` },
        { label: 'Classe B', value: plural(summary.B.count, 'item', 'itens'), tone: 'accent', note: `${money(summary.B.value)} · ${total ? percent(summary.B.value / total * 100) : '—'}` },
        { label: 'Classe C', value: plural(summary.C.count, 'item', 'itens'), note: `${money(summary.C.value)} · ${total ? percent(summary.C.value / total * 100) : '—'}` },
      ] },
      { type: 'lines', title: 'Curva de concentração', hint: '% acumulado do valor por item ordenado', series: ['% acumulado'], labels: rows.map(r => String(r.rank)), values: [rows.map(r => r.accumulatedPercentage)], format: 'percent' },
      { type: 'table', title: kind === 'inputs' ? 'Insumos que concentram o custo' : 'Serviços que concentram o orçamento', hint: plural(rows.length, 'item', 'itens'), dense: true,
        columns: [{ label: '#', align: 'center', width: .05 }, { label: 'Classe', align: 'center', width: .07 }, { label: 'Código', width: .1 }, { label: kind === 'inputs' ? 'Insumo' : 'Serviço', width: .32 }, { label: 'Qtd.', align: 'right', width: .08 }, { label: 'Un.', align: 'center', width: .05 }, { label: 'Unitário', align: 'right', width: .1 }, { label: 'Valor', align: 'right', width: .11 }, { label: '%', align: 'right', width: .06 }, { label: '% acum.', align: 'right', width: .06 }],
        rows: rows.map(r => ({ key: r.id, tone: r.classification === 'A' ? 'hl' : undefined, cells: [String(r.rank), { text: r.classification, chip: true, tone: tones[r.classification] }, { text: r.code ?? '—', strong: true }, r.label, number(r.quantity, 2), r.unit, money(r.unitPrice), { text: money(r.value), strong: true }, number(r.percentage, 2), number(r.accumulatedPercentage, 1)] })),
        empty: 'Nenhum item disponível para classificar.', total: ['', '', '', 'Total', '', '', '', money(total), '100', ''] },
    ],
  };
}
