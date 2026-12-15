import { summarizeForecast } from "./schedule-summary.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { buildUnifiedForecast } from "./engine.mjs";

const base = {
  asOfDate: "2026-01-15",
  defaultPaymentDays: 30,
  workOnSaturday: false,
  services: [{ id: "s1", code: "01", name: "Serviço", budgetAmount: 100 }],
  activities: [{ id: "a1", serviceId: "s1", plannedStart: "2026-01-01", plannedFinish: "2026-03-31", currentStart: "2026-01-01", currentFinish: "2026-03-31", progressPercent: 0, assignedCost: 100 }],
  actualPayments: [],
  openPayables: [],
  commitments: [],
};

function service(result) { return result.services.find((item) => item.id === "s1"); }

function close(actual, expected, precision = 0.0001) {
  assert.ok(Math.abs(actual - expected) <= precision, `${actual} != ${expected}`);
}

test("serviço sem contrato fica 100% a comprometer", () => {
  const result = buildUnifiedForecast(base);
  assert.equal(service(result).actual, 0);
  assert.equal(service(result).committed, 0);
  assert.equal(service(result).toCommit, 100);
  close(result.months.reduce((sum, row) => sum + row.toCommit, 0), 100);
});

test("contrato reduz exatamente a camada a comprometer", () => {
  const result = buildUnifiedForecast({ ...base, commitments: [{ id: "c1", kind: "contract", serviceId: "s1", amount: 40, paymentDays: 30 }] });
  close(service(result).committedFuture, 40);
  close(service(result).toCommit, 60);
  close(service(result).projectedCost, 100);
});

test("medição aprovada migra do futuro para payable prevista sem dupla contagem", () => {
  const result = buildUnifiedForecast({
    ...base,
    openPayables: [{ id: "p1", serviceId: "s1", amount: 10, dueDate: "2026-02-20" }],
    commitments: [{ id: "c1", kind: "contract", serviceId: "s1", amount: 30, paymentDays: 30 }],
  });
  assert.equal(service(result).committedPayable, 10);
  close(service(result).committedFuture, 30);
  close(service(result).committed, 40);
  close(service(result).toCommit, 60);
  close(result.totals.engineeringProjected, 90);
  close(result.months.reduce((sum, row) => sum + row.engineeringProjected, 0), 90);
  assert.equal(result.months.reduce((sum, row) => sum + row.committedPayable, 0), 10);
});

test("payable paga migra para realizado e some das demais camadas", () => {
  const result = buildUnifiedForecast({
    ...base,
    actualPayments: [{ id: "p1", serviceId: "s1", amount: 10, paidAt: "2026-02-20" }],
    commitments: [{ id: "c1", kind: "contract", serviceId: "s1", amount: 30, paymentDays: 30 }],
  });
  assert.equal(service(result).actual, 10);
  close(service(result).committed, 30);
  close(service(result).toCommit, 60);
  close(service(result).projectedCost, 100);
});

test("soma das camadas é o custo final e série engenharia exclui payable aberta", () => {
  const result = buildUnifiedForecast({
    ...base,
    actualPayments: [{ id: "paid", serviceId: "s1", amount: 20, paidAt: "2026-01-10" }],
    openPayables: [{ id: "open", serviceId: "s1", amount: 15, dueDate: "2026-02-10" }],
    commitments: [{ id: "future", kind: "contract", serviceId: "s1", amount: 25, paymentDays: 30 }],
  });
  close(service(result).toCommit, 40);
  close(service(result).projectedCost, 100);
  close(result.totals.engineeringProjected, 65);
  assert.equal(result.boundaries.openPayablesExcludedFromEngineeringProjected, true);
});

test("estouro zera a comprometer e mostra desvio", () => {
  const result = buildUnifiedForecast({
    ...base,
    actualPayments: [{ id: "paid", serviceId: "s1", amount: 70, paidAt: "2026-01-10" }],
    commitments: [{ id: "future", kind: "contract", serviceId: "s1", amount: 50, paymentDays: 30 }],
  });
  assert.equal(service(result).toCommit, 0);
  close(service(result).projectedCost, 120);
  close(service(result).deviation, 20);
});

test("prazo de pagamento desloca corretamente na virada do mês", () => {
  const result = buildUnifiedForecast({
    ...base,
    asOfDate: "2026-01-30",
    activities: [{ id: "a1", serviceId: "s1", plannedStart: "2026-01-30", plannedFinish: "2026-01-30", currentStart: "2026-01-30", currentFinish: "2026-01-30", progressPercent: 0, assignedCost: 100 }],
    commitments: [{ id: "c1", kind: "contract", serviceId: "s1", amount: 40, paymentDays: 2 }],
  });
  const feb = result.months.find((row) => row.key === "2026-02");
  assert.ok(feb);
  close(feb.committedFuture, 40);
});

test("fonte futura de pedido de compra usa a mesma interface do comprometido", () => {
  const result = buildUnifiedForecast({
    ...base,
    commitments: [{ id: "po1", kind: "purchase_order", serviceId: "s1", amount: 25, paymentDays: 30 }],
  });
  close(service(result).committedFuture, 25);
  close(service(result).toCommit, 75);
  close(service(result).projectedCost, 100);
});

test("cronograma grande mantém memória limitada e preserva totais", () => {
  const activities = Array.from({ length: 12_000 }, (_, index) => ({
    id: `a${index}`,
    serviceId: "s1",
    plannedStart: "2026-01-01",
    plannedFinish: "2030-12-31",
    currentStart: "2026-01-01",
    currentFinish: "2030-12-31",
    progressPercent: 0,
    assignedCost: 1,
  }));
  const before = process.memoryUsage().heapUsed;
  const result = buildUnifiedForecast({ ...base, activities });
  const growth = process.memoryUsage().heapUsed - before;
  close(result.months.reduce((sum, row) => sum + row.toCommit, 0), 100);
  assert.ok(result.months.length <= 241);
  assert.ok(growth < 300 * 1024 * 1024, `crescimento de heap inesperado: ${growth}`);
});

test("previsão pelas parcelas do contrato usa só os títulos e não distribui pelo cronograma", () => {
  const result = buildUnifiedForecast({
    ...base,
    services: [{ id: "s1", code: "21.01", name: "Elevadores", budgetAmount: 100, financialMode: "payment_plan" }],
    actualPayments: [{ id: "p1", serviceId: "s1", amount: 30, paidAt: "2026-01-10" }],
    openPayables: [
      { id: "p2", serviceId: "s1", amount: 40, dueDate: "2026-05-15" },
      { id: "p3", serviceId: "s1", amount: 50, dueDate: "2026-09-15" },
    ],
  });
  const row = service(result);
  assert.equal(row.financialMode, "payment_plan");
  assert.equal(row.toCommit, 0);
  close(row.projectedCost, 120);
  close(row.deviation, 20);
  close(result.months.reduce((sum, month) => sum + month.toCommit, 0), 0);
  close(result.months.find((month) => month.key === "2026-09").committedPayable, 50);
  assert.equal(result.months.some((month) => month.key === "2026-02" || month.key === "2026-03"), false);
});

test("previsão pelas parcelas sem títulos lançados gera aviso", () => {
  const result = buildUnifiedForecast({
    ...base,
    services: [{ id: "s1", code: "10.01", name: "Janelas", budgetAmount: 100, financialMode: "payment_plan" }],
  });
  assert.equal(service(result).toCommit, 0);
  assert.ok(result.warnings.some((warning) => warning.code === "payment_plan_without_installments"));
});

test("grupo do mesmo contrato divide as parcelas pelo orçamento de cada serviço", () => {
  const result = buildUnifiedForecast({
    ...base,
    services: [
      { id: "s1", code: "10.01", name: "Janelas", budgetAmount: 60, financialMode: "payment_plan", planGroup: "Liv" },
      { id: "s2", code: "10.04", name: "Gradis", budgetAmount: 40, financialMode: "payment_plan", planGroup: "Liv" },
    ],
    actualPayments: [{ id: "p1", serviceId: "s1", amount: 50, paidAt: "2026-01-10" }],
    openPayables: [{ id: "p2", serviceId: "s1", amount: 70, dueDate: "2026-06-25" }],
  });
  const s1 = result.services.find((item) => item.id === "s1");
  const s2 = result.services.find((item) => item.id === "s2");
  close(s1.actual, 30);
  close(s2.actual, 20);
  close(s1.committedPayable, 42);
  close(s2.committedPayable, 28);
  close(s1.projectedCost + s2.projectedCost, 120);
  close(result.totals.projectedCost, 120);
  assert.equal(s2.planGroup, "Liv");
  assert.equal(result.warnings.some((warning) => warning.code === "payment_plan_without_installments"), false);
});

test("serviço sem modo informado continua pelo cronograma", () => {
  const result = buildUnifiedForecast(base);
  assert.equal(service(result).financialMode, "schedule");
});

test("data extrema é limitada e gera aviso sem explodir a série mensal", () => {
  const result = buildUnifiedForecast({
    ...base,
    activities: [{ ...base.activities[0], currentFinish: "9999-12-31", plannedFinish: "9999-12-31" }],
  });
  assert.ok(result.months.length <= 241);
  assert.ok(result.warnings.some((warning) => warning.code === "schedule_horizon_clamped"));
  close(service(result).projectedCost, 100);
});

test("prazo fixo divide saldo (contrato + a contratar) igualmente pelos meses, sem cronograma", () => {
  const result = buildUnifiedForecast({
    ...base,
    services: [{ id: "s1", code: "25.11", name: "Empreiteiro elétrica", budgetAmount: 1000, financialMode: "fixed_term", distributionStart: "2025-06-01", distributionEnd: "2026-04-30" }],
    actualPayments: [{ id: "p1", serviceId: "s1", amount: 200, paidAt: "2025-12-10" }],
    openPayables: [{ id: "p2", serviceId: "s1", amount: 100, dueDate: "2026-01-20" }],
    commitments: [{ id: "c1", serviceId: "s1", amount: 300 }],
  });
  const row = service(result);
  close(row.committedFuture, 300);
  close(row.toCommit, 400);
  const months = ["2026-01", "2026-02", "2026-03", "2026-04"];
  for (const key of months) {
    const month = result.months.find((item) => item.key === key);
    close(month.committedFuture, 75);
    close(month.toCommit, 100);
  }
  close(result.months.find((item) => item.key === "2026-01").committedPayable, 100);
  assert.equal(result.warnings.some((warning) => warning.code === "service_without_future_schedule"), false);
});

test("prazo fixo com fim no passado concentra o saldo no mês atual", () => {
  const result = buildUnifiedForecast({
    ...base,
    services: [{ id: "s1", code: "25.10", name: "Estrutura", budgetAmount: 500, financialMode: "fixed_term", distributionStart: "2025-01-01", distributionEnd: "2025-09-30" }],
  });
  close(result.months.find((item) => item.key === "2026-01").toCommit, 500);
});

// ── Falta comprar × falta contratar ────────────────────────────────────────────

const mixed = {
  ...base,
  services: [{ id: "s1", code: "01", name: "Serviço", budgetAmount: 100, materialBudget: 60 }],
};

test("sem gasto, o a comprometer segue a proporção material × mão de obra do orçamento", () => {
  const result = buildUnifiedForecast(mixed);
  close(service(result).toBuy, 60);
  close(service(result).toHire, 40);
  close(service(result).toBuy + service(result).toHire, service(result).toCommit);
  close(result.months.reduce((sum, row) => sum + row.toBuy, 0), 60);
  close(result.months.reduce((sum, row) => sum + row.toHire, 0), 40);
  close(result.months.reduce((sum, row) => sum + row.toCommit, 0), 100);
});

test("material já comprado sai do falta comprar e não do falta contratar", () => {
  const result = buildUnifiedForecast({
    ...mixed,
    commitments: [{ id: "po1", kind: "purchase_order", serviceId: "s1", amount: 60, dueDate: "2026-02-10" }],
  });
  close(service(result).committedFuture, 60);
  close(service(result).toBuy, 0);
  close(service(result).toHire, 40);
});

test("contrato fechado sai do falta contratar", () => {
  const result = buildUnifiedForecast({
    ...mixed,
    commitments: [{ id: "c1", kind: "contract", serviceId: "s1", amount: 40, paymentDays: 30 }],
  });
  close(service(result).toBuy, 60);
  close(service(result).toHire, 0);
});

test("gasto sem classificação é dividido pela proporção do orçamento", () => {
  const result = buildUnifiedForecast({
    ...mixed,
    actualPayments: [{ id: "r1", serviceId: "s1", amount: 50, paidAt: "2026-01-10" }],
  });
  close(service(result).toCommit, 50);
  close(service(result).toBuy, 30);
  close(service(result).toHire, 20);
});

test("estouro do material passa o saldo restante todo para falta contratar", () => {
  const result = buildUnifiedForecast({
    ...mixed,
    actualPayments: [{ id: "n1", kind: "material", serviceId: "s1", amount: 70, paidAt: "2026-01-10" }],
  });
  close(service(result).toCommit, 30);
  close(service(result).toBuy, 0);
  close(service(result).toHire, 30);
});

test("material que falta comprar é pago 30 dias após o uso, como a mão de obra", () => {
  const result = buildUnifiedForecast({
    ...mixed,
    defaultPaymentDays: 30,
    activities: [{ id: "a1", serviceId: "s1", currentStart: "2026-03-02", currentFinish: "2026-03-31", progressPercent: 0, assignedCost: 100 }],
  });
  const march = result.months.find((row) => row.key === "2026-03");
  const april = result.months.find((row) => row.key === "2026-04");
  const may = result.months.find((row) => row.key === "2026-05");
  close(march?.toBuy ?? 0, 0);
  close(april.toBuy + (may?.toBuy ?? 0), 60);
  close(april.toHire + (may?.toHire ?? 0), 40);
});

test("prazo do material pode ser ajustado sem mexer na mão de obra", () => {
  const result = buildUnifiedForecast({
    ...mixed,
    materialPaymentDays: 0,
    activities: [{ id: "a1", serviceId: "s1", currentStart: "2026-03-02", currentFinish: "2026-03-31", progressPercent: 0, assignedCost: 100 }],
  });
  close(result.months.find((row) => row.key === "2026-03").toBuy, 60);
  close(result.months.find((row) => row.key === "2026-03")?.toHire ?? 0, 0);
});

test("prazo fixo fica todo em falta contratar", () => {
  const result = buildUnifiedForecast({
    ...base,
    services: [{ id: "s1", budgetAmount: 100, materialBudget: 60, financialMode: "fixed_term", distributionStart: "2026-01-01", distributionEnd: "2026-02-28" }],
  });
  close(service(result).toBuy, 0);
  close(service(result).toHire, 100);
});

test("atividade com término vencido gera alerta", () => {
  const result = buildUnifiedForecast({
    ...base,
    activities: [{ id: "a1", serviceId: "s1", currentStart: "2025-11-01", currentFinish: "2025-12-31", progressPercent: 40, assignedCost: 100 }],
  });
  assert.ok(result.warnings.some((warning) => warning.code === "overdue_schedule"));
  assert.ok(result.months.every((row) => row.key >= "2026-01"));
});

test("reprogramar troca o mês do saldo e mantém pagamentos, vencimentos e total da obra", () => {
  const source = {
    ...base, asOfDate: "2026-12-15",
    services: [{ id: "s1", name: "Pintura", budgetAmount: 100000, materialBudget: 20000 }],
    actualPayments: [{ id: "p1", serviceId: "s1", amount: 25000, paidAt: "2026-12-10" }],
    openPayables: [{ id: "p2", serviceId: "s1", amount: 15000, dueDate: "2027-01-05" }],
    commitments: [{ id: "c", serviceId: "s1", kind: "contract", amount: 10000, paymentDays: 30 }],
  };
  const run = (start) => buildUnifiedForecast({ ...source, activities: [
    { id: "a1", serviceId: "s1", currentStart: start, currentFinish: start, assignedCost: 100000 },
  ] });
  const saved = run("2027-03-05");
  const preview = run("2027-01-05");
  const report = summarizeForecast(saved, preview);
  assert.deepEqual(report.months.filter(m => m.delta).map(m => [m.key, m.delta]), [["2027-02", 60000], ["2027-04", -60000]]);
  assert.equal(report.months.find(m => m.key === "2026-12").actual, 25000);
  assert.equal(report.months.find(m => m.key === "2027-01").committed, 15000);
  assert.equal(report.totals.projectedCost, 100000);
  assert.equal(report.totals.engineeringProjected, 60000);
  assert.equal(report.services[0].monthly.find(m => m.key === "2027-02").projected, 60000);
  assert.ok(summarizeForecast(saved).months.every(m => m.delta === 0));
});

test("trocar a data de execução não desloca pagamentos por parcelas ou prazo fixo", () => {
  for (const financialMode of ["fixed_term", "payment_plan"]) {
    const run = currentStart => buildUnifiedForecast({
      ...base, services: [{ ...base.services[0], financialMode, distributionStart: "2026-02-01", distributionEnd: "2026-06-01" }],
      activities: [{ ...base.activities[0], currentStart, currentFinish: currentStart }],
      openPayables: [{ id: "p", serviceId: "s1", amount: 40, dueDate: "2026-04-10" }],
    });
    const data = summarizeForecast(run("2026-02-02"), run("2026-06-08"));
    assert.ok(data.months.every(m => !m.delta));
    assert.equal(data.services[0].financialMode, financialMode);
  }
});

test("impacto total usa o custo da obra antes do arredondamento de cada mês", () => {
  const scenario = (values, projectedCost) => ({
    months: values.map((projected, i) => ({ key: `2027-0${i + 1}`, projected })),
    totals: { projectedCost }, services: [], warnings: [],
  });
  const before = scenario([10], 10);
  const summary = summarizeForecast(before, scenario([3.334, 3.333, 3.333], 10));
  assert.equal(summary.months.reduce((sum, m) => sum + Math.round(m.delta * 100), 0), -1);
  assert.equal(summary.totalDelta, 0);
  assert.equal(summarizeForecast(before, scenario([9.99], 9.99)).totalDelta, -0.01);
});

test("serviço concluído separa somente a sobra sem compromisso e mantém contas e contratos", () => {
  const result = buildUnifiedForecast({
    ...base,
    activities: [
      { id: "a", serviceId: "s1", progressPercent: 100, actualFinish: "2025-09-10" },
      { id: "b", service_id: "s1", progress_percent: "100.0000", actual_finish: "2025-11-01" },
    ],
    actualPayments: [{ id: "paid", serviceId: "s1", amount: 30.25, paidAt: "2025-07-01" }],
    openPayables: [{ id: "open", serviceId: "s1", amount: 9, dueDate: "2026-03-15" }],
    commitments: [
      { id: "contract", serviceId: "s1", kind: "contract", amount: 10, fallbackDate: "2026-03-30" },
      { id: "order", serviceId: "s1", kind: "purchase_order", amount: 8, dueDate: "2026-05-12" },
    ],
  });
  assert.equal(service(result).completedOn, "2025-11-01");
  assert.equal(result.totals.reviewBalance, 42.75);
  assert.equal(result.totals.projectedCost, 57.25);
  assert.equal(result.totals.engineeringProjected, 18);
  assert.equal(result.totals.committedPayable, 9);
  assert.equal(result.totals.actual, 30.25);
  assert.equal(result.totals.budget, 100);
  assert.equal(result.months.reduce((sum, row) => sum + row.projected, 0), 57.25);
  assert.ok(result.months.every(row => row.toCommit === 0 && row.toHire === 0 && row.toBuy === 0));
  assert.ok(!result.warnings.some(w => w.code === "service_without_future_schedule"));
});

test("apenas a conclusão de todas as atividades permite separar saldo, mesmo com dados fora de ordem", () => {
  const done = { ...base.activities[0], progressPercent: 100 };
  const reopened = { ...done, id: "other", progressPercent: 99.99 };
  for (const activities of [[done, reopened], [reopened, done], [], [{ ...done, actualFinish: "2026-02-01" }],
    [{ ...done, progressPercent: 0, actualFinish: "2026-01-01" }], [{ id: "no-dates", serviceId: "s1" }]]) {
    const result = buildUnifiedForecast({ ...base, activities });
    assert.equal(result.totals.reviewBalance, 0);
    assert.equal(result.totals.toCommit, 100);
  }
  const closed = { ...base, activities: [done] };
  assert.equal(buildUnifiedForecast(closed).totals.reviewBalance, 100);
  assert.equal(buildUnifiedForecast({ ...closed, incompleteData: true }).totals.toCommit, 100);
  const above = buildUnifiedForecast({ ...closed, openPayables: [{ serviceId: "s1", dueDate: "2026-01-29", amount: 125 }] });
  assert.equal(above.totals.reviewBalance, 0);
  assert.equal(above.totals.projectedCost, 125);
});

test("prazo fixo e parcelas mantêm as regras financeiras independentes do avanço", () => {
  for (const financialMode of ["payment_plan", "fixed_term"]) {
    const forecast = buildUnifiedForecast({ ...base, services: [{ ...base.services[0], financialMode,
      distributionStart: "2026-01-01", distributionEnd: "2026-04-30" }],
      activities: [{ ...base.activities[0], progressPercent: 100 }],
      openPayables: [{ serviceId: "s1", amount: 35, dueDate: "2026-03-02" }] });
    assert.equal(forecast.totals.reviewBalance, 0);
    assert.equal(forecast.totals.committedPayable, 35);
    assert.equal(forecast.totals.toCommit, financialMode === "fixed_term" ? 65 : 0);
  }
});

test("uma data limitada pelo horizonte não suprime obrigações subsequentes", () => {
  const result = buildUnifiedForecast({ ...base, activities: [{ ...base.activities[0], progressPercent: 100 }],
    actualPayments: [{ serviceId: "s1", paidAt: "1990-01-01", amount: 10 }],
    openPayables: [{ serviceId: "s1", dueDate: "2026-05-10", amount: 30 }],
    commitments: [{ serviceId: "s1", amount: 25, fallbackDate: "2026-06-15", kind: "contract" }] });
  assert.equal(result.totals.committedPayable, 30);
  assert.equal(result.totals.committedFuture, 25);
  assert.equal(result.totals.reviewBalance, 35);
  assert.equal(result.totals.projectedCost, 65);
});
