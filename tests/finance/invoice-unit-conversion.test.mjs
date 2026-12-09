import test from "node:test";
import assert from "node:assert/strict";
import { invoiceConversionValues, rememberedInvoiceConversion } from "../../lib/finance/invoice-unit-conversion.mjs";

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
