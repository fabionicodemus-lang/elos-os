type ContractLink = { supplier_id: string | null };
type MeasurementLink = { contract_id: string };
type Title = { source_id: string | null; supplier_id: string | null; status: string };
type InvoiceLink = {
  status: string;
  contract_id: string | null;
  measurement_id: string | null;
  supplier_id: string | null;
};

// Os mapas contêm apenas documentos da empresa e obra selecionadas. Uma nota
// pode gerar várias parcelas. Cada uma consome somente o seu próprio rateio.
export function manualContractForTitle(
  title: Title,
  invoices: ReadonlyMap<string, InvoiceLink>,
  measurements: ReadonlyMap<string, MeasurementLink>,
  contracts: ReadonlyMap<string, ContractLink>,
): string | null {
  if (title.status !== "open" && title.status !== "paid") return null;
  const [source, id] = (title.source_id ?? "").split(":");
  if (source !== "manual_invoice" || !id) return null;
  const invoice = invoices.get(id);
  if (!invoice || invoice.status !== "approved") return null;
  const measurement = invoice.measurement_id ? measurements.get(invoice.measurement_id) : null;
  if (invoice.measurement_id && !measurement) return null;
  if (invoice.contract_id && measurement && invoice.contract_id !== measurement.contract_id) return null;
  const contractId = invoice.contract_id ?? measurement?.contract_id;
  if (!contractId) return null;
  const contract = contracts.get(contractId);
  if (!contract || !invoice.supplier_id || invoice.supplier_id !== contract.supplier_id ||
      title.supplier_id !== invoice.supplier_id) return null;
  return contractId;
}

// Uma medição e os títulos que a liquidam são evidências do mesmo compromisso.
// O saldo medido tem vencimento próprio. O restante segue o cronograma.
// Pagamentos além do medido consomem também o saldo contratual ainda não medido.
export function contractRemainder(
  contractValue: number, approvedGross: number, actual: number, open: number,
) {
  const value = Math.round(contractValue * 100);
  const measured = Math.max(0, Math.round(approvedGross * 100));
  const covered = Math.max(0, Math.round((actual + open) * 100));
  return {
    unbilled: Math.max(0, value - Math.max(measured, covered)) / 100,
    approvedResidual: Math.max(0, measured - covered) / 100,
  };
}
