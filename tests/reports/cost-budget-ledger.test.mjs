import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import * as allocation from "../../lib/cost-vs-budget/allocated-title-values.mjs";
import * as coverage from "../../lib/cost-vs-budget/document-coverage.mjs";
import * as nativeAllocation from "../../lib/cost-vs-budget/native-allocation.mjs";
import * as balances from "../../lib/finance/title-balances.mjs";
const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    fileName: path,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const loadedModule = { exports: {} };
  new Function("require", "module", "exports", code)(
    (name) => (name in mocks ? mocks[name] : require(name)),
    loadedModule,
    loadedModule.exports,
  );
  return loadedModule.exports;
}
const pagination = load("../../lib/supabase-pagination.ts");
const mocks = {
  "@/lib/supabase-pagination": pagination,
  "../finance/title-balances.mjs": balances,
  "./native-allocation.mjs": nativeAllocation,
  "./allocated-title-values.mjs": allocation,
  "./document-coverage.mjs": coverage,
};
const native = load(
  "../../lib/cost-vs-budget/native-measurement-titles.ts",
  mocks,
);
mocks["./native-measurement-titles"] = native;
const server = load("../../lib/cost-vs-budget/server.ts", mocks);
const details = load("../../lib/cost-vs-budget/title-details.ts", mocks);
const scope = { companyId: "c", projectId: "p", budgetId: "b" };
function fixture() {
  return {
    projects: [{ id: "p", name: "Test" }],
    engineering_budgets: [{ id: "b", status: "approved", is_base: true }],
    engineering_services: [
      {
        id: "s",
        code: "01",
        description: "Work",
        development_cost_category: null,
      },
      {
        id: "land",
        code: "INC.01",
        description: "Land",
        development_cost_category: "land",
      },
    ],
    engineering_budget_items: [
      {
        id: "bi",
        budget_id: "b",
        service_id: "s",
        total_direct_cost: 5000,
        status: "active",
      },
    ],
    payables: [
      {
        id: "p1",
        source_system: "elos_os",
        amount: 600,
        adjusted_amount: 660,
        paid_amount: 660,
        status: "paid",
      },
      {
        id: "p2",
        source_system: "elos_import",
        amount: 400,
        paid_amount: 100,
        status: "open",
      },
      { id: "p3", source_system: "eobra", amount: 500, status: "paid" },
      {
        id: "p4",
        source_system: "elos_os",
        amount: 180,
        paid_amount: 100,
        status: "open",
      },
      { id: "p5", source_system: "manual", amount: 50, status: "paid" },
      { id: "p6", source_system: "manual", amount: 25, status: "paid" },
      {
        id: "p7",
        source_system: "koper_flow",
        amount: 100,
        paid_amount: 10,
        status: "cancelled",
      },
    ].map((p) => ({
      ...p,
      due_date: "2026-12-09",
      source_id: p.id,
      suppliers: null,
    })),
    payable_cost_allocations: [
      {
        payable_id: "p1",
        service_id: "s",
        allocation_amount: 600,
        source_system: "elos_import",
      },
      {
        payable_id: "p2",
        service_id: "s",
        allocation_amount: 400,
        source_system: null,
      },
      {
        payable_id: "p3",
        service_id: "s",
        allocation_amount: 500,
        source_system: "new_source",
        evidence: { nativeEvidence: { purchaseIds: ["order1"] } },
      },
      { payable_id: "p4", service_id: "s", allocation_amount: 180 },
      { payable_id: "p5", service_id: "land", allocation_amount: 50 },
      { payable_id: "p7", service_id: "s", allocation_amount: 100 },
    ],
    finance_manual_invoices: [
      { id: "manual", status: "approved", measurement_id: null },
      { id: "unbilled", status: "approved", measurement_id: null },
    ],
    finance_manual_invoice_items: [
      { id: "i1", invoice_id: "manual", service_id: "s", total_amount: 1000 },
      { id: "i2", invoice_id: "unbilled", service_id: "s", total_amount: 200 },
    ],
    finance_manual_invoice_installments: [
      { invoice_id: "manual", payable_id: "p1" },
      { invoice_id: "manual", payable_id: "p2" },
    ],
    execution_contract_measurements: [
      { id: "m", status: "invoiced", payable_id: "p4" },
    ],
    execution_contract_measurement_items: [
      { id: "mi", measurement_id: "m", service_id: "s", current_amount: 200 },
    ],
    procurement_purchase_orders: [
      {
        id: "order",
        status: "closed",
        source_system: "elos_import",
        source_id: "order1",
      },
    ],
    procurement_purchase_order_items: [
      {
        id: "oi",
        order_id: "order",
        cost_center_service_id: "s",
        ordered_quantity: 1,
        total_amount: 500,
      },
    ],
    finance_electronic_invoices: [
      { id: "nfe", status: "approved", order_id: "order" },
    ],
    finance_electronic_invoice_items: [
      {
        id: "ni",
        invoice_id: "nfe",
        order_item_id: "oi",
        cost_center_service_id: "s",
        total_amount: 500,
      },
    ],
    finance_electronic_invoice_installments: [
      { invoice_id: "nfe", payable_id: "p3" },
    ],
  };
}
function client(source, failTable) {
  const calls = [];
  const data = Object.fromEntries(
    Object.entries(source).map(([table, rows]) => [
      table,
      rows.map((r, i) => ({
        id: `${table}-${i}`,
        company_id: "c",
        project_id: "p",
        ...r,
      })),
    ]),
  );
  class Query {
    constructor(table) {
      this.table = table;
      this.rows = [...(data[table] ?? [])];
      this.filters = [];
      this.orders = [];
      calls.push(this);
    }
    select() {
      return this;
    }
    order(key) {
      this.orders.push(key);
      return this;
    }
    eq(k, v) {
      this.filters.push([k, v]);
      this.rows = this.rows.filter((r) => r[k] === v);
      return this;
    }
    neq(k, v) {
      this.rows = this.rows.filter((r) => r[k] !== v);
      return this;
    }
    in(k, v) {
      this.rows = this.rows.filter((r) => v.includes(r[k]));
      return this;
    }
    not(k, op, v) {
      this.rows = this.rows.filter((r) => r[k] !== v);
      return this;
    }
    gt(k, v) {
      this.rows = this.rows.filter((r) => r[k] > v);
      return this;
    }
    range(a, b) {
      return Promise.resolve(
        this.table === failTable
          ? { data: null, error: { message: "failed" } }
          : { data: this.rows.slice(a, b + 1), error: null },
      );
    }
    maybeSingle() {
      return Promise.resolve({ data: this.rows[0] ?? null, error: null });
    }
  }
  return { supabase: { from: (table) => new Query(table) }, calls };
}

test("todas as origens e rateios entram; nota/medição/pedido não duplicam financeiro nem somem custos não faturados", async () => {
  const original = fixture(),
    before = structuredClone(original);
  const { supabase, calls } = client(original);
  const result = await server.loadCostVsBudget({ supabase, ...scope });
  assert.deepEqual(result.errors, []);
  assert.equal(result.totals.paid, 1370);
  assert.equal(result.totals.unpaid, 600); // open 380 + unbilled 200 + measurement retention 20
  assert.equal(result.totals.forecast, 1970);
  assert.equal(result.totals.payableOpen, 380);
  assert.equal(result.totals.payableUnallocated, 25);
  assert.equal(result.totals.budget, 5000);
  const titles = await details.loadCostVsBudgetTitles({ supabase, ...scope });
  assert.equal(
    titles.titlesByRow.s.length,
    5,
    "native payment also explicitly allocated appears once",
  );
  assert.equal(
    titles.titlesByRow.s.reduce((s, t) => s + t.paidAllocatedAmount, 0),
    1370,
  );
  assert.equal(
    titles.titlesByRow.s.reduce((s, t) => s + t.openAllocatedAmount, 0),
    380,
  );
  assert.equal(
    titles.titlesByRow.s.find((t) => t.id === "p7").status,
    "cancelled",
  );
  assert.deepEqual(original, before);
  for (const call of calls) {
    assert.ok(call.filters.some(([k, v]) => k === "company_id" && v === "c"));
    if (!["engineering_services", "projects"].includes(call.table))
      assert.ok(call.filters.some(([k, v]) => k === "project_id" && v === "p"));
  }
});

test("filtro de empresa/obra exclui títulos e rateios de outro empreendimento", async () => {
  const data = fixture();
  data.payables.push({
    id: "foreign",
    company_id: "foreign",
    project_id: "other",
    status: "paid",
    amount: 99999,
  });
  data.payable_cost_allocations.push({
    company_id: "foreign",
    project_id: "other",
    payable_id: "foreign",
    service_id: "s",
    allocation_amount: 99999,
  });
  const { supabase } = client(data);
  const result = await server.loadCostVsBudget({ supabase, ...scope });
  assert.equal(result.totals.paid, 1370);
});

test("paginação financeira não perde títulos depois da primeira página", async () => {
  const data = fixture();
  data.payables = Array.from({ length: 1005 }, (_, i) => ({
    id: `t${i}`,
    amount: 1,
    status: "paid",
    due_date: "2026-12-09",
  }));
  data.payable_cost_allocations = data.payables.map((p) => ({
    payable_id: p.id,
    service_id: "s",
    allocation_amount: 1,
  }));
  const { supabase } = client(data);
  const result = await server.loadCostVsBudget({ supabase, ...scope });
  const detail = await details.loadCostVsBudgetTitles({ supabase, ...scope });
  assert.equal(result.totals.paid, 1005);
  assert.equal(detail.titlesByRow.s.length, 1005);
});

test("falha de consulta é propagada para ocultar o resumo incompleto", async () => {
  const { supabase } = client(fixture(), "payables");
  const result = await server.loadCostVsBudget({ supabase, ...scope });
  assert.ok(result.errors.includes("failed"));
});

test("retificação/juros/pagamento parcial e rateio parcial preservam centavos e saldo sem apropriar", () => {
  const result = allocation.allocateTitleValues(
    { amount: 3, adjusted_amount: 3.02, paid_amount: 0.02, status: "open" },
    [{ allocation_amount: 1 }, { allocation_amount: 1 }],
  );
  assert.deepEqual(result.rows, [
    { principal: 1, paid: 0.01, open: 1 },
    { principal: 1, paid: 0.01, open: 1 },
  ]);
  assert.equal(result.unallocated, 1);
  const invalid = allocation.allocateTitleValues(
    { amount: 100, status: "paid" },
    [{ allocation_amount: 200 }],
  );
  assert.equal(invalid.unallocated, 100);
  assert.equal(invalid.rows[0].paid, 0);
});

test("cobertura exige vínculo explícito; outra nota do mesmo serviço não é consumida", () => {
  const result = coverage.documentCoverage(
    [
      { payableIds: ["p", "p"], items: [{ serviceId: "s", amount: 200 }] },
      { payableIds: [], items: [{ serviceId: "s", amount: 500 }] },
    ],
    [{ payableId: "p", serviceId: "s", principal: 180 }],
  );
  assert.equal(result.get("s"), 180);
});
