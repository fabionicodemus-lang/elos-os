import test from "node:test";
import assert from "node:assert/strict";
import { buildUnifiedForecast } from "./engine.mjs";
import { buildOutflowForecast, addMonthsToKey } from "./outflow.mjs";

function close(actual, expected, precision = 0.0001) {
  assert.ok(Math.abs(actual - expected) <= precision, `${actual} != ${expected}`);
}

const forecast = buildUnifiedForecast({
  asOfDate: "2026-12-11",
  defaultPaymentDays: 30,
  services: [{ id: "s1", code: "01", name: "Estrutura", budgetAmount: 1000, materialBudget: 600 }],
  activities: [{ id: "a1", serviceId: "s1", currentStart: "2027-01-04", currentFinish: "2027-03-31", progressPercent: 0, assignedCost: 1000 }],
  actualPayments: [{ id: "p0", kind: "material", serviceId: "s1", amount: 100, paidAt: "2026-10-10" }],
  openPayables: [
    { id: "p1", kind: "material", serviceId: "s1", amount: 50, dueDate: "2026-11-20" },
    { id: "p2", kind: "material", serviceId: "s1", amount: 70, dueDate: "2027-01-10" },
  ],
  commitments: [
    { id: "po1", kind: "purchase_order", serviceId: "s1", amount: 30, dueDate: "2026-11-30" },
    { id: "c1", kind: "contract", serviceId: "s1", amount: 200, paymentDays: 30 },
  ],
});

const outflow = buildOutflowForecast({
  asOfDate: "2026-12-11",
  horizonMonths: 2,
  projects: [{
    id: "flow",
    name: "Flow",
    forecast,
    openPurchaseOrders: [{ id: "po1", orderNumber: "PC-0001", supplierName: "Fornecedor", issueDate: "2026-10-31", dueDate: "2026-11-30", totalAmount: 30, pendingAmount: 30, imported: true }],
  }],
});

test("o total futuro fecha com o motor: lançado + sem nota + a comprometer", () => {
  const service = forecast.services.find((row) => row.id === "s1");
  close(outflow.totals.total, service.committedPayable + service.committedFuture + service.toCommit);
  close(outflow.totals.toBuy + outflow.totals.toHire, service.toCommit);
});

test("título vencido e pedido com prazo passado vão para o mês atual com alerta", () => {
  const december = outflow.months.find((month) => month.key === "2026-12");
  close(december.launched, 50);
  close(december.overdueLaunched, 50);
  close(december.noInvoice, 30);
  close(december.overdueNoInvoice, 30);
  close(outflow.overdue.launched, 50);
  close(outflow.overdue.noInvoice, 30);
  assert.equal(outflow.overdue.purchaseOrders, 1);
  assert.equal(outflow.purchaseOrders[0].monthKey, "2026-12");
  assert.ok(outflow.months.every((month) => month.key >= "2026-12"));
});

test("horizonte limita os meses visíveis e o resto vai para depois do período", () => {
  assert.ok(outflow.months.every((month) => month.key <= "2027-01"));
  const visible = outflow.months.reduce((sum, month) => sum + month.total, 0);
  close(visible + outflow.beyond.total, outflow.totals.total);
  const unlimited = buildOutflowForecast({ asOfDate: "2026-12-11", projects: [{ id: "flow", name: "Flow", forecast }] });
  close(outflow.nextThreeMonths.total, unlimited.months.filter((month) => month.key <= "2027-02").reduce((sum, month) => sum + month.total, 0));
});

test("realizado não entra nas saídas futuras", () => {
  assert.ok(!outflow.months.some((month) => month.key === "2026-10"));
  close(outflow.cost.actual, 100);
});

test("detalhamento do mês soma o total do mês", () => {
  for (const month of outflow.months) {
    const rows = outflow.servicesByMonth[month.key] ?? [];
    close(rows.reduce((sum, row) => sum + row.total, 0), month.total);
  }
});

test("várias obras somam no consolidado", () => {
  const both = buildOutflowForecast({ asOfDate: "2026-12-11", projects: [{ id: "a", name: "A", forecast }, { id: "b", name: "B", forecast }] });
  close(both.totals.total, outflow.totals.total * 2);
  close(both.cost.budget, 2000);
});

test("soma de meses", () => {
  assert.equal(addMonthsToKey("2026-12", 1), "2027-01");
  assert.equal(addMonthsToKey("2026-01", -1), "2025-12");
});

test("a conferência de uma obra não reduz as saídas de outra com o mesmo serviço", () => {
  const input = { asOfDate: "2026-12-15", services: [{ id: "s", budgetAmount: 200, materialBudget: 150 }],
    openPayables: [{ serviceId: "s", amount: 15, dueDate: "2027-01-05" }] };
  const done = buildUnifiedForecast({ ...input, activities: [{ id: "a", serviceId: "s", progressPercent: 100 }] });
  const active = buildUnifiedForecast({ ...input, activities: [{ id: "a", serviceId: "s", progressPercent: 50,
    plannedStart: "2026-12-16", plannedFinish: "2026-12-20" }] });
  const result = buildOutflowForecast({ asOfDate: input.asOfDate, projects: [
    { id: "x", name: "Obra X", forecast: done }, { id: "y", name: "Obra Y", forecast: active },
  ] });
  assert.equal(done.totals.reviewBalance, 185);
  assert.equal(active.totals.reviewBalance, 0);
  close(result.totals.launched, 30);
  close(result.totals.toBuy + result.totals.toHire, 185);
  close(result.totals.total, 215);
  close(result.months.find(m => m.key === "2027-01").total, 215);
  close(result.cost.projectedCost, 215);
});
