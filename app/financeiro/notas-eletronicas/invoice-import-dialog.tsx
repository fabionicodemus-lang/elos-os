"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FinancialInstallmentEditor } from "@/components/financial-installment-editor";
import {
  buildFinancialInstallments,
  financialInstallmentSummary,
  normalizeFinancialInstallments,
  suggestedFirstDueDate,
  type FinancialInstallmentDraft,
} from "@/lib/financial-installments";
import { normalizeMatchText, normalizeTaxId, parseNfeXml, type ParsedNfe } from "@/lib/nfe-xml";
import { invoiceConversionValues, rememberedInvoiceConversion } from "@/lib/finance/invoice-unit-conversion.mjs";
import { findRememberedInvoiceProduct } from "@/lib/finance/invoice-product-memory.mjs";
import { importElectronicInvoice } from "./actions";

export type InvoiceSupplierOption = { id: string; legal_name: string; trade_name: string | null; tax_id: string | null };
export type InvoiceInputOption = { id: string; code: string; description: string; unit: string; category: string };
export type InvoiceOrderOption = { id: string; supplier_id: string; order_number: string; status: string; total_amount: number; issue_date: string | null; expected_delivery_date: string | null };
export type InvoiceOrderItemOption = { id: string; order_id: string; input_id: string; cost_center_service_id: string | null; input_code: string; input_name: string; unit_snapshot: string; ordered_quantity: number; unit_price: number; total_amount: number };
export type InvoiceReceiptOption = { id: string; order_id: string; supplier_id: string; receipt_number: string; status: string; receipt_date: string; invoice_number: string | null; invoice_access_key: string | null; invoice_amount: number | null };
export type InvoiceReceiptItemOption = { id: string; receipt_id: string; order_item_id: string; input_id: string; cost_center_service_id: string | null; input_code: string; input_name: string; unit_snapshot: string; accepted_quantity: number; unit_cost: number; accepted_amount: number };
export type InvoiceLegalEntityOption = { legal_name: string; trade_name: string | null; cnpj: string | null };

type MappingSource = "remembered" | "suggested" | "order" | "receipt" | "manual" | "";
type Mapping = {
  line_number: number;
  input_id: string;
  order_item_id: string;
  receipt_item_id: string;
  cost_center_service_id: string;
  notes: string;
  match_source: MappingSource;
  conversion_confirmed: boolean;
  input_conversion_factor: number;
};
type RememberedMapping = {
  source_unit_snapshot?: string | null;
  input_unit_snapshot?: string | null;
  input_conversion_factor?: number;
  supplier_id: string;
  product_key: string;
  supplier_product_code: string | null;
  ean: string | null;
  description_normalized: string;
  input_id: string;
};
type Installment = FinancialInstallmentDraft;

function money(value: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value || 0));
}
function dateBR(value?: string | null) {
  if (!value) return "—";
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}
function productKey(item: ParsedNfe["items"][number]) {
  const code = normalizeMatchText(item.supplierCode);
  if (code) return `code:${code}`;
  const ean = String(item.ean ?? "").replace(/\D/g, "");
  if (ean) return `ean:${ean}`;
  return `desc:${normalizeMatchText(item.description)}`;
}
function bestInput(item: ParsedNfe["items"][number], inputs: InvoiceInputOption[]) {
  const code = normalizeMatchText(item.supplierCode);
  const description = normalizeMatchText(item.description);
  return inputs.find((input) => code && normalizeMatchText(input.code) === code)
    ?? inputs.find((input) => normalizeMatchText(input.description) === description)
    ?? inputs.find((input) => {
      const inputText = normalizeMatchText(input.description);
      return description.length > 10 && (inputText.includes(description) || description.includes(inputText));
    })
    ?? null;
}
function blankMappings(parsed: ParsedNfe, inputs: InvoiceInputOption[], supplierId = "", remembered: RememberedMapping[] = []): Mapping[] {
  const activeInputIds = new Set(inputs.map((input) => input.id));
  const rememberedRows = remembered.filter((row) => row.supplier_id === supplierId && activeInputIds.has(row.input_id));
  return parsed.items.map((item) => {
    const rememberedRow = findRememberedInvoiceProduct(rememberedRows, productKey(item), normalizeMatchText(item.description), normalizeMatchText);
    const rememberedInputId = rememberedRow?.input_id ?? "";
    const targetUnit = inputs.find((input) => input.id === rememberedInputId)?.unit ?? "";
    const factor = rememberedInvoiceConversion(rememberedRow, item.unit, targetUnit);
    const suggested = rememberedInputId ? null : bestInput(item, inputs);
    return {
      conversion_confirmed: factor !== null,
      input_conversion_factor: factor ?? 1,
      line_number: item.lineNumber,
      input_id: rememberedInputId || suggested?.id || "",
      order_item_id: "",
      receipt_item_id: "",
      cost_center_service_id: "",
      notes: "",
      match_source: rememberedInputId ? "remembered" : suggested ? "suggested" : "",
    };
  });
}

function InvoiceInputPicker({ value, inputs, onChange }: { value: string; inputs: InvoiceInputOption[]; onChange: (inputId: string) => void }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState({ top: 0, left: 0, width: 420 });
  const selected = inputs.find((input) => input.id === value) ?? null;
  const normalizedQuery = normalizeMatchText(query);
  const filtered = useMemo(() => inputs.filter((input) => {
    if (!normalizedQuery) return true;
    return normalizeMatchText(`${input.code} ${input.description} ${input.unit} ${input.category}`).includes(normalizedQuery);
  }).slice(0, 150), [inputs, normalizedQuery]);

  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      const desiredWidth = Math.min(Math.max(rect.width, 430), window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - desiredWidth - 8));
      const popupHeight = 330;
      const below = window.innerHeight - rect.bottom;
      const top = below >= popupHeight || below >= rect.top ? rect.bottom + 4 : Math.max(8, rect.top - popupHeight - 4);
      setPosition({ top, left, width: desiredWidth });
    };
    const closeOutside = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (buttonRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".xml-input-picker-popover")) return;
      setOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    document.addEventListener("scroll", updatePosition, true);
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    const timer = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", updatePosition);
      document.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [open]);

  const popover = open && typeof document !== "undefined" ? createPortal(
    <div className="xml-input-picker-popover" style={position}>
      <div className="xml-input-picker-search"><span>⌕</span><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por código, descrição, unidade ou categoria" /></div>
      <div className="xml-input-picker-options">
        <button type="button" className={!value ? "selected" : ""} onClick={() => { onChange(""); setOpen(false); }}>Selecione o insumo</button>
        {filtered.map((input) => <button key={input.id} type="button" className={input.id === value ? "selected" : ""} onClick={() => { onChange(input.id); setOpen(false); setQuery(""); }}>
          <strong>{input.code}</strong><span>{input.description}</span><small>{input.unit} · {input.category}</small>
        </button>)}
        {!filtered.length ? <div className="xml-input-picker-empty">Nenhum insumo encontrado.</div> : null}
      </div>
      {filtered.length === 150 ? <small className="xml-input-picker-limit">Mostrando os primeiros 150 resultados. Digite mais detalhes para filtrar.</small> : null}
    </div>,
    document.body,
  ) : null;

  return <>
    <button ref={buttonRef} type="button" className={`xml-input-picker-button ${selected ? "selected" : ""}`} onClick={() => setOpen((current) => !current)} title={selected ? `${selected.code} · ${selected.description}` : "Selecionar insumo"}>
      {selected ? <><strong>{selected.code}</strong><span>{selected.description}</span><small>{selected.unit}</small></> : <span>Selecione o insumo</span>}
      <b>⌄</b>
    </button>
    {popover}
  </>;
}

async function loadRememberedMappings(supplierId: string): Promise<RememberedMapping[]> {
  if (!supplierId) return [];
  try {
    const response = await fetch(`/api/financeiro/notas-eletronicas/mapeamentos?supplier_id=${encodeURIComponent(supplierId)}`, { cache: "no-store" });
    if (!response.ok) return [];
    const payload = await response.json() as { mappings?: RememberedMapping[] };
    return Array.isArray(payload.mappings) ? payload.mappings : [];
  } catch {
    return [];
  }
}

export function InvoiceImportDialog({ suppliers, inputs, orders, orderItems, receipts, receiptItems, legalEntity, openOnLoad = false }: {
  suppliers: InvoiceSupplierOption[];
  inputs: InvoiceInputOption[];
  orders: InvoiceOrderOption[];
  orderItems: InvoiceOrderItemOption[];
  receipts: InvoiceReceiptOption[];
  receiptItems: InvoiceReceiptItemOption[];
  legalEntity: InvoiceLegalEntityOption | null;
  openOnLoad?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (openOnLoad && dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
  }, [openOnLoad]);
  const [parsed, setParsed] = useState<ParsedNfe | null>(null);
  const [fileName, setFileName] = useState("");
  const [parseError, setParseError] = useState("");
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [orderId, setOrderId] = useState("");
  const [receiptId, setReceiptId] = useState("");

  const issuerSupplier = useMemo(() => parsed ? suppliers.find((supplier) => normalizeTaxId(supplier.tax_id) === normalizeTaxId(parsed.issuer.taxId)) ?? null : null, [parsed, suppliers]);
  const candidateOrders = useMemo(() => issuerSupplier ? orders.filter((order) => order.supplier_id === issuerSupplier.id) : orders, [issuerSupplier, orders]);
  const candidateReceipts = useMemo(() => receipts.filter((receipt) => (!issuerSupplier || receipt.supplier_id === issuerSupplier.id) && (!orderId || receipt.order_id === orderId)), [receipts, issuerSupplier, orderId]);
  const selectedOrderItems = useMemo(() => orderItems.filter((item) => item.order_id === orderId), [orderItems, orderId]);
  const selectedReceiptItems = useMemo(() => receiptItems.filter((item) => item.receipt_id === receiptId), [receiptItems, receiptId]);
  const legalEntityMatches = parsed && legalEntity?.cnpj ? normalizeTaxId(parsed.recipient.taxId) === normalizeTaxId(legalEntity.cnpj) : false;
  const installmentSummary = financialInstallmentSummary(parsed?.totals.invoice ?? 0, installments);

  function reset() {
    setParsed(null); setFileName(""); setParseError(""); setMappings([]); setInstallments([]); setOrderId(""); setReceiptId("");
    if (fileRef.current) fileRef.current.value = "";
  }

  async function parseFile(file?: File) {
    if (!file) return;
    setParseError("");
    try {
      const result = parseNfeXml(await file.text());
      const supplier = suppliers.find((row) => normalizeTaxId(row.tax_id) === normalizeTaxId(result.issuer.taxId));
      const remembered = supplier ? await loadRememberedMappings(supplier.id) : [];
      const baseMappings = blankMappings(result, inputs, supplier?.id ?? "", remembered);
      const sourceInstallments = result.installments.map((installment) => ({
        number: installment.number,
        due_date: installment.dueDate,
        amount: installment.amount,
        payment_method: installment.paymentMethod,
      }));
      const paymentPlan = sourceInstallments.length
        ? normalizeFinancialInstallments(sourceInstallments, result.totals.invoice, suggestedFirstDueDate(), "Não informado")
        : buildFinancialInstallments({ total: result.totals.invoice, count: 1, firstDueDate: suggestedFirstDueDate(), paymentMethod: "Não informado" });
      setParsed(result); setFileName(file.name); setMappings(baseMappings); setInstallments(paymentPlan);
      const matchingOrders = supplier ? orders.filter((order) => order.supplier_id === supplier.id) : [];
      const likelyOrder = matchingOrders.find((order) => Math.abs(Number(order.total_amount) - result.totals.invoice) <= 0.05) ?? (matchingOrders.length === 1 ? matchingOrders[0] : null);
      if (likelyOrder) chooseOrder(likelyOrder.id, result, baseMappings);
    } catch (error) {
      reset();
      setParseError(error instanceof Error ? error.message : "Não foi possível interpretar o XML.");
    }
  }

  function updateMapping(index: number, patch: Partial<Mapping>) {
    setMappings((current) => current.map((mapping, mappingIndex) => mappingIndex === index ? { ...mapping, ...(patch.input_id !== undefined && patch.input_id !== mapping.input_id ? { conversion_confirmed: false, input_conversion_factor: 1 } : {}), ...patch } : mapping));
  }

  function chooseOrder(nextOrderId: string, sourceParsed = parsed, sourceMappings = mappings) {
    setOrderId(nextOrderId); setReceiptId("");
    if (!sourceParsed) return;
    const available = orderItems.filter((item) => item.order_id === nextOrderId);
    setMappings(sourceParsed.items.map((xmlItem, index) => {
      const current = sourceMappings[index] ?? blankMappings(sourceParsed, inputs)[index];
      const description = normalizeMatchText(xmlItem.description);
      const candidate = available.find((item) => current.input_id && item.input_id === current.input_id)
        ?? available.find((item) => normalizeMatchText(item.input_name) === description)
        ?? available.find((item) => { const itemText = normalizeMatchText(item.input_name); return description.length > 10 && (itemText.includes(description) || description.includes(itemText)); });
      return candidate ? { ...current, ...(candidate.input_id !== current.input_id ? { conversion_confirmed: false, input_conversion_factor: 1 } : {}), input_id: candidate.input_id, order_item_id: candidate.id, receipt_item_id: "", cost_center_service_id: candidate.cost_center_service_id ?? "", match_source: "order" } : { ...current, order_item_id: "", receipt_item_id: "" };
    }));
  }

  function chooseReceipt(nextReceiptId: string) {
    setReceiptId(nextReceiptId);
    const receipt = receipts.find((row) => row.id === nextReceiptId);
    if (receipt && receipt.order_id !== orderId) setOrderId(receipt.order_id);
    if (!parsed) return;
    const available = receiptItems.filter((item) => item.receipt_id === nextReceiptId);
    setMappings((current) => parsed.items.map((xmlItem, index) => {
      const mapping = current[index];
      const candidate = available.find((item) => mapping?.order_item_id && item.order_item_id === mapping.order_item_id)
        ?? available.find((item) => mapping?.input_id && item.input_id === mapping.input_id)
        ?? available.find((item) => normalizeMatchText(item.input_name) === normalizeMatchText(xmlItem.description));
      return candidate ? { ...mapping, ...(candidate.input_id !== mapping.input_id ? { conversion_confirmed: false, input_conversion_factor: 1 } : {}), input_id: candidate.input_id, order_item_id: candidate.order_item_id, receipt_item_id: candidate.id, cost_center_service_id: candidate.cost_center_service_id ?? "", match_source: "receipt" } : mapping;
    }));
  }

  return <>
    <button className="elos-button xml-import-main" type="button" onClick={() => dialogRef.current?.showModal()}>⇧ Enviar XML</button>
    <dialog ref={dialogRef} className="xml-import-dialog" onClose={reset}>
      <form action={importElectronicInvoice} encType="multipart/form-data">
        <input type="hidden" name="items_json" value={JSON.stringify(mappings)} />
        <div className="xml-dialog-head"><div><span>Financeiro · NF-e</span><h2>Importar nota eletrônica</h2><p>O XML será conferido com a SPE, fornecedor, pedido, recebimento e cadastro de insumos.</p></div><button type="button" onClick={() => dialogRef.current?.close()}>×</button></div>
        <div className="xml-dialog-body">
          <label className={`xml-dropzone ${parsed ? "loaded" : ""}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (fileRef.current && file) { const transfer = new DataTransfer(); transfer.items.add(file); fileRef.current.files = transfer.files; void parseFile(file); } }}>
            <input ref={fileRef} name="xml_file" type="file" accept=".xml,text/xml,application/xml" required onChange={(event) => void parseFile(event.target.files?.[0])} />
            <strong>{parsed ? `✓ ${fileName}` : "Arraste o XML da NF-e aqui"}</strong><span>{parsed ? "Arquivo interpretado. Revise os vínculos abaixo." : "ou clique para selecionar o arquivo"}</span><small>Limite de 5 MB · somente XML de NF-e/NFC-e</small>
          </label>
          {parseError ? <div className="auth-message error">{parseError}</div> : null}

          {parsed ? <>
            <section className="xml-summary-grid">
              <article><span>NF-e</span><strong>{parsed.number}/{parsed.series || "—"}</strong><small>modelo {parsed.model} · {dateBR(parsed.issueDate)}</small></article>
              <article><span>Emitente</span><strong>{parsed.issuer.tradeName || parsed.issuer.name}</strong><small>{parsed.issuer.taxId || "CNPJ não informado"}</small></article>
              <article className={legalEntityMatches ? "ok" : "danger"}><span>Destinatário</span><strong>{parsed.recipient.name || "Não informado"}</strong><small>{legalEntityMatches ? "CNPJ confere com a SPE" : `XML ${parsed.recipient.taxId || "sem CNPJ"} · SPE ${legalEntity?.cnpj || "sem CNPJ"}`}</small></article>
              <article><span>Valor total</span><strong>{money(parsed.totals.invoice)}</strong><small>{parsed.items.length} produto(s)</small></article>
            </section>

            <section className="xml-link-panel"><div className="xml-section-title"><div><span>Vínculos de origem</span><h3>Fornecedor, pedido e recebimento</h3></div></div><div className="xml-link-grid">
              <div className={`xml-match-card ${issuerSupplier ? "ok" : "warning"}`}><span>Fornecedor</span><strong>{issuerSupplier ? issuerSupplier.trade_name || issuerSupplier.legal_name : "Não cadastrado"}</strong><small>{issuerSupplier ? "Correspondência automática pelo CNPJ" : "Será necessário cadastrar o emitente"}</small>{!issuerSupplier ? <label className="xml-check"><input type="checkbox" name="create_supplier" value="1" defaultChecked /> Cadastrar fornecedor automaticamente</label> : null}</div>
              <label>Pedido de compra<select name="order_id" value={orderId} onChange={(event) => chooseOrder(event.target.value)}><option value="">Sem vínculo com pedido</option>{candidateOrders.map((order) => <option key={order.id} value={order.id}>{order.order_number} · {money(order.total_amount)} · {order.status}</option>)}</select></label>
              <label>Recebimento aprovado<select name="receipt_id" value={receiptId} onChange={(event) => chooseReceipt(event.target.value)}><option value="">Sem vínculo com recebimento</option>{candidateReceipts.map((receipt) => <option key={receipt.id} value={receipt.id}>{receipt.receipt_number} · {dateBR(receipt.receipt_date)}{receipt.invoice_number ? ` · NF ${receipt.invoice_number}` : ""}</option>)}</select></label>
            </div></section>

            <section className="xml-items-panel">
              <div className="xml-section-title"><div><span>Mapeamento</span><h3>Produtos do XML × Insumos do Elos OS</h3></div><strong>{mappings.filter((mapping) => mapping.input_id).length}/{parsed.items.length} vinculados</strong></div>
              <div className="xml-items-list">
                {parsed.items.map((item, index) => {
                  const mapping = mappings[index];
                  const input = inputs.find((row) => row.id === mapping?.input_id);
                  let converted: { quantity: number; unitPrice: number } | null = null;
                  if (mapping?.conversion_confirmed) {
                    try { converted = invoiceConversionValues(item.quantity, item.unitPrice, mapping.input_conversion_factor); } catch { /* Server validates before upload. */ }
                  }
                  return <article key={item.lineNumber} className={`xml-item-row ${mapping?.input_id ? "mapped" : "pending"}`}>
                    <div className="xml-item-product"><div><span>Item {item.lineNumber} · {item.supplierCode || "sem código"}</span>{mapping?.match_source === "remembered" ? <em>✓ associação lembrada</em> : mapping?.match_source === "suggested" ? <em className="suggested">sugestão automática</em> : null}</div><strong>{item.description}</strong><small>{item.quantity} {item.unit} × {money(item.unitPrice)} · NCM {item.ncm || "—"} · CFOP {item.cfop || "—"}</small></div>
                    <div className="xml-item-controls">
                      <div className="xml-input-field"><span>Insumo Elos</span><InvoiceInputPicker value={mapping?.input_id ?? ""} inputs={inputs} onChange={(inputId) => updateMapping(index, { input_id: inputId, match_source: inputId ? "manual" : "" })} /></div>
                      <label>Item do pedido<select value={mapping?.order_item_id ?? ""} disabled={!orderId} onChange={(event) => { const selected = selectedOrderItems.find((row) => row.id === event.target.value); updateMapping(index, { order_item_id: event.target.value, input_id: selected?.input_id ?? mapping?.input_id ?? "", cost_center_service_id: selected?.cost_center_service_id ?? "", match_source: selected ? "order" : mapping?.match_source ?? "" }); }}><option value="">Sem vínculo</option>{selectedOrderItems.map((orderItem) => <option key={orderItem.id} value={orderItem.id}>{orderItem.input_code} · {orderItem.input_name} · {orderItem.ordered_quantity} {orderItem.unit_snapshot}</option>)}</select></label>
                      <label>Item recebido<select value={mapping?.receipt_item_id ?? ""} disabled={!receiptId} onChange={(event) => { const selected = selectedReceiptItems.find((row) => row.id === event.target.value); updateMapping(index, { receipt_item_id: event.target.value, order_item_id: selected?.order_item_id ?? mapping?.order_item_id ?? "", input_id: selected?.input_id ?? mapping?.input_id ?? "", cost_center_service_id: selected?.cost_center_service_id ?? "", match_source: selected ? "receipt" : mapping?.match_source ?? "" }); }}><option value="">Sem vínculo</option>{selectedReceiptItems.map((receiptItem) => <option key={receiptItem.id} value={receiptItem.id}>{receiptItem.input_code} · {receiptItem.input_name} · {receiptItem.accepted_quantity} {receiptItem.unit_snapshot}</option>)}</select></label>
                    </div>
                    {input ? <div className="xml-conversion-controls">
                      <label className="xml-check"><input type="checkbox" checked={mapping?.conversion_confirmed ?? false} onChange={(event) => updateMapping(index, { conversion_confirmed: event.target.checked })} /> Informar conversão de {item.unit} para {input.unit}</label>
                      {mapping?.conversion_confirmed ? <label>Quantidade de {input.unit} em 1 {item.unit}<input type="number" min="0.0000000001" max="999999999" step="any" required value={Number.isFinite(mapping.input_conversion_factor) ? mapping.input_conversion_factor : ""} onChange={(event) => updateMapping(index, { input_conversion_factor: event.target.valueAsNumber })} />
                        <small>{converted ? `No insumo: ${converted.quantity.toLocaleString("pt-BR", { maximumFractionDigits: 6 })} ${input.unit} × ${money(converted.unitPrice)}. Quantidade e preço do XML preservados.` : "Informe um fator positivo e válido."}</small>
                      </label> : null}
                    </div> : null}
                  </article>;
                })}
              </div>
            </section>

            <FinancialInstallmentEditor
              total={parsed.totals.invoice}
              installments={installments}
              onChange={setInstallments}
              inputName="installments_json"
              eyebrow="Contas a pagar"
              title="Parcelas da NF-e"
              defaultPaymentMethod="Não informado"
            />
          </> : null}
        </div>
        <div className="xml-dialog-foot"><button type="button" onClick={() => dialogRef.current?.close()}>Cancelar</button><button className="primary" type="submit" disabled={!parsed || !installmentSummary.valid}>Importar e revisar NF-e</button></div>
      </form>
    </dialog>
  </>;
}
