import test from "node:test";
import assert from "node:assert/strict";
import { invoiceConversionValues, rememberedInvoiceConversion } from "../../lib/finance/invoice-unit-conversion.mjs";
import { findRememberedInvoiceProduct } from "../../lib/finance/invoice-product-memory.mjs";

test("tonnes to kilograms preserve invoice value and invert the unit price", () => {
  const actual = invoiceConversionValues(0.325, 4550.2461538462, 1000);
  assert.equal(actual.quantity, 325);
  assert.ok(Math.abs(actual.unitPrice - 4.5502461538462) < 1e-12);
  assert.ok(Math.abs(actual.quantity * actual.unitPrice - 0.325 * 4550.2461538462) < 1e-9);
});

test("metres to whole six-metre bars keep amounts consistent", () => {
  const actual = invoiceConversionValues(60, 5, 1 / 6);
  assert.equal(actual.quantity, 10);
  assert.equal(actual.unitPrice, 30);
  assert.equal(actual.quantity * actual.unitPrice, 300);
});

test("invalid factors fail instead of silently becoming identity conversions", () => {
  for (const value of [0, -1, NaN, Infinity, "", "abc", null, 1e9]) {
    assert.throws(() => invoiceConversionValues(1, 1, value));
  }
});

test("supplier memory is reused only for the exact source and target units", () => {
  const memory = { source_unit_snapshot: "TO", input_unit_snapshot: "kg", input_conversion_factor: 1000 };
  assert.equal(rememberedInvoiceConversion(memory, "to", " KG "), 1000);
  assert.equal(rememberedInvoiceConversion(memory, "KG", "kg"), null);
  assert.equal(rememberedInvoiceConversion(memory, "RL", "kg"), null);
  assert.equal(rememberedInvoiceConversion(memory, "TO", "un"), null);
  assert.equal(rememberedInvoiceConversion({ ...memory, input_conversion_factor: 0 }, "TO", "kg"), null);
  assert.equal(rememberedInvoiceConversion(null, "TO", "kg"), null);
});

test("reused supplier codes select the exact description and reject unknown variants", () => {
  const normalize = (value) => String(value ?? "").trim().toLowerCase();
  const broad = { product_key: "code:part", supplier_product_code: "PART", input_id: "legacy" };
  const first = { product_key: "desc:wire 12", supplier_product_code: "PART", input_id: "12" };
  const second = { product_key: "desc:wire 18", supplier_product_code: "PART", input_id: "18" };
  const rows = [broad, first, second];
  assert.equal(findRememberedInvoiceProduct(rows, "code:part", "wire 12", normalize), first);
  assert.equal(findRememberedInvoiceProduct(rows, "code:part", "wire 18", normalize), second);
  assert.equal(findRememberedInvoiceProduct(rows, "code:part", "wire 14", normalize), null);
  assert.equal(findRememberedInvoiceProduct([broad], "code:part", "wire 14", normalize), broad);
});

test("repeating conversion factors normalize quantities to the procurement precision", () => {
  assert.equal(invoiceConversionValues(60, 10, .1666666667).quantity, 10);
  assert.equal(invoiceConversionValues(1200, 9, .3333333333).quantity, 400);
});
