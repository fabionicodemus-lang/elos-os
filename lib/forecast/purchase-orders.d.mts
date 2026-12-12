export type PurchaseOrderCommitment = { id: string; kind: "purchase_order"; serviceId: string | null; amount: number; dueDate: string };

export type OpenPurchaseOrderRow = {
  id: string;
  orderNumber: string;
  supplierName: string;
  issueDate: string | null;
  dueDate: string;
  totalAmount: number;
  pendingAmount: number;
  imported: boolean;
  matchedByPayables: number;
};

export function buildPurchaseOrderCommitments(input: {
  orders: Array<{ id: string; orderNumber: string; supplierId?: string | null; supplierName?: string | null; issueDate?: string | null; createdAt?: string | null; totalAmount: number; invoicedAmount?: number; imported?: boolean }>;
  items: Array<{ orderId: string; serviceId?: string | null; totalAmount: number; orderedQuantity?: number; cancelledQuantity?: number }>;
  linkedInvoices?: Array<{ orderId: string; amount: number }>;
  supplierPayables?: Array<{ supplierId: string; createdAt: string; amount: number }>;
  excludedServiceIds?: Set<string> | string[];
  asOfDate: string;
  paymentDays?: number;
}): { commitments: PurchaseOrderCommitment[]; openOrders: OpenPurchaseOrderRow[]; serviceIds: string[] };
