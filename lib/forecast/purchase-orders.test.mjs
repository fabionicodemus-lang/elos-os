import test from "node:test";
import assert from "node:assert/strict";
import { buildPurchaseOrderCommitments } from "./purchase-orders.mjs";

function close(actual, expected, precision = 0.0001) {
  assert.ok(Math.abs(actual - expected) <= precision, `${actual} != ${expected}`);
}

const order = { id: "o1", orderNumber: "PC-0001", supplierId: "f1", supplierName: "Fornecedor", issueDate: "2026-12-02", totalAmount: 1000, imported: true };

test("pedido sem nota vira comprometido na data do pedido + 30 dias", () => {
  const result = buildPurchaseOrderCommitments({ orders: [order], items: [{ orderId: "o1", serviceId: "s1", totalAmount: 1000, orderedQuantity: 10 }], asOfDate: "2026-12-11" });
  assert.equal(result.commitments.length, 1);
  assert.equal(result.commitments[0].kind, "purchase_order");
  assert.equal(result.commitments[0].dueDate, "2027-01-01");
  close(result.commitments[0].amount, 1000);
  assert.equal(result.openOrders[0].orderNumber, "PC-0001");
});

test("valor é rateado pelos serviços dos itens, descontada a parte cancelada", () => {
  const result = buildPurchaseOrderCommitments({
    orders: [{ ...order, totalAmount: 900 }],
    items: [
      { orderId: "o1", serviceId: "s1", totalAmount: 600, orderedQuantity: 10, cancelledQuantity: 5 },
      { orderId: "o1", serviceId: "s2", totalAmount: 600, orderedQuantity: 10 },
    ],
    asOfDate: "2026-12-11",
  });
  close(result.commitments.find((row) => row.serviceId === "s1").amount, 300);
  close(result.commitments.find((row) => row.serviceId === "s2").amount, 600);
});

test("nota vinculada ao pedido abate o valor", () => {
  const result = buildPurchaseOrderCommitments({ orders: [order], items: [], linkedInvoices: [{ orderId: "o1", amount: 400 }], asOfDate: "2026-12-11" });
  close(result.commitments[0].amount, 600);
  assert.equal(result.commitments[0].serviceId, null);
});

test("título do mesmo fornecedor lançado depois do pedido abate (pedido do Koper ainda emitido)", () => {
  const result = buildPurchaseOrderCommitments({
    orders: [order],
    items: [{ orderId: "o1", serviceId: "s1", totalAmount: 1000 }],
    supplierPayables: [{ supplierId: "f1", createdAt: "2026-12-10", amount: 1000 }],
    asOfDate: "2026-12-11",
  });
  assert.equal(result.commitments.length, 0);
  assert.equal(result.openOrders.length, 0);
});

test("título anterior ao pedido não abate, e cada título abate um pedido só", () => {
  const result = buildPurchaseOrderCommitments({
    orders: [order, { ...order, id: "o2", orderNumber: "PC-0002", issueDate: "2026-12-05", totalAmount: 500 }],
    items: [],
    supplierPayables: [
      { supplierId: "f1", createdAt: "2026-11-20", amount: 5000 },
      { supplierId: "f1", createdAt: "2026-12-06", amount: 1200 },
    ],
    asOfDate: "2026-12-11",
  });
  const byOrder = Object.fromEntries(result.openOrders.map((row) => [row.orderNumber, row]));
  assert.equal(byOrder["PC-0001"], undefined);
  close(byOrder["PC-0002"].pendingAmount, 300);
  close(byOrder["PC-0002"].matchedByPayables, 200);
});

test("centro de custo de incorporação fica fora", () => {
  const result = buildPurchaseOrderCommitments({
    orders: [order],
    items: [{ orderId: "o1", serviceId: "terreno", totalAmount: 1000 }],
    excludedServiceIds: new Set(["terreno"]),
    asOfDate: "2026-12-11",
  });
  assert.equal(result.commitments.length, 0);
});
