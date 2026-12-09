import test from "node:test";
import assert from "node:assert/strict";
import { adjustedTotal, lateFeeBase, resolveLateFeePolicy, suggestLateFee } from "../../lib/finance/late-fee.mjs";

const SALE = "00000000-0000-4000-8000-000000000001";
const components = { amount: 2595.96, correction_amount: 318.54, installment_interest_amount: 0, other_accrual_amount: 0, paid_amount: 0 };

test("contrato vence o padrão do empreendimento; sem regra retorna null", () => {
  const rows = [{ sale_id: null, fine_percent: "2.0000" }, { sale_id: SALE, fine_percent: "1.5" }];
  assert.deepEqual(resolveLateFeePolicy(rows, SALE), { percent: 1.5, source: "contract" });
  assert.deepEqual(resolveLateFeePolicy(rows, "outro"), { percent: 2, source: "project" });
  assert.equal(resolveLateFeePolicy([], SALE), null);
  assert.equal(resolveLateFeePolicy(null, SALE), null);
});

test("multa sugerida só com atraso, sobre o devido sem multa e sem desconto", () => {
  const policy = { percent: 2, source: "project" };
  assert.equal(lateFeeBase(components), 2914.5);
  assert.deepEqual(suggestLateFee({ components, dueDate: "2026-12-01", today: "2026-12-09", policy }), { base: 2914.5, overdue: true, amount: 58.29, reason: "ok" });
  assert.equal(suggestLateFee({ components, dueDate: "2026-12-09", today: "2026-12-09", policy }).reason, "not_overdue");
  assert.equal(suggestLateFee({ components, dueDate: "2026-12-01", today: "2026-12-09", policy: null }).reason, "missing");
  assert.equal(suggestLateFee({ components: { ...components, paid_amount: 2914.5 }, dueDate: "2026-12-01", today: "2026-12-09", policy }).amount, 0);
});

test("novo total segue a fórmula do banco", () => {
  assert.equal(adjustedTotal(components, 58.29, 10), 2962.79);
  assert.equal(adjustedTotal(components, "", ""), 2914.5);
});
