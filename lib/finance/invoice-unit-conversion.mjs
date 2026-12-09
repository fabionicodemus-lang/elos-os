export function invoiceUnitKey(unit) {
  return String(unit ?? "").replaceAll("³", "3").replace(/\s/g, "").toLowerCase();
}

export function invoiceConversionValues(quantity, unitPrice, factor) {
  const value = Number(factor);
  if (!Number.isFinite(value) || value <= 0 || value >= 1_000_000_000) {
    throw new Error("Informe um fator de conversão positivo e válido.");
  }
  return { quantity: Math.round(Number(quantity) * value * 1e6) / 1e6, unitPrice: Number(unitPrice) / value };
}

// A remembered factor belongs to one source and target unit pair.
// A supplier may bill the same product in tonnes today and kilograms tomorrow.
export function rememberedInvoiceConversion(mapping, sourceUnit, targetUnit) {
  if (!mapping?.source_unit_snapshot || !mapping?.input_unit_snapshot ||
      invoiceUnitKey(mapping.source_unit_snapshot) !== invoiceUnitKey(sourceUnit) ||
      invoiceUnitKey(mapping.input_unit_snapshot) !== invoiceUnitKey(targetUnit)) return null;
  try {
    const factor = Number(mapping.input_conversion_factor);
    invoiceConversionValues(1, 1, factor);
    if (invoiceUnitKey(sourceUnit) === invoiceUnitKey(targetUnit) && factor !== 1) return null;
    return factor;
  } catch { return null; }
}
