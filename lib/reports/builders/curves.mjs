import { dateBR, money, number, percent, plural, reportFileName } from '../format.mjs';

const deviation = v => v === null || v === undefined ? 'Sem marco calculável' : v === 0 ? 'No mês da linha de base' : v > 0 ? `${v} ${v === 1 ? 'mês' : 'meses'} de atraso` : `${Math.abs(v)} ${Math.abs(v) === 1 ? 'mês' : 'meses'} de avanço`;

/** Avanço físico e financeiro (Curva S) — A4 horizontal. */
export function buildCurvesSpec({ scopeLabel, today, baselineLabel, period, budgetTotal, coverage, finalForecast, forecastDeviation, committed, committedPayable, deviations, rows, months, currentKey }) {
  const current = rows.findIndex(r => r.key === currentKey);
  const upToNow = (values) => values.map((v, i) => current >= 0 && i > current ? null : v);
  const lastActual = current >= 0 ? rows[current] : rows.at(-1);
  const physicalGap = lastActual ? Number(lastActual.actualPhysicalAccumulated ?? 0) - Number(lastActual.physicalAccumulated ?? 0) : 0;
  let projectedAcc = 0;
  const blocks = [
    { type: 'kpis', title: 'Resumo', hint: baselineLabel, items: [
      { label: 'Período da linha de base', value: period, note: plural(rows.length, 'competência', 'competências') },
      { label: 'Orçamento', value: money(budgetTotal), note: `${percent(coverage)} distribuído no cronograma` },
      { label: 'Custo final projetado', value: money(finalForecast), tone: forecastDeviation > 0 ? 'neg' : 'ok', note: forecastDeviation > 0 ? `${money(forecastDeviation)} de estouro projetado` : 'sem estouro projetado' },
      { label: 'Comprometido', value: money(committed), tone: 'accent', note: `${money(committedPayable)} em contas abertas` },
    ] },
    { type: 'alerts', items: [
      { label: 'Avanço físico no mês atual', value: lastActual ? `${percent(lastActual.actualPhysicalAccumulated ?? 0)} realizado` : '—', tone: physicalGap < -2 ? 'late' : 'ok', note: lastActual ? `linha de base ${percent(lastActual.physicalAccumulated)} · ${physicalGap >= 0 ? '+' : ''}${number(physicalGap, 1)} p.p.` : '' },
      { label: 'Desvio no marco de 50%', value: deviation(deviations.delayAt50Months), tone: Number(deviations.delayAt50Months ?? 0) > 0 ? 'late' : 'ok', note: 'linha de base × previsão atual' },
      { label: 'Desvio no término', value: deviation(deviations.finishDelayMonths), tone: Number(deviations.finishDelayMonths ?? 0) > 0 ? 'late' : 'ok', note: `custo final ${forecastDeviation >= 0 ? '+' : ''}${money(forecastDeviation)} contra o orçamento` },
    ] },
    { type: 'lines', title: 'Curva S física', hint: '% acumulado por competência', series: ['Linha de base', 'Previsão atual', 'Realizado'], labels: rows.map(r => r.label),
      values: [rows.map(r => Number(r.physicalAccumulated ?? 0)), rows.map(r => Number(r.currentPhysicalAccumulated ?? r.physicalAccumulated ?? 0)), upToNow(rows.map(r => Number(r.actualPhysicalAccumulated ?? 0)))],
      marker: current >= 0 ? { index: current, label: 'hoje' } : undefined, format: 'percent' },
    { type: 'lines', title: 'Curva S financeira', hint: '% do orçamento acumulado', series: ['Linha de base', 'Previsão atual', 'Realizado'], labels: rows.map(r => r.label),
      values: [rows.map(r => Number(r.financialPercent ?? 0)), rows.map(r => Number(r.currentFinancialPercent ?? 0)), upToNow(rows.map(r => Number(r.actualFinancialPercent ?? 0)))],
      marker: current >= 0 ? { index: current, label: 'hoje' } : undefined, format: 'percent' },
    { type: 'table', title: 'Memória mensal', hint: 'físico em % acumulado · financeiro em regime de caixa', dense: true, breakBefore: true,
      legend: [{ label: 'Competência atual', tone: 'hl' }],
      columns: [{ label: 'Competência', width: .07 }, { label: 'Físico base', align: 'right' }, { label: 'Físico atual', align: 'right' }, { label: 'Físico real.', align: 'right' }, { label: 'Linha de base', align: 'right' }, { label: 'Realizado', align: 'right' }, { label: 'Contas abertas', align: 'right' }, { label: 'Comprom. futuro', align: 'right' }, { label: 'A comprometer', align: 'right' }, { label: 'Previsão atual', align: 'right' }, { label: 'Previsão acum.', align: 'right' }],
      rows: rows.map((r, i) => {
        const m = months.get(r.key) ?? {};
        projectedAcc += Number(m.projected ?? 0);
        return { key: r.key, tone: i === current ? 'hl' : undefined, cells: [{ text: r.label, strong: true }, percent(r.physicalAccumulated), percent(r.currentPhysicalAccumulated ?? r.physicalAccumulated), current >= 0 && i > current ? { text: '—', tone: 'muted' } : percent(r.actualPhysicalAccumulated ?? 0),
          money(r.financialMonth), money(m.actual), money(m.committedPayable), money(m.committedFuture), money(m.toCommit), { text: money(m.projected), strong: true }, money(projectedAcc)] };
      }),
      total: ['Total', '', '', '', money(rows.reduce((t, r) => t + Number(r.financialMonth ?? 0), 0)), ...['actual', 'committedPayable', 'committedFuture', 'toCommit', 'projected'].map(k => money(rows.map(r => months.get(r.key) ?? {}).reduce((t, m) => t + Number(m[k] ?? 0), 0))), money(projectedAcc)] },
    { type: 'notes', title: 'Critérios', items: [
      'Linha de base = cronograma aprovado; previsão atual = motor unificado da previsão financeira (realizado + comprometido + a comprometer).',
      'Contas abertas e comprometido futuro não são somados duas vezes: contas a pagar abertas ficam em "Contas abertas"; contratos e pedidos ainda não faturados em "Comprometido futuro".',
    ] },
  ];
  return { kicker: 'Engenharia · Planejamento', title: 'Avanço físico e financeiro', subtitle: `${scopeLabel} · Curva S`, position: `Posição em ${dateBR(today)} · ${baselineLabel}`,
    tag: Number(deviations.finishDelayMonths ?? 0) > 0 || physicalGap < -2 ? { label: 'Atraso projetado', tone: 'late' } : { label: 'No prazo', tone: 'ok' },
    orientation: 'landscape', fileName: reportFileName('Avanço físico e financeiro', scopeLabel, today), blocks };
}
