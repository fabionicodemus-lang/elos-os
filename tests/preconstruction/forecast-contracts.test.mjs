import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { contractRemainder, manualContractForTitle } from "../../lib/forecast/contract-balances.ts";
import { buildOutflowForecast } from "../../lib/forecast/outflow.mjs";

registerHooks({ resolve(specifier, context, next) {
  const paths = {
    "@/lib/supabase-pagination": "../../lib/supabase-pagination.ts",
    "@/lib/finance/title-balances.mjs": "../../lib/finance/title-balances.mjs",
    "@/lib/finance/payment-history": "../../lib/finance/payment-history.ts",
    "@/app/engenharia/curvas/curve-calculations.mjs": "../../app/engenharia/curvas/curve-calculations.mjs",
    "./contract-balances": "../../lib/forecast/contract-balances.ts",
  };
  return next(paths[specifier] ? new URL(paths[specifier], import.meta.url).href : specifier, context);
} });
const { loadProjectForecast } = await import("../../lib/forecast/server.ts");

const invoice = { id: "note", status: "approved", contract_id: "ct", supplier_id: "sup", measurement_id: "m", document_type: "service_invoice" };
const title = { id: "a", status: "paid", amount: 70, paid_amount: 70, source_id: "manual_invoice:note:1", supplier_id: "sup", due_date: "2026-11-07", created_at: "2026-11-01" };
const asOfDate = "2026-12-15";

test("aceita contrato explícito e medição válida, recusa origens conflitantes, cancelamento e fornecedor isolado", () => {
  const resolve = (changes, pay = {}) => manualContractForTitle({ ...title, ...pay },
    new Map([["note", { ...invoice, ...changes }]]), new Map([["m", { contract_id: "ct" }]]),
    new Map([["ct", { supplier_id: "sup" }]]));
  assert.equal(resolve({}), "ct");
  assert.equal(resolve({ measurement_id: null }), "ct");
  assert.equal(resolve({ contract_id: null }), "ct");
  for (const changes of [{ contract_id: null, measurement_id: null }, { contract_id: "other" },
    { status: "cancelled" }, { status: "draft" }, { measurement_id: "unknown" }, { supplier_id: "other" }]) {
    assert.equal(resolve(changes), null);
  }
  for (const pay of [{ source_id: "nfe:note:1" }, { source_id: null }, { supplier_id: "another" }, { status: "cancelled" }]) {
    assert.equal(resolve({}, pay), null);
  }
});

test("o saldo cobre apenas a parte medida em aberto sem título e a parte por medir ainda não coberta", () => {
  assert.deepEqual(contractRemainder(100, 75, 30, 25), { unbilled: 25, approvedResidual: 20 });
  assert.deepEqual(contractRemainder(100, 75, 70, 20), { unbilled: 10, approvedResidual: 0 });
  assert.deepEqual(contractRemainder(100, 115, 110, 0), { unbilled: 0, approvedResidual: 5 });
  assert.deepEqual(contractRemainder(100, 80, 110, 20), { unbilled: 0, approvedResidual: 0 });
  assert.deepEqual(contractRemainder(1, 0.3, 0.1 + 0.2, 0), { unbilled: 0.7, approvedResidual: 0 });
});

async function simulate({ payables = [title], note = invoice, direct = false, split = false, order = false, measured = 100 } = {}) {
  const rows = {
    projects: [{ id: "project" }],
    engineering_schedule_baselines: [{ id: "base", budget_id: "budget", status: "approved" }],
    engineering_services: [{ id: "s", code: "01" }, { id: "x", code: "02" }],
    execution_service_contracts: [{ id: "ct", supplier_id: "sup", status: "active", end_date: "2026-11-30", payment_days: 0 }],
    execution_service_contract_items: [{ id: "item", contract_id: "ct", service_id: "s", total_value: 100 }],
    execution_contract_measurements: [{ id: "m", contract_id: "ct", status: "invoiced", gross_amount: measured, payable_id: direct ? "a" : null }],
    execution_contract_measurement_items: [{ measurement_id: "m", contract_id: "ct", service_id: "s", current_amount: measured }],
    finance_manual_invoices: [note],
    payables,
    payable_cost_allocations: payables.flatMap(p => [
      { payable_id: p.id, service_id: "s", allocation_amount: 5 },
      ...(split ? [{ payable_id: p.id, service_id: "x", allocation_amount: 2 }] : []),
    ]),
    procurement_purchase_orders: order ? [{ id: "po", status: "issued", total_amount: 20, issue_date: "2026-10-01", supplier_id: "sup" }] : [],
    events: payables.filter(p => p.paid_amount).map(p => ({ event_id: "event-" + p.id, title_kind: "payable", title_id: p.id,
      occurred_on: "2026-11-07", amount: p.paid_amount, kind: "payment" })),
  };
  function query(table) {
    const data = rows[table] ?? [];
    return {
      select() { return this; }, eq() { return this; }, in() { return this; }, order() { return this; },
      is() { return this; }, lte() { return this; }, maybeSingle() { return { data: data[0], error: null }; },
      range(from, to) { return { data: data.slice(from, to + 1), error: null }; },
    };
  }
  const { forecast, errors } = await loadProjectForecast({ asOfDate, companyId: "company", projectId: "project",
    supabase: { from: query, rpc: () => query("events") } });
  assert.deepEqual(errors, []);
  return buildOutflowForecast({ asOfDate, projects: [{ id: "project", forecast }] });
}

test("parcelas pagas e parcialmente baixadas não reaparecem em Sem nota nem em atrasos", async () => {
  const second = { ...title, id: "b", source_id: "manual_invoice:note:2", amount: 30, paid_amount: 10, status: "open", due_date: "2026-12-23" };
  const result = await simulate({ payables: [title, second] });
  assert.equal(result.cost.actual, 80);
  assert.equal(result.thisMonth.launched, 20);
  assert.equal(result.totals.noInvoice, 0);
  assert.equal(result.overdue.noInvoice, 0);
  assert.equal(result.totals.total, 20);
});

test("a medição direta e a referência na nota contam o mesmo pagamento somente uma vez", async () => {
  const result = await simulate({ direct: true });
  assert.equal(result.cost.actual, 70);
  assert.equal(result.totals.noInvoice, 30);
});

test("só o rateio do serviço contratado reduz seu saldo, mesmo sem medição individual", async () => {
  const result = await simulate({ split: true, measured: 10, note: { ...invoice, measurement_id: null } });
  assert.equal(result.cost.actual, 70);
  assert.equal(result.totals.noInvoice, 50);
  assert.equal(result.services.find(s => s.code === "02").actual, 20);
});

test("parcela já ligada a contrato não liquida pedido de compra do mesmo fornecedor", async () => {
  assert.equal((await simulate({ order: true })).totals.noInvoice, 50);
  assert.equal((await simulate({ note: { ...invoice, status: "cancelled" } })).totals.noInvoice, 100);
});

test("previsão reimportada com nota cancelada gera conferência sem baixar parcelas", async () => {
  const { importedEstimateReview } = await import("../../lib/forecast/contract-balances.ts");
  const cancelled = { ...invoice, document_number: "PREV FIN 99", status: "cancelled" };
  const pending = { supplier_id: "sup", source_system: "elos_import", document: cancelled.document_number, due_date: "2027-02-10" };
  const review = importedEstimateReview([cancelled]);
  review.add(pending, 80.50);
  review.add({ ...pending, due_date: "2027-01-10" }, 30);
  review.add({ ...pending, supplier_id: "other" }, 90);
  review.add({ ...pending, source_system: "elos_os" }, 100);
  review.add({ ...pending, document: "OUTRO" }, 20);
  review.add(pending, 0);
  assert.deepEqual(review.rows(), [{ supplierId: "sup", document: "PREV FIN 99", count: 2, amount: 110.5, start: "2027-01-10", end: "2027-02-10" }]);
  const result = await simulate({ payables: [{ ...title, ...pending, status: "open", paid_amount: 5, source_id: "bill:1" }], note: cancelled });
  assert.equal(result.totals.launched, 65);
  assert.equal(result.cost.actual, 5);
});
