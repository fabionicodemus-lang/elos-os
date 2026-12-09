import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as balances from "../../lib/finance/title-balances.mjs";

function load(path, mocks = {}) {
  const code = ts.transpileModule(
    readFileSync(new URL(path, import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const loadedModule = { exports: {} };
  new Function("require", "module", "exports", code)(
    (name) => {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`);
      return mocks[name];
    },
    loadedModule,
    loadedModule.exports,
  );
  return loadedModule.exports;
}
const pagination = load("../../lib/supabase-pagination.ts");
const history = load("../../lib/finance/payment-history.ts");
const { loadPayableDetail } = load("../../lib/finance/payable-detail.ts", {
  "../supabase-pagination": pagination,
  "./payment-history": history,
  "./title-balances.mjs": balances,
});
const id = "11111111-1111-4111-8111-111111111111";
function client(source, events = [], fail = "") {
  const calls = [],
    rpcs = [];
  const data = Object.fromEntries(
    Object.entries(source).map(([table, rows]) => [
      table,
      rows.map((row, index) => ({
        id: `${table}-${index}`,
        company_id: "c",
        project_id: "p",
        ...row,
      })),
    ]),
  );
  class Query {
    constructor(table) {
      this.table = table;
      this.rows = data[table] ?? [];
      this.filters = [];
      calls.push(this);
    }
    select() {
      return this;
    }
    eq(k, v) {
      this.filters.push([k, v]);
      this.rows = this.rows.filter((row) => row[k] === v);
      return this;
    }
    is(k, v) {
      return this.eq(k, v);
    }
    in(k, vs) {
      this.filters.push([k, vs]);
      this.rows = this.rows.filter((row) => vs.includes(row[k]));
      return this;
    }
    order() {
      return this;
    }
    range(a, b) {
      return Promise.resolve({
        data: this.rows.slice(a, b + 1),
        error: this.table === fail ? { message: "unavailable" } : null,
      });
    }
    maybeSingle() {
      return Promise.resolve({
        data: this.rows[0] ?? null,
        error: this.table === fail ? { message: "unavailable" } : null,
      });
    }
  }
  return {
    calls,
    rpcs,
    from: (table) => new Query(table),
    rpc: (name, params) => {
      rpcs.push({ name, params });
      return {
        range: async (a, b) => ({
          data: events.slice(a, b + 1),
          error: fail === "history" ? { message: "unavailable" } : null,
        }),
      };
    },
  };
}
function fixture() {
  return {
    payables: [
      {
        id,
        document: "NF-1",
        amount: 1000,
        adjusted_amount: 1100,
        paid_amount: 250,
        due_date: "2026-12-09",
        status: "open",
        origin: "manual_invoice",
        source_system: "elos_os",
        notes: "Serviço contratado",
        suppliers: { legal_name: "Fornecedor", tax_id: "123" },
        projects: { name: "Obra", code: "O1" },
      },
    ],
    finance_manual_invoice_installments: [
      { payable_id: id, invoice_id: "invoice" },
    ],
    finance_manual_invoices: [
      {
        id: "invoice",
        registry_number: "NM-1",
        document_number: "123",
        gross_amount: 2000,
        measurement_id: "measurement",
        contract_id: "contract",
        material_receipt_id: "receipt",
      },
    ],
    finance_manual_invoice_items: [
      {
        invoice_id: "invoice",
        description: "Concreto",
        quantity: 4,
        unit_snapshot: "m³",
        total_amount: 2000,
      },
    ],
    execution_contract_measurements: [
      {
        id: "measurement",
        payable_id: id,
        contract_id: "contract",
        measurement_number: "MED-1",
        gross_amount: 2000,
      },
    ],
    execution_service_contracts: [
      { id: "contract", contract_number: "CT-1", current_value: 10000 },
    ],
    procurement_material_receipts: [
      {
        id: "receipt",
        order_id: "order",
        receipt_number: "REC-1",
        invoice_amount: 2000,
      },
    ],
    procurement_purchase_orders: [
      { id: "order", order_number: "PC-1", total_amount: 2000 },
    ],
    payable_cost_allocations: [
      {
        payable_id: id,
        allocation_amount: 1000,
        wbs_code_snapshot: "03.01",
        service_name_snapshot: "Fundação",
      },
    ],
  };
}
const payment = {
  event_id: "event",
  title_id: id,
  title_kind: "payable",
  project_id: "p",
  occurred_on: "2026-12-01",
  amount: "250.00",
  kind: "payment",
  medium: "PIX",
  account_name: "Banco",
  source_system: "elos_os",
};

test("detalhes conciliam parcial, apropriações e cadeia de documentos sem duplicar medição", async () => {
  const db = client(fixture(), [payment]);
  const d = await loadPayableDetail(db, "c", "p", id);
  assert.equal(
    d.amounts
      .find((x) => x.label === "Saldo exigível")
      .value.replace(/\s/g, ""),
    "R$850,00",
  );
  assert.equal(d.paid, 250);
  assert.equal(d.payments.length, 1);
  assert.equal(d.warnings.length, 0);
  assert.equal(d.documents.filter((x) => x.kind === "Medição").length, 1);
  assert.deepEqual(
    d.documents.map((x) => x.kind),
    [
      "Nota manual",
      "Medição",
      "Contrato",
      "Pedido de compra",
      "Recebimento de materiais",
    ],
  );
  assert.equal(d.documents[0].items[0].description, "Concreto");
  assert.equal(
    d.documents[0].href,
    "/financeiro/notas-manuais?invoice=invoice",
  );
  assert.equal(d.allocations[0].code, "03.01");
  for (const call of db.calls) {
    assert.ok(call.filters.some(([k, v]) => k === "company_id" && v === "c"));
    assert.ok(call.filters.some(([k, v]) => k === "project_id" && v === "p"));
  }
  assert.deepEqual(db.rpcs[0].params.p_title_ids, [id]);
});

test("empresa e obra são verificadas antes de carregar relações", async () => {
  for (const scope of [
    ["other", "p"],
    ["c", "other"],
  ]) {
    const db = client(fixture());
    await assert.rejects(loadPayableDetail(db, ...scope, id), /não encontrado/);
    assert.equal(db.calls.length, 1);
    assert.equal(db.rpcs.length, 0);
  }
  const f = fixture();
  f.finance_manual_invoices[0].company_id = "other";
  const d = await loadPayableDetail(client(f, [payment]), "c", "p", id);
  assert.equal(
    d.documents.some((x) => x.kind === "Nota manual"),
    false,
  );
});

test("visão geral limita relações à obra do título e não cria link para contexto incorreto", async () => {
  const db = client(fixture(), [payment]);
  const d = await loadPayableDetail(db, "c", null, id);
  assert.ok(d.documents.every((x) => x.href === null));
  assert.ok(
    db.calls
      .slice(1)
      .every((call) =>
        call.filters.some(([k, v]) => k === "project_id" && v === "p"),
      ),
  );
});

test("paginação preserva todas as apropriações; falha é sinalizada sem inventar histórico", async () => {
  const f = fixture();
  f.payable_cost_allocations = Array.from({ length: 1005 }, (_, i) => ({
    id: String(i),
    payable_id: id,
    allocation_amount: 1,
  }));
  const d = await loadPayableDetail(client(f, [], "history"), "c", "p", id);
  assert.equal(d.allocations.length, 1005);
  assert.equal(d.paid, 250);
  assert.equal(d.payments.length, 0);
  assert.ok(d.warnings.some((x) => x.includes("histórico")));
  const failed = await loadPayableDetail(
    client(f, [payment], "finance_manual_invoices"),
    "c",
    "p",
    id,
  );
  assert.ok(failed.warnings.some((x) => x.includes("notas manuais")));
});

test("nota eletrônica e imposto aparecem por vínculo explícito", async () => {
  const f = fixture();
  f.finance_electronic_invoice_installments = [
    { payable_id: id, invoice_id: "xml" },
  ];
  f.finance_electronic_invoices = [
    { id: "xml", invoice_number: "88", invoice_total: 300 },
  ];
  f.finance_tax_obligations = [
    {
      payable_id: id,
      manual_invoice_id: "invoice",
      reference: "INSS",
      total_amount: 50,
    },
  ];
  const d = await loadPayableDetail(client(f, [payment]), "c", "p", id);
  assert.equal(d.documents.filter((x) => x.kind === "Nota manual").length, 1);
  assert.ok(
    d.documents.some(
      (x) => x.kind === "Nota eletrônica" && x.href.endsWith("invoice=xml"),
    ),
  );
  assert.ok(d.documents.some((x) => x.kind === "Imposto"));
});

test("ação exige permissão e rejeita mudança de contexto antes da consulta", async () => {
  let called = false,
    permission;
  const action = load("../../app/financeiro/contas-a-pagar/detail-actions.ts", {
    "@/lib/workspace": {
      requireCompanyPermission: async (value) => {
        permission = value;
        return { supabase: {}, companyId: "c", projectId: "p" };
      },
    },
    "@/lib/finance/payable-detail": {
      loadPayableDetail: async () => {
        called = true;
        return {};
      },
    },
  });
  assert.ok(
    (await action.getPayableDetail(id, "other", "p")).error.includes("mudou"),
  );
  assert.equal(permission, "payables.view");
  assert.equal(called, false);
  assert.ok((await action.getPayableDetail("invalid", "c", "p")).error);
  assert.equal(called, false);
  await action.getPayableDetail(id, "c", "p");
  assert.equal(called, true);
});
