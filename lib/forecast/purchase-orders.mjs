/**
 * Pedidos de compra emitidos e ainda sem nota → camada "comprometido" da previsão.
 *
 * Regras (decisão de Fábio, 11/12/2026):
 * - o valor sai na data do pedido + 30 dias;
 * - o valor é rateado pelos centros de custo (serviços) dos itens, descontada a parte cancelada;
 * - centro de custo de incorporação (terreno, comissões...) fica fora, como nas notas;
 * - o que já tem nota (invoiced_amount ou NF-e vinculada ao pedido) sai do pedido;
 * - pedido importado do Koper pode seguir "emitido" depois que a nota foi lançada, sem vínculo
 *   pedido → título. Para não contar duas vezes, títulos do mesmo fornecedor lançados a partir da
 *   data do pedido (fora de medições de contrato) abatem os pedidos em aberto, do mais antigo ao
 *   mais novo. Cada título abate uma vez só.
 */

const DAY_MS = 86_400_000;

function number(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function addDays(value, days) {
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return String(value).slice(0, 10);
  return new Date(date.getTime() + Math.max(0, days) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * @param {{
 *   orders: Array<{ id: string, orderNumber: string, supplierId?: string|null, supplierName?: string|null, issueDate?: string|null, createdAt?: string|null, totalAmount: number, invoicedAmount?: number, imported?: boolean }>,
 *   items: Array<{ orderId: string, serviceId?: string|null, totalAmount: number, orderedQuantity?: number, cancelledQuantity?: number }>,
 *   linkedInvoices?: Array<{ orderId: string, amount: number }>,
 *   supplierPayables?: Array<{ supplierId: string, createdAt: string, amount: number }>,
 *   excludedServiceIds?: Set<string> | string[],
 *   asOfDate: string,
 *   paymentDays?: number,
 * }} input
 */
export function buildPurchaseOrderCommitments(input) {
  const paymentDays = input.paymentDays ?? 30;
  const excluded = new Set(input.excludedServiceIds ?? []);

  const invoicedByOrder = new Map();
  for (const invoice of input.linkedInvoices ?? []) {
    invoicedByOrder.set(invoice.orderId, number(invoicedByOrder.get(invoice.orderId)) + number(invoice.amount));
  }
  const itemsByOrder = new Map();
  for (const item of input.items ?? []) {
    const rows = itemsByOrder.get(item.orderId) ?? [];
    rows.push(item);
    itemsByOrder.set(item.orderId, rows);
  }
  const poolBySupplier = new Map();
  for (const payable of input.supplierPayables ?? []) {
    if (!payable.supplierId) continue;
    const rows = poolBySupplier.get(payable.supplierId) ?? [];
    rows.push({ createdAt: String(payable.createdAt ?? "").slice(0, 10), remaining: Math.max(0, number(payable.amount)) });
    poolBySupplier.set(payable.supplierId, rows);
  }
  for (const rows of poolBySupplier.values()) rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const orderDate = (order) => String(order.issueDate ?? order.createdAt ?? input.asOfDate).slice(0, 10);
  const orders = [...(input.orders ?? [])].sort((a, b) => orderDate(a).localeCompare(orderDate(b)) || String(a.orderNumber).localeCompare(String(b.orderNumber)));

  const commitments = [];
  const openOrders = [];
  const serviceIds = new Set();

  for (const order of orders) {
    const invoiced = Math.max(number(order.invoicedAmount), number(invoicedByOrder.get(order.id)));
    let pending = Math.max(0, number(order.totalAmount) - invoiced);
    let matchedByPayables = 0;
    const issued = orderDate(order);
    for (const candidate of order.supplierId ? poolBySupplier.get(order.supplierId) ?? [] : []) {
      if (pending <= 0.005) break;
      if (candidate.remaining <= 0.005 || candidate.createdAt < issued) continue;
      const used = Math.min(pending, candidate.remaining);
      candidate.remaining -= used;
      pending -= used;
      matchedByPayables += used;
    }
    if (pending <= 0.005) continue;

    const dueDate = addDays(issued, paymentDays);
    const weighted = (itemsByOrder.get(order.id) ?? []).map((item) => {
      const ordered = number(item.orderedQuantity);
      const activeShare = ordered > 0 ? Math.max(0, 1 - number(item.cancelledQuantity) / ordered) : 1;
      return { serviceId: item.serviceId ?? null, weight: Math.max(0, number(item.totalAmount)) * activeShare };
    }).filter((item) => item.weight > 0);
    const weightTotal = weighted.reduce((sum, item) => sum + item.weight, 0);
    const parts = weightTotal > 0 ? weighted : [{ serviceId: null, weight: 1 }];
    const partsTotal = weightTotal > 0 ? weightTotal : 1;

    let counted = 0;
    parts.forEach((part, index) => {
      if (part.serviceId && excluded.has(part.serviceId)) return;
      const amount = pending * part.weight / partsTotal;
      if (amount <= 0) return;
      counted += amount;
      if (part.serviceId) serviceIds.add(part.serviceId);
      commitments.push({ id: `po:${order.id}:${index}`, kind: "purchase_order", serviceId: part.serviceId, amount, dueDate });
    });
    if (counted <= 0.005) continue;
    openOrders.push({
      id: order.id,
      orderNumber: order.orderNumber,
      supplierName: order.supplierName || "Fornecedor não informado",
      issueDate: order.issueDate ?? null,
      dueDate,
      totalAmount: number(order.totalAmount),
      pendingAmount: counted,
      imported: Boolean(order.imported),
      matchedByPayables,
    });
  }

  openOrders.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || String(a.orderNumber).localeCompare(String(b.orderNumber)));
  return { commitments, openOrders, serviceIds: [...serviceIds] };
}
