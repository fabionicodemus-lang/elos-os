// Elos IA — charts derived only from authorized, server-side tool results.
// This module is pure: no SQL, credentials, model output parsing or extra calls.

export const ELOS_IA_MAX_VISUALS = 3;
export const ELOS_IA_MAX_VISUAL_POINTS = 72;
const MAX_AMOUNT = 1_000_000_000_000;
const MAX_NOTES = 8;
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const FORMATS = new Set(["money", "percent", "days", "number"]);
const TONES = new Set(["neutral", "positive", "warning", "danger"]);

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}
function text(value, max = 220) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
}
function finite(value) {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_AMOUNT ? value : null;
}
function nonnegative(value) {
  const number = finite(value);
  return number !== null && number >= 0 ? number : null;
}
function percent(value) {
  const number = finite(value);
  return number !== null && number >= 0 && number <= 100 ? number : null;
}
function round(value) { return Math.round((value + Number.EPSILON) * 100) / 100; }
function date(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}
function month(value) { return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null; }
function monthLabel(value) { return `${MONTHS[Number(value.slice(5, 7)) - 1]}/${value.slice(2, 4)}`; }
function monthEnd(value) { return new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)), 0, 12)).toISOString().slice(0, 10); }
function pointKey(value) { return month(value) || date(value); }
function futurePoint(key, asOfDate) { return key.length === 10 ? key > asOfDate : key > asOfDate.slice(0, 7); }
function dateLabel(value) { return value ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : ""; }
function timestamp(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)) ? value.slice(0, 40) : "";
}
function strings(value, max = MAX_NOTES) {
  return Array.isArray(value) ? [...new Set(value.map((item) => text(item, 400)).filter(Boolean))].slice(0, max) : [];
}
function failed(value) { return !object(value) || "erro" in value || "indisponivel" in value; }
function scopeLabel(value) {
  if (typeof value === "string") return text(value);
  const scope = object(value);
  return scope ? [text(scope.codigo, 50), text(scope.nome, 160)].filter(Boolean).join(" · ") : "";
}
function uniquePoints(rows) {
  const keys = new Set();
  for (const row of rows) {
    if (keys.has(row.key)) return false;
    keys.add(row.key);
  }
  return true;
}
function metric(label, value, format = "money", tone = "neutral") {
  return { label, value, format, tone };
}
function base(result, today, generatedAt, title, sourceLabel) {
  const projectLabel = scopeLabel(result.obra);
  const asOfDate = date(result.data_de_referencia) || date(result.data_de_hoje) || date(today);
  if (!projectLabel || !asOfDate) return null;
  return {
    id: "pending", title, projectLabel, asOfDate, sourceLabel,
    warnings: [], metrics: [], notes: [],
    ...(timestamp(generatedAt) ? { generatedAt: timestamp(generatedAt) } : {}),
  };
}
function costVisual(result, today, generatedAt) {
  const common = base(result, today, generatedAt, "Quanto falta desembolsar", "Orçamento · contas a pagar · contratos");
  const totals = object(result.totais);
  if (!common || failed(totals)) return null;
  const fields = ["orcamento", "realizado_pago", "comprometido_em_contas_a_pagar_abertas", "comprometido_em_contratos_ainda_nao_faturados", "a_comprometer", "custo_projetado_final"];
  const amounts = fields.map((field) => nonnegative(totals[field]));
  if (amounts.some((value) => value === null)) return null;
  const [budget, paid, payable, unbilled, toCommit, projected] = amounts;
  // Refuse a composition that does not reconcile with the official forecast.
  if (Math.abs(paid + payable + unbilled + toCommit - projected) > 0.05 || projected < paid) return null;
  const remaining = round(projected - paid);
  const deviation = finite(totals.estouro_sobre_o_orcamento);
  return {
    ...common, type: "cost-composition", budget, projected, remaining,
    sourceLabel: [common.sourceLabel, text(result.orcamento_usado, 150), text(result.linha_de_base, 150)].filter(Boolean).join(" · "),
    segments: [
      { key: "paid", label: "Pago", value: paid },
      { key: "payable", label: "Contas em aberto", value: payable },
      { key: "unbilled", label: "Contratado a faturar", value: unbilled },
      { key: "toCommit", label: "A comprometer", value: toCommit },
    ],
    metrics: [metric("Falta desembolsar", remaining), metric("Custo final projetado", projected), metric("Orçamento", budget), ...(deviation !== null ? [metric("Desvio do orçamento", deviation, "money", deviation > 0 ? "danger" : "neutral")] : [])],
    warnings: strings(result.avisos_do_motor?.exemplos),
    notes: ["Falta desembolsar inclui contas em aberto, contratos ainda não faturados e orçamento a comprometer. Não é apenas o saldo das contas a pagar.", ...(text(result.filtro_de_servico) ? [`O gráfico e os totais representam a obra inteira. O filtro “${text(result.filtro_de_servico, 120)}” restringe somente a lista de serviços consultada.`] : [])],
  };
}
function scheduleVisual(result, today, generatedAt) {
  const common = base(result, today, generatedAt, "Prazo e avanço físico", "Cronograma · medições de avanço");
  const physical = object(result.fisico_geral);
  const term = object(result.prazo);
  if (!common || failed(physical) || failed(term) || !Array.isArray(result.curva_fisica) || !result.curva_fisica.length) return null;
  const hasMeasurement = Boolean(date(result.ultima_medicao_de_avanco));
  // A long schedule arrives as an explicit, labelled window around today.
  const rawWindow = object(result.curva_janela);
  const curveWindow = rawWindow && month(rawWindow.de) && month(rawWindow.ate) && month(rawWindow.inicio_da_curva) && month(rawWindow.fim_da_curva) && Number.isSafeInteger(rawWindow.meses_na_curva_completa) && rawWindow.meses_na_curva_completa > 0
    ? { from: rawWindow.de, to: rawWindow.ate, firstMonth: rawWindow.inicio_da_curva, lastMonth: rawWindow.fim_da_curva, totalMonths: rawWindow.meses_na_curva_completa }
    : null;
  // Oversized histories are not silently clipped: a shortened S curve changes meaning.
  if (result.curva_fisica.length > ELOS_IA_MAX_VISUAL_POINTS) return null;
  const points = [];
  for (const raw of result.curva_fisica) {
    const row = object(raw);
    const key = row && pointKey(row.key);
    if (!row || !key) return null;
    const planned = row.planned === null ? null : percent(row.planned);
    const actual = row.actual === null ? null : percent(row.actual);
    if (row.planned !== null && planned === null || row.actual !== null && actual === null) return null;
    const closingDate = month(key) ? monthEnd(key) : key;
    if (month(key) && key === common.asOfDate.slice(0, 7)) {
      // The monthly engine's actual uses today's cutoff. Place that point at
      // today, not at month-end, and compare with the matching planned-to-date.
      points.push({ key: common.asOfDate, label: "Hoje", planned: percent(physical.previsto_ate_hoje_pct), actual: hasMeasurement ? percent(physical.realizado_pct) : null, projected: null });
      if (closingDate > common.asOfDate) points.push({ key: closingDate, label: monthLabel(key), planned, actual: null, projected: null });
    } else {
      // There is deliberately no extrapolation or model-authored future series.
      points.push({ key: closingDate, label: text(row.label, 50) || monthLabel(key.slice(0, 7)), planned, actual: futurePoint(closingDate, common.asOfDate) ? null : actual, projected: null });
    }
  }
  if (!uniquePoints(points) || points.length > ELOS_IA_MAX_VISUAL_POINTS) return null;
  const plannedFinish = date(term.termino_linha_de_base);
  const projectedFinish = date(term.termino_projetado);
  const delayDays = plannedFinish && projectedFinish ? finite(term.desvio_de_prazo_dias) : null;
  const warnings = hasMeasurement ? [] : ["Ainda não há medição de avanço registrada. A série realizada não representa um avanço confirmado."];
  return {
    ...common, type: "schedule", plannedFinish, projectedFinish, delayDays,
    ...(curveWindow ? { window: curveWindow } : {}),
    sourceLabel: [common.sourceLabel, text(result.linha_de_base, 150)].filter(Boolean).join(" · "),
    points: points.sort((a, b) => a.key.localeCompare(b.key)).map((row) => hasMeasurement ? row : { ...row, actual: null }),
    metrics: [metric("Previsto até hoje", percent(physical.previsto_ate_hoje_pct), "percent"), metric("Realizado registrado", hasMeasurement ? percent(physical.realizado_pct) : null, "percent"), metric("Desvio das datas registradas", delayDays, "days", delayDays !== null && delayDays > 0 ? "danger" : "neutral")],
    warnings,
    notes: [...(curveWindow ? [`Recorte de ${monthLabel(curveWindow.from)} a ${monthLabel(curveWindow.to)} (12 meses antes e até 6 meses depois de hoje). A curva completa tem ${curveWindow.totalMonths} meses, de ${monthLabel(curveWindow.firstMonth)} a ${monthLabel(curveWindow.lastMonth)}; a escala vertical foi ajustada ao recorte.`] : []), "A curva usa os mesmos pesos físicos do cronograma. O ponto Hoje compara previsto e realizado na mesma data; os demais pontos representam fechamentos mensais.", "O término informado segue as datas cadastradas/reprogramadas. Não é uma extrapolação do ritmo da obra; não há projeção futura inventada.", ...(text(result.filtro_de_texto) ? [`O gráfico e os indicadores representam a obra inteira. O filtro “${text(result.filtro_de_texto, 120)}” restringe somente as listas de atividades.`] : [])],
    ...(plannedFinish ? { periodLabel: `Linha de base: ${dateLabel(plannedFinish)}${projectedFinish ? ` · término registrado: ${dateLabel(projectedFinish)}` : ""}` } : {}),
  };
}
function cashflowVisual(result, today, generatedAt) {
  const common = base(result, today, generatedAt, "Entradas, saídas e saldo projetado", "Contas a receber · contas a pagar · previsão de custos");
  const window = object(result.janela);
  if (!common || !window || !month(window.de) || !month(window.ate) || window.de > window.ate || !Array.isArray(result.meses) || !result.meses.length || result.meses.length > ELOS_IA_MAX_VISUAL_POINTS) return null;
  const engineeringIncluded = result.projecao_da_engenharia === "incluída";
  const points = [];
  for (const raw of result.meses) {
    const row = object(raw);
    const key = row && month(row.mes);
    if (!row || !key || key < window.de || key > window.ate) return null;
    const fields = ["recebido", "a_receber", "pago", "a_pagar", "projetado_engenharia"];
    const amounts = fields.map((field) => nonnegative(row[field]));
    const cumulative = finite(row[engineeringIncluded ? "saldo_acumulado_completo" : "saldo_acumulado"]);
    if (amounts.some((value) => value === null) || cumulative === null) return null;
    const [received, receivable, paid, payable, engineering] = amounts;
    if (!engineeringIncluded && engineering !== 0) return null;
    points.push({ key, label: monthLabel(key), received, receivable, paid, payable, engineering, cumulative });
  }
  if (!uniquePoints(points)) return null;
  points.sort((a, b) => a.key.localeCompare(b.key));
  const minimum = points.reduce((smallest, row) => row.cumulative < smallest.cumulative ? row : smallest);
  const received = round(points.reduce((sum, row) => sum + row.received + row.receivable, 0));
  const outgoing = round(points.reduce((sum, row) => sum + row.paid + row.payable + row.engineering, 0));
  return {
    ...common, type: "cashflow", engineeringIncluded, points,
    periodLabel: `${monthLabel(window.de)} a ${monthLabel(window.ate)}`,
    metrics: [metric("Entradas no período", received), metric("Saídas no período", outgoing), metric(`Menor saldo · ${minimum.label}`, minimum.cumulative, "money", minimum.cumulative < 0 ? "danger" : "neutral")],
    warnings: engineeringIncluded ? [] : [text(result.projecao_da_engenharia, 400) || "Projeção de Engenharia não incluída neste fluxo."],
    notes: ["Saldo calculado pelos lançamentos e pela previsão da obra; não representa saldo bancário conciliado.", "Recebimentos e pagamentos previstos permanecem projeções. Títulos vencidos ficam no mês do vencimento original."],
  };
}
function resultVisual(result, today, generatedAt) {
  const common = base(result, today, generatedAt, "Resultado econômico projetado", "Vendas e estoque · previsão de custos · incorporação");
  const engine = object(result.resultado);
  const commercial = object(engine?.commercial);
  const costs = object(engine?.cost);
  const profit = object(engine?.result);
  if (!common || result.projecao_disponivel !== true || !commercial || !costs || !profit) return null;
  const revenue = nonnegative(commercial.projectedVgv);
  const labels = [
    ["Obra", "engineeringProjected"], ["Comissões", "projectedCommission"],
    ["Tributos", "projectedTaxes"], ["Demais custos", "projectedOtherCost"], ["Distratos", "projectedCancellations"],
  ];
  const values = labels.map(([, key]) => nonnegative(costs[key]));
  const projectedProfit = finite(profit.projectedProfit);
  const margin = finite(profit.projectedMarginPct);
  if (revenue === null || values.some((value) => value === null) || projectedProfit === null || margin === null) return null;
  if (Math.abs(revenue - values.reduce((sum, value) => sum + value, 0) - projectedProfit) > 0.05) return null;
  const baseline = result.baseline_disponivel === true ? object(engine.baseline) : null;
  const baselineMargin = baseline ? finite(baseline.marginPct) : null;
  return {
    ...common, type: "result-waterfall",
    steps: [
      { label: "VGV projetado", kind: "total", value: revenue },
      ...labels.map(([label], index) => ({ label, kind: "delta", value: -values[index] })),
      { label: "Lucro projetado", kind: "total", value: projectedProfit },
    ],
    metrics: [metric("Lucro projetado", projectedProfit, "money", projectedProfit < 0 ? "danger" : "positive"), metric("Margem projetada", margin, "percent"), ...(baselineMargin !== null ? [metric("Margem da viabilidade", baselineMargin, "percent")] : [])],
    warnings: strings([...(Array.isArray(result.avisos) ? result.avisos : []), ...(Array.isArray(engine.warnings) ? engine.warnings : [])]),
    notes: ["Margem econômica projetada da incorporação, não resultado contábil. A composição preserva os cálculos oficiais, sem atribuir impactos de prazo ou desconto que não foram calculados."],
  };
}
function proposalVisual(result, today, generatedAt) {
  const unit = text(result.unidade, 50);
  const proposalNumber = text(result.numero_proposta, 70);
  const common = base(result, today, generatedAt, "Comparação da proposta", ["Propostas e condições de pagamento", proposalNumber].filter(Boolean).join(" · "));
  if (!common || !Array.isArray(result.cenarios) || result.cenarios.length < 2 || result.cenarios.length > 6) return null;
  const rate = result.taxa_desconto_anual_pct === null ? null : finite(result.taxa_desconto_anual_pct);
  if (result.taxa_desconto_anual_pct !== null && rate === null || rate !== null && rate <= -100) return null;
  const valuationDate = date(result.data_base);
  const scenarios = [];
  for (const raw of result.cenarios) {
    const row = object(raw);
    const label = row && text(row.nome, 100);
    const nominal = row && nonnegative(row.valor_nominal);
    const presentValue = row?.valor_presente === null ? null : nonnegative(row?.valor_presente);
    const marginPct = row?.margem_pct === null ? null : finite(row?.margem_pct);
    if (!row || !label || nominal === null || row.valor_presente !== null && presentValue === null || row.margem_pct !== null && marginPct === null) return null;
    if ((rate === null || valuationDate === null) && presentValue !== null) return null;
    scenarios.push({ label, nominal, presentValue, marginPct });
  }
  const comparable = scenarios.every((row) => row.presentValue !== null);
  return {
    ...common, type: "proposal-comparison", discountAnnualPct: rate, valuationDate, scenarios,
    title: `${comparable ? "Comparação em valor presente" : "Comparação nominal da proposta"}${unit ? ` · ${unit}` : ""}`,
    assumptions: strings(result.premissas),
    warnings: strings(result.avisos),
    metrics: scenarios.slice(0, 4).map((row) => metric(`${row.label} · ${comparable ? "valor presente" : "nominal"}`, comparable ? row.presentValue : row.nominal)),
    notes: ["Valor presente e margem só aparecem quando o cálculo possui os dados e as premissas necessárias.", ...(rate === null ? ["Taxa de desconto não definida; valores apresentados sem cálculo de valor presente."] : [])],
    periodLabel: valuationDate === null ? "Data-base não informada" : `Data-base: ${dateLabel(valuationDate)}`,
  };
}

// Realized receipts/payments by month, read from the summary that the PDF
// report tool already computed (same numbers as the PDF; nothing recalculated).
const REPORT_TOOL = "gerar_relatorio_financeiro";
function nextMonth(value) {
  const year = Number(value.slice(0, 4)), monthIndex = Number(value.slice(5, 7));
  return monthIndex === 12 ? `${year + 1}-01` : `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
}
function monthlyFlowVisual(result, args, today, generatedAt) {
  const kind = object(args)?.tipo;
  if (result.pdf_gerado !== true || (kind !== "recebimentos" && kind !== "pagamentos")) return null;
  const incoming = kind === "recebimentos";
  const common = base(result, today, generatedAt, incoming ? "Recebimentos líquidos por mês" : "Pagamentos líquidos por mês", incoming ? "Relatório de recebimentos · histórico financeiro" : "Relatório de pagamentos · histórico financeiro");
  const summary = object(result.resumo);
  if (!common || !summary || !Array.isArray(summary.meses) || !summary.meses.length) return null;
  const amounts = new Map();
  for (const raw of summary.meses) {
    const row = object(raw);
    const key = row && month(row.mes);
    const value = row && finite(incoming ? row.recebido : row.pago);
    if (!key || value === null || amounts.has(key)) return null;
    amounts.set(key, value);
  }
  const keys = [...amounts.keys()].sort();
  const points = [];
  // Months without movement are shown as zero instead of being skipped.
  for (let key = keys[0]; key <= keys.at(-1); key = nextMonth(key)) {
    points.push({ key, label: monthLabel(key), value: amounts.get(key) ?? 0 });
    if (points.length > ELOS_IA_MAX_VISUAL_POINTS) return null;
  }
  const total = round(points.reduce((sum, row) => sum + row.value, 0));
  const truncated = Boolean(text(summary.aviso));
  const official = finite(summary.liquido);
  // Refuse a chart that does not reconcile with the report total.
  if (!truncated && official !== null && Math.abs(official - total) > 0.05) return null;
  const peak = points.reduce((largest, row) => row.value > largest.value ? row : largest);
  const notices = strings(result.avisos);
  return {
    ...common, type: "monthly-flow", direction: incoming ? "in" : "out", points,
    periodLabel: text(result.periodo, 160) || `${monthLabel(keys[0])} a ${monthLabel(keys.at(-1))}`,
    metrics: [
      metric(incoming ? "Recebido líquido" : "Pago líquido", truncated || official === null ? total : official),
      metric("Média mensal", round(total / points.length)),
      metric(`Maior mês · ${peak.label}`, peak.value),
    ],
    warnings: [...(truncated ? ["O gráfico mostra os primeiros 72 meses; o PDF contém o período completo."] : []), ...notices.filter((item) => /t[íi]tulo/i.test(item))],
    notes: ["Valores líquidos (baixas menos estornos), pela data de cada movimento. Meses sem movimento aparecem zerados.", ...notices.filter((item) => !/t[íi]tulo/i.test(item))],
  };
}

// ---------------------------------------------------------------------------
// Barras horizontais com indicadores (contas, vendas, contratos, diário).
// Valores lidos das consultas oficiais; o modelo não fornece números.
// ---------------------------------------------------------------------------
const BREAKDOWN_TOPICS = new Set(["payables", "receivables", "sales", "contracts", "daily-log"]);
const BAR_TONES = new Set(["ink", "teal", "gold", "alert", "gray"]);
function amountOf(value) { return nonnegative(object(value)?.valor); }
function bar(label, value, tone = "ink", detail = "") {
  const amount = nonnegative(value);
  return amount === null || !text(label, 100) ? null : { label: text(label, 100), value: round(amount), tone, ...(text(detail, 80) ? { detail: text(detail, 80) } : {}) };
}
function breakdown(common, topic, format, barsLabel, rawBars, extra) {
  const bars = rawBars.filter(Boolean).slice(0, 12);
  if (!bars.length || bars.every((row) => row.value === 0)) return null;
  return { ...common, type: "breakdown", topic, format, barsLabel, bars, ...extra };
}
function agingBars(open, overdue, near, nearLabel, rest, restLabel, middle) {
  // Diferença de arredondamento de centavos não vira faixa negativa.
  if (rest < -0.05 || near < -0.05) return null;
  rest = Math.max(0, rest); near = Math.max(0, near);
  const rows = [bar("Vencidas", overdue, "alert")];
  if (middle) rows.push(bar(middle.label, middle.value, "ink"));
  rows.push(bar(nearLabel, near, middle ? "teal" : "ink"), bar(restLabel, rest, "gray"));
  // A soma das faixas precisa fechar com o total em aberto informado pela consulta.
  const sum = rows.reduce((total, row) => total + (row?.value ?? NaN), 0);
  return Number.isFinite(sum) && Math.abs(sum - open) <= 0.05 ? rows : null;
}
function payablesVisual(result, today, generatedAt) {
  const common = base(result, today, generatedAt, "Contas a pagar", "Contas a pagar · títulos e baixas");
  const summary = object(result.resumo_geral), filter = object(result.filtro) ?? {};
  if (!common || !summary) return null;
  const open = amountOf(summary.em_aberto), overdue = amountOf(summary.vencidas), next7 = amountOf(summary.vencem_em_7_dias), next30 = amountOf(summary.vencem_em_30_dias), paid = amountOf(summary.pagas);
  if ([open, overdue, next7, next30, paid].some((value) => value === null) || next30 < next7) return null;
  const suppliers = (Array.isArray(result.maiores_fornecedores_da_selecao) ? result.maiores_fornecedores_da_selecao : []).map((row) => bar(object(row)?.nome, object(row)?.valor, filter.situacao === "pagas" ? "teal" : "ink", `${Number(object(row)?.quantidade) || 0} título(s)`));
  const focusSuppliers = filter.situacao === "pagas" || filter.situacao === "vencidas" || Boolean(text(filter.fornecedor));
  const aging = agingBars(open, overdue, round(next30 - next7), "8 a 30 dias", round(open - overdue - next30), "Após 30 dias", { label: "Até 7 dias", value: next7 });
  const useAging = !focusSuppliers && aging && open > 0;
  return breakdown(common, "payables", "money", useAging ? "Em aberto por vencimento" : "Maiores fornecedores da seleção", useAging ? aging : suppliers, {
    metrics: [metric("Em aberto", open), metric("Vencidas", overdue, "money", overdue > 0 ? "danger" : "neutral"), metric("Vencem em 30 dias", next30), metric(text(object(summary.pagas)?.periodo) === "no período filtrado" ? "Pagas no período" : "Pagas desde o início", paid)],
    warnings: result.historico_por_data_completo === false ? ["Há títulos com histórico de baixa sem data completa; os valores pagos por período exigem conferência."] : [],
    notes: useAging ? ["Faixas contadas a partir de hoje, pelo vencimento de cada título em aberto."] : [],
  });
}
function receivablesVisual(result, today, generatedAt) {
  const common = base(result, today, generatedAt, "Contas a receber", "Contas a receber · carteira e recebimentos");
  const summary = object(result.resumo_geral), filter = object(result.filtro) ?? {};
  if (!common || !summary) return null;
  const open = amountOf(summary.carteira_em_aberto), overdue = amountOf(summary.vencidas), next30 = amountOf(summary.vencem_em_30_dias), received = amountOf(summary.recebidas);
  const overduePct = percent(summary.percentual_da_carteira_vencido);
  if ([open, overdue, next30, received].some((value) => value === null)) return null;
  const debtors = (Array.isArray(result.maiores_inadimplentes) ? result.maiores_inadimplentes : []).map((raw) => {
    const row = object(raw);
    const units = Array.isArray(row?.unidades) ? row.unidades.map((unit) => text(unit, 20)).filter(Boolean).join(", ") : "";
    return bar(`${text(row?.cliente, 70)}${units ? ` · ${units}` : ""}`, row?.valor, "alert", `${Number(row?.maior_atraso_dias) || 0} dias de atraso`);
  });
  const aging = agingBars(open, overdue, next30, "Vencem em 30 dias", round(open - overdue - next30), "Após 30 dias");
  const useDebtors = filter.situacao === "vencidas" && debtors.some(Boolean);
  return breakdown(common, "receivables", "money", useDebtors ? "Maiores saldos vencidos por cliente" : "Carteira em aberto por vencimento", useDebtors ? debtors : aging ?? [], {
    metrics: [metric("Carteira em aberto", open), metric("Vencido", overdue, "money", overdue > 0 ? "danger" : "neutral"), ...(overduePct !== null ? [metric("Da carteira vencida", overduePct, "percent", overduePct > 5 ? "warning" : "neutral")] : []), metric(text(object(summary.recebidas)?.periodo) === "no período filtrado" ? "Recebido no período" : "Recebido desde o início", received)],
    warnings: result.historico_por_data_completo === false ? ["Há títulos com histórico de baixa sem data completa; os recebidos por período exigem conferência."] : [],
    notes: ["Saldos em aberto já descontam os recebimentos líquidos do valor atualizado."],
  });
}
function salesVisual(result, today, generatedAt) {
  const common = base(result, today, generatedAt, "Vendas e unidades", "Unidades · vendas ativas");
  const units = object(result.unidades), sales = object(result.vendas), statuses = object(units?.por_situacao);
  if (!common || !units || !sales || !statuses || !(Number(units.total) > 0)) return null;
  const tone = (label) => /vend/i.test(label) ? "ink" : /dispon/i.test(label) ? "teal" : /reserv/i.test(label) ? "gold" : "gray";
  const order = ["vendidas", "reservadas", "permutadas", "disponíveis"];
  const bars = Object.entries(statuses)
    .sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
    .map(([label, raw]) => bar(label.charAt(0).toUpperCase() + label.slice(1), object(raw)?.quantidade, tone(label), object(raw)?.valor_de_tabela > 0 ? `tabela R$ ${Math.round(Number(object(raw).valor_de_tabela)).toLocaleString("pt-BR")}` : ""));
  const sold = percent(units.percentual_vendido);
  return breakdown(common, "sales", "number", "Unidades por situação", bars, {
    metrics: [...(sold !== null ? [metric("Vendido", sold, "percent")] : []), metric("Unidades", nonnegative(units.total), "number"), metric("Vendas ativas", nonnegative(sales.ativas), "number"), metric("Valor vendido", nonnegative(sales.valor_total_vendido))],
    warnings: [], notes: Number(sales.canceladas) > 0 ? [`${Number(sales.canceladas)} venda(s) cancelada(s) fora dos totais.`] : [],
  });
}
function contractsVisual(result, today, generatedAt) {
  const common = base(result, today, generatedAt, "Contratos de serviço", "Contratos de serviço · medições");
  const summary = object(result.resumo_geral);
  if (!common || !summary) return null;
  const contracted = nonnegative(summary.valor_contratado), measured = nonnegative(summary.medido), remaining = finite(summary.saldo_a_medir), paid = nonnegative(summary.pago);
  if (contracted === null || measured === null || remaining === null || paid === null || contracted <= 0) return null;
  const top = (Array.isArray(result.contratos) ? result.contratos : []).map(object).filter((row) => row && nonnegative(row.saldo_a_medir) > 0).slice(0, 8)
    .map((row) => bar(`${text(row.fornecedor, 60) || text(row.contrato, 60)}`, row.saldo_a_medir, row.prazo_vencido ? "alert" : "ink", `${decimalText(row.medido_pct)}% medido`));
  const bars = top.length ? top : [bar("Medido", measured, "teal"), bar("Saldo a medir", Math.max(0, remaining), "ink")];
  const late = Number(summary.ativos_com_prazo_vencido) || 0;
  return breakdown(common, "contracts", "money", top.length ? "Maiores saldos a medir" : "Contratado: medido e saldo", bars, {
    metrics: [metric("Contratado", contracted), metric("Medido", round(measured / contracted * 100), "percent"), metric("Saldo a medir", remaining), metric("Pago", paid)],
    warnings: late > 0 ? [`${late} contrato(s) ativo(s) com prazo vencido (barras em vermelho quando aparecem na lista).`] : [],
    notes: ["Valores dos contratos válidos (cancelados fora)."],
  });
}
function dailyLogVisual(result, today, generatedAt) {
  const common = base(result, today, generatedAt, "Diário de obra", "Diário de obra · efetivo e ocorrências");
  const summary = object(result.resumo), period = object(result.periodo);
  if (!common || !summary || !(Number(summary.diarios_lancados) > 0)) return null;
  const companies = (Array.isArray(result.efetivo_por_empresa_no_periodo) ? result.efetivo_por_empresa_no_periodo : []).map((row) => bar(object(row)?.empresa, object(row)?.homens_dia, "teal"));
  const perDay = (Array.isArray(result.diarios) ? result.diarios : []).map(object).filter(Boolean).reverse().map((row) => bar(`${dateLabel(date(row.data) ?? "")} · ${text(row.turno, 10)}`, row.efetivo, "ink"));
  const useCompanies = companies.some((row) => row && row.value > 0);
  const openIssues = Number(summary.ocorrencias_abertas) || 0;
  return breakdown(common, "daily-log", "number", useCompanies ? "Efetivo por empresa (homens·dia)" : "Efetivo por diário", useCompanies ? companies : perDay, {
    ...(period && date(period.de) && date(period.ate) ? { periodLabel: `${dateLabel(period.de)} a ${dateLabel(period.ate)}` } : {}),
    metrics: [metric("Diários lançados", nonnegative(summary.diarios_lancados), "number"), metric("Efetivo médio", nonnegative(summary.efetivo_medio_por_diario), "number"), metric("Ocorrências abertas", openIssues, "number", openIssues > 0 ? "warning" : "neutral"), metric("Afetam o cronograma", nonnegative(summary.ocorrencias_que_afetam_o_cronograma), "number", Number(summary.ocorrencias_que_afetam_o_cronograma) > 0 ? "danger" : "neutral")],
    warnings: text(result.aviso, 300) ? [text(result.aviso, 300)] : [],
    notes: [],
  });
}
function decimalText(value) { const n = finite(value); return n === null ? "0" : round(n).toLocaleString("pt-BR"); }

function idFor(key) {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) hash = Math.imul(hash ^ key.charCodeAt(index), 16777619);
  return `elos-visual-${(hash >>> 0).toString(36)}`;
}
function identity(visual) {
  return JSON.stringify([visual.type, visual.topic ?? "", visual.direction ?? "", visual.barsLabel ?? "", visual.projectLabel, visual.asOfDate, visual.periodLabel ?? "", visual.points?.map((point) => point.key) ?? [], visual.scenarios ? [visual.title, visual.discountAnnualPct, visual.valuationDate, visual.scenarios] : []]);
}

// A broad tool (notably resumo_da_obra) can return unrelated financial evidence.
// Recognize clear topics in the CURRENT question; this only selects chart types,
// never values. Unscoped/general questions keep the existing overview behavior.
function requestedVisualTypes(question) {
  const normalized = text(question, 12_000).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  // Explicit corrections such as "não quero custos, só prazo" are not requests
  // for both topics. Do not strip ordinary negation like "a obra não vai atrasar?".
  const request = normalized.replace(/\b(?:nao (?:quero|mostre|inclua)|ignore|desconsidere|sem (?:repetir|mostrar|incluir))\b.*?(?=\b(?:mas|apenas|somente|so)\b|[,;.!?]|$)/g, " ");
  if (!request.trim()) return null;
  const types = new Set();
  const workTopic = (topic) => new RegExp(`\\b(?:${topic})\\s+(?:(?:total|final|previsto|projetado)\\s+)?(?:(?:da|do|de|na|no|a|o)\\s+)?(?:obra|empreendimento|construcao)\\b`).test(request);
  const proposal = /\b(?:propostas?|vpl|valor(?:es)? presente(?:s)?)\b|\bvend(?:er|a)\b.*\bunidad\w*\b|\ba vista\b.*\bparcel\w*\b|\bparcel\w*\b.*\ba vista\b/.test(request);
  const payments = /\b(?:bolet\w*|parcel\w*|pagament\w*|recebiment\w*|vencid\w*|venciment\w*|inadimpl\w*|contas a (?:pagar|receber))\b|\b(?:clientes?|compradores?)\b.*\batras\w*\b/.test(request);
  const financialWindow = /\b(?:fim|final|ate|neste|nesse|este|esse|proxim\w*)\b.{0,30}\b(?:mes|semana|trimestre|semestre|ano)\b|\b(?:mes|semana)\s+(?:atual|que vem)\b/.test(request);
  const remainingCost = !payments && !financialWindow && /\b(?:falta|resta)\s+(?:(?:ainda|para|a)\s+)?pagar\b.*\b(?:obra|empreendimento|construcao)\b/.test(request);
  const receivingKeys = /\breceber\s+(?:as\s+)?chaves\b/.test(request);
  const workSchedule = workTopic("prazos?|atrasos?|entrega|termino|conclusao")
    || /\b(?:cronograma fisico|avanco fisico|entrega das chaves)\b|\b(?:obra|empreendimento|construcao)\s+(?:(?:vai|esta|ficou|deve|pode|nao|ser|em|risco|de)\s+){0,5}(?:atras\w*|termin\w*|conclu\w*|entreg\w*|acab(?:a|am|amos|ar|ara|aram|ou|ando)|pront[oa]\w*)\b/.test(request);
  // Ways people ask about physical progress ("quanto a obra andou", "andamento",
  // "avançou", "evolução física"). "anda" alone stays out: "como anda a obra" is a general question.
  const progress = /\b(?:andou|andaram|andamento|avanc\w*|progred\w*|progress\w*|evolu\w*\s+(?:fisic\w*|da obra|do empreendimento|da construcao))\b/.test(request);
  const schedule = (receivingKeys || progress || /\b(?:prazos?|cronograma\w*|atras\w*|avanco|progresso|ritmo|entreg\w*|termin\w*|conclu\w*|acab(?:a|am|amos|ar|ara|aram|ou|ando)|pront[oa]s?)\b/.test(request))
    && ((!proposal && !payments) || workSchedule);
  const cost = (remainingCost || /\b(?:cust(?:o|os|a|am|ar)|orcament\w*|gast\w*|desembols\w*|a contratar|a comprometer)\b/.test(request))
    && ((!proposal && !payments) || workTopic("cust(?:o|os|a|am|ar)|orcamento|gastos?|desembolso"));
  const result = /\b(?:lucro\w*|lucrar|margem|margens|resultado\w*|viabilidade|rentabilidade|vgv)\b/.test(request)
    && (!proposal || workTopic("lucro|margem|resultado|viabilidade"));
  const inventory = /\b(?:estoque|almoxarifado)\b/.test(request);
  const cash = !inventory && (/\b(?:caixa|fluxo de caixa|aporte\w*|capital de giro)\b/.test(request)
    || (!proposal && !remainingCost && !receivingKeys && (payments || /\b(?:entradas?|saidas?|saldo|dinheiro|pagar|receber)\b/.test(request)
      || /\bprecis\w*\b.*\b(?:fim|final|ate|proxim\w*)\b.*\b(?:mes|semana)\b/.test(request))));
  if (payments || cash) { types.add("payables"); types.add("receivables"); }
  if (/\bcontas\b/.test(request) && !/\bcontas bancarias\b/.test(request)) { types.add("payables"); types.add("receivables"); }
  if (/\b(?:a pagar|fornecedor\w*|pagament\w*|pagas?)\b/.test(request)) types.add("payables");
  if (/\b(?:a receber|recebiment\w*|receb\w*|inadimpl\w*|carteira|clientes?|compradores?|bolet\w*)\b/.test(request)) types.add("receivables");
  if (/\b(?:vend\w*|unidades?|vgv|estoque de unidades|disponiveis|reservad\w*|permut\w*)\b/.test(request)) types.add("sales");
  if (/\b(?:contrat\w*|empreit\w*|medic\w*|medid\w*|saldo a medir|prestador\w*|terceiriz\w*)\b/.test(request)) types.add("contracts");
  if (/\b(?:diario\w*|efetivo|ocorrenc\w*|operari\w*|equipe\w*|chuva\w*|clima|seguranca|acidente\w*)\b/.test(request)) types.add("daily-log");
  if (schedule) types.add("schedule");
  if (cost) types.add("cost-composition");
  if (cash) types.add("cashflow");
  if (result) types.add("result-waterfall");
  if (proposal) types.add("proposal-comparison");
  if (types.size) return types;

  // A non-empty, specific question that does not map to a supported visual
  // must not fall back to the overview charts. This is especially important
  // when the model consulted a broad summary only to explain that the requested
  // source (for example Estoque) is unavailable.
  const overview = /\b(?:visao geral|panorama geral|resumo geral|status geral|situacao geral|giro de obra)\b/.test(request)
    || /\bcomo (?:esta|anda|vai) (?:a|o) (?:obra|empreendimento|construcao)\b/.test(request);
  return overview ? null : new Set();
}

/** No model-generated text or history is accepted as chart evidence. */
export function buildElosIaVisuals({ observations, today, generatedAt, question } = {}) {
  if (!Array.isArray(observations) || !date(today)) return [];
  const requestedTypes = requestedVisualTypes(question);
  const visuals = new Map();
  const ordered = observations.filter((item) => object(item) && Number.isSafeInteger(item.sequence) && item.sequence >= 0).sort((a, b) => a.sequence - b.sequence).slice(-64);
  for (const observation of ordered) {
    const result = object(observation.result);
    if (failed(result)) continue;
    let candidates = [];
    if (observation.name === "custos_e_orcamento") candidates = [costVisual(result, today, generatedAt)];
    else if (observation.name === "cronograma_fisico") candidates = [scheduleVisual(result, today, generatedAt)];
    else if (observation.name === "fluxo_de_caixa") candidates = [cashflowVisual(result, today, generatedAt)];
    else if (observation.name === "resultado_do_empreendimento") candidates = [resultVisual(result, today, generatedAt)];
    else if (observation.name === "comparar_proposta_unidade") candidates = [proposalVisual(result, today, generatedAt)];
    else if (observation.name === REPORT_TOOL) candidates = [monthlyFlowVisual(result, observation.args, today, generatedAt)];
    else if (observation.name === "contas_a_pagar") candidates = [payablesVisual(result, today, generatedAt)];
    else if (observation.name === "contas_a_receber") candidates = [receivablesVisual(result, today, generatedAt)];
    else if (observation.name === "vendas_e_unidades") candidates = [salesVisual(result, today, generatedAt)];
    else if (observation.name === "contratos_de_servico") candidates = [contractsVisual(result, today, generatedAt)];
    else if (observation.name === "diario_de_obra") candidates = [dailyLogVisual(result, today, generatedAt)];
    else if (observation.name === "resumo_da_obra") {
      const scope = { obra: result.obra, data_de_hoje: result.data_de_hoje };
      if (!failed(result.custos_x_orcamento)) candidates.push(costVisual({ ...scope, totais: result.custos_x_orcamento, orcamento_usado: result.custos_x_orcamento.orcamento_usado, linha_de_base: result.custos_x_orcamento.linha_de_base, avisos_do_motor: result.custos_x_orcamento.avisos_do_motor }, today, generatedAt));
      if (!failed(result.fisico_e_prazo)) candidates.push(scheduleVisual({ ...scope, ...result.fisico_e_prazo }, today, generatedAt));
      if (!failed(result.fluxo_de_caixa)) candidates.push(cashflowVisual({ ...scope, ...result.fluxo_de_caixa }, today, generatedAt));
    }
    for (const visual of candidates.filter(Boolean)) {
      const key = identity(visual);
      visuals.delete(key);
      visuals.set(key, { ...visual, id: idFor(key) });
    }
  }
  // Foco: quando a pergunta tem assunto reconhecido e existe gráfico dele, mostra
  // só esses (o filtro vem antes do limite). Sem assunto reconhecido, ou sem
  // gráfico do assunto, mostra o que foi consultado: a resposta quase sempre tem
  // um visual. Os números continuam vindo só das consultas oficiais.
  const all = [...visuals.values()];
  const focused = requestedTypes ? all.filter((visual) => visual.type === "monthly-flow" || requestedTypes.has(visual.topic ?? visual.type)) : all;
  const chosen = focused.length ? focused : all;
  return sanitizeElosIaVisuals(chosen.slice(-ELOS_IA_MAX_VISUALS));
}

function sanitizedBase(raw) {
  const id = text(raw.id, 100), title = text(raw.title, 160), projectLabel = text(raw.projectLabel), asOfDate = date(raw.asOfDate), sourceLabel = text(raw.sourceLabel, 360);
  if (!id || !title || !projectLabel || !asOfDate || !sourceLabel || !Array.isArray(raw.metrics) || !Array.isArray(raw.warnings)) return null;
  const metrics = [];
  for (const candidate of raw.metrics.slice(0, 8)) {
    const row = object(candidate);
    if (!row || !text(row.label, 100) || !FORMATS.has(row.format) || row.value !== null && finite(row.value) === null) continue;
    metrics.push({ label: text(row.label, 100), value: row.value, format: row.format, ...(TONES.has(row.tone) ? { tone: row.tone } : {}) });
  }
  return {
    id, title, projectLabel, asOfDate, sourceLabel, metrics, warnings: strings(raw.warnings), notes: strings(raw.notes),
    ...(timestamp(raw.generatedAt) ? { generatedAt: timestamp(raw.generatedAt) } : {}),
    ...(text(raw.periodLabel, 160) ? { periodLabel: text(raw.periodLabel, 160) } : {}),
  };
}

/** Same allowlist validates server output and untrusted browser session storage. */
export function sanitizeElosIaVisuals(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  const ids = new Set();
  for (const candidate of value.slice(0, 32)) {
    const raw = object(candidate);
    if (!raw) continue;
    const common = sanitizedBase(raw);
    if (!common || ids.has(common.id)) continue;
    let visual = null;
    if (raw.type === "cost-composition") {
      const keys = ["paid", "payable", "unbilled", "toCommit"];
      if ([raw.budget, raw.projected, raw.remaining].some((amount) => nonnegative(amount) === null) || !Array.isArray(raw.segments) || raw.segments.length !== keys.length) continue;
      const segments = raw.segments.map((row) => object(row) && keys.includes(row.key) && text(row.label, 100) && nonnegative(row.value) !== null ? { key: row.key, label: text(row.label, 100), value: row.value } : null);
      if (segments.some((row) => !row) || new Set(segments.map((row) => row.key)).size !== keys.length) continue;
      if (Math.abs(segments.reduce((sum, row) => sum + row.value, 0) - raw.projected) > 0.05 || Math.abs(raw.projected - segments.find((row) => row.key === "paid").value - raw.remaining) > 0.05) continue;
      visual = { ...common, type: raw.type, budget: raw.budget, projected: raw.projected, remaining: raw.remaining, segments };
    } else if (raw.type === "schedule") {
      if (!Array.isArray(raw.points) || !raw.points.length || raw.points.length > ELOS_IA_MAX_VISUAL_POINTS) continue;
      if (raw.plannedFinish !== null && !date(raw.plannedFinish) || raw.projectedFinish !== null && !date(raw.projectedFinish) || raw.delayDays !== null && finite(raw.delayDays) === null) continue;
      const points = raw.points.map((row) => object(row) && pointKey(row.key) && [row.planned, row.actual, row.projected].every((number) => number === null || percent(number) !== null) ? { key: row.key, label: text(row.label, 50) || monthLabel(row.key.slice(0, 7)), planned: row.planned, actual: futurePoint(row.key, common.asOfDate) ? null : row.actual, projected: row.projected } : null);
      if (points.some((row) => !row) || !uniquePoints(points)) continue;
      const rawWindow = raw.window === undefined ? null : object(raw.window);
      if (raw.window !== undefined && !(rawWindow && month(rawWindow.from) && month(rawWindow.to) && month(rawWindow.firstMonth) && month(rawWindow.lastMonth) && Number.isSafeInteger(rawWindow.totalMonths) && rawWindow.totalMonths > 0)) continue;
      visual = { ...common, type: raw.type, plannedFinish: raw.plannedFinish, projectedFinish: raw.projectedFinish, delayDays: raw.delayDays, points, ...(rawWindow ? { window: { from: rawWindow.from, to: rawWindow.to, firstMonth: rawWindow.firstMonth, lastMonth: rawWindow.lastMonth, totalMonths: rawWindow.totalMonths } } : {}) };
    } else if (raw.type === "cashflow") {
      if (typeof raw.engineeringIncluded !== "boolean" || !Array.isArray(raw.points) || !raw.points.length || raw.points.length > ELOS_IA_MAX_VISUAL_POINTS) continue;
      const points = raw.points.map((row) => object(row) && month(row.key) && [row.received, row.receivable, row.paid, row.payable, row.engineering].every((amount) => nonnegative(amount) !== null) && finite(row.cumulative) !== null && (raw.engineeringIncluded || row.engineering === 0) ? { key: row.key, label: text(row.label, 50) || monthLabel(row.key), received: row.received, receivable: row.receivable, paid: row.paid, payable: row.payable, engineering: row.engineering, cumulative: row.cumulative } : null);
      if (points.some((row) => !row) || !uniquePoints(points)) continue;
      visual = { ...common, type: raw.type, engineeringIncluded: raw.engineeringIncluded, points };
    } else if (raw.type === "result-waterfall") {
      if (!Array.isArray(raw.steps) || raw.steps.length < 2 || raw.steps.length > 12) continue;
      const steps = raw.steps.map((row) => object(row) && text(row.label, 100) && ["total", "delta"].includes(row.kind) && finite(row.value) !== null ? { label: text(row.label, 100), kind: row.kind, value: row.value } : null);
      if (steps.some((row) => !row) || steps[0].kind !== "total" || steps.at(-1).kind !== "total" || steps.slice(1, -1).some((row) => row.kind !== "delta")) continue;
      if (Math.abs(steps[0].value + steps.slice(1, -1).reduce((sum, row) => sum + row.value, 0) - steps.at(-1).value) > 0.05) continue;
      visual = { ...common, type: raw.type, steps };
    } else if (raw.type === "breakdown") {
      if (!BREAKDOWN_TOPICS.has(raw.topic) || (raw.format !== "money" && raw.format !== "number") || !text(raw.barsLabel, 120) || !Array.isArray(raw.bars) || !raw.bars.length || raw.bars.length > 12) continue;
      const bars = raw.bars.map((row) => object(row) && text(row.label, 100) && nonnegative(row.value) !== null && BAR_TONES.has(row.tone) ? { label: text(row.label, 100), value: row.value, tone: row.tone, ...(text(row.detail, 80) ? { detail: text(row.detail, 80) } : {}) } : null);
      if (bars.some((row) => !row)) continue;
      visual = { ...common, type: raw.type, topic: raw.topic, format: raw.format, barsLabel: text(raw.barsLabel, 120), bars };
    } else if (raw.type === "monthly-flow") {
      if (raw.direction !== "in" && raw.direction !== "out" || !Array.isArray(raw.points) || !raw.points.length || raw.points.length > ELOS_IA_MAX_VISUAL_POINTS) continue;
      const points = raw.points.map((row) => object(row) && month(row.key) && finite(row.value) !== null ? { key: row.key, label: text(row.label, 50) || monthLabel(row.key), value: row.value } : null);
      if (points.some((row) => !row) || !uniquePoints(points)) continue;
      visual = { ...common, type: raw.type, direction: raw.direction, points };
    } else if (raw.type === "proposal-comparison") {
      if (raw.discountAnnualPct !== null && (finite(raw.discountAnnualPct) === null || raw.discountAnnualPct <= -100) || raw.valuationDate !== null && !date(raw.valuationDate) || !Array.isArray(raw.scenarios) || raw.scenarios.length < 2 || raw.scenarios.length > 6) continue;
      const scenarios = raw.scenarios.map((row) => object(row) && text(row.label, 100) && nonnegative(row.nominal) !== null && (row.presentValue === null || nonnegative(row.presentValue) !== null) && (row.marginPct === null || finite(row.marginPct) !== null) && (raw.discountAnnualPct !== null && raw.valuationDate !== null || row.presentValue === null) ? { label: text(row.label, 100), nominal: row.nominal, presentValue: row.presentValue, marginPct: row.marginPct } : null);
      if (scenarios.some((row) => !row)) continue;
      visual = { ...common, type: raw.type, discountAnnualPct: raw.discountAnnualPct, valuationDate: raw.valuationDate, assumptions: strings(raw.assumptions), scenarios };
    }
    if (visual) {
      ids.add(common.id);
      result.push(visual);
      if (result.length >= ELOS_IA_MAX_VISUALS) break;
    }
  }
  return result;
}
