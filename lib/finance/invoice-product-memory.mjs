// Description-specific rows isolate a supplier code reused for different goods.
export function findRememberedInvoiceProduct(rows, productKey, description, normalizeCode) {
  const exact = rows.find((row) => row.product_key === `desc:${description}`);
  if (exact) return exact;
  if (productKey.startsWith("code:") && rows.some((row) =>
    row.product_key.startsWith("desc:") &&
    normalizeCode(row.supplier_product_code) === productKey.slice(5))) return null;
  return rows.find((row) => row.product_key === productKey) ?? null;
}
