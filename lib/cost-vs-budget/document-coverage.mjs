/** Only explicit document/title links offset recognized operational costs. */
export function documentCoverage(documents, financialRows) {
  const byPayable = new Map();
  for (const row of financialRows)
    byPayable.set(row.payableId, [
      ...(byPayable.get(row.payableId) ?? []),
      row,
    ]);
  const byService = new Map();
  for (const doc of documents) {
    const items = new Map();
    for (const item of doc.items)
      items.set(
        item.serviceId,
        (items.get(item.serviceId) ?? 0) +
          Math.max(0, Number(item.amount) || 0),
      );
    const coverage = new Map();
    for (const id of new Set(doc.payableIds))
      for (const row of byPayable.get(id) ?? [])
        coverage.set(
          row.serviceId,
          (coverage.get(row.serviceId) ?? 0) + row.principal,
        );
    for (const [serviceId, cost] of items)
      byService.set(
        serviceId,
        (byService.get(serviceId) ?? 0) +
          Math.min(cost, coverage.get(serviceId) ?? 0),
      );
  }
  return byService;
}
