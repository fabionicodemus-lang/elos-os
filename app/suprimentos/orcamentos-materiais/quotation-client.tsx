"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { approveMaterialQuotation, saveMaterialQuotation, saveMaterialSupplierOffer, saveNativeSupplierOffer } from "./actions";


// Lista vazia estável: um "[]" no valor padrão das props cria uma lista nova a cada
// render, o que re-disparava efeitos e zerava o que o usuário digitava.
const EMPTY_LIST: never[] = [];
export type SupplierOption = { id: string; legal_name: string; trade_name: string | null; tax_id: string | null };
export type EligibleRequestItem = {
  id: string; request_id: string; request_number: string; input_code: string; input_name: string; unit_snapshot: string;
  category_snapshot: string; cost_center_code: string; cost_center_name: string; requested_quantity: number;
  ordered_quantity: number; stock_fulfilled_quantity?: number; needed_date: string; notes: string | null;
};
export type QuotationRecord = {
  is_historical?: boolean; original_date?: string | null; history_reason?: string | null;
  id: string; title: string; award_mode: string; response_deadline: string; desired_delivery_date: string | null;
  payment_terms: string | null; delivery_address: string | null; notes: string | null; status: string;
};
export type QuotationItemRecord = {
  id: string; request_item_id: string; request_number: string; input_code: string; input_name: string; unit_snapshot: string;
  cost_center_code: string; cost_center_name: string; requested_quantity: number; previously_ordered_quantity: number;
  quantity_to_quote: number; best_delivered_unit_cost: number | null; best_total_cost: number | null; notes: string | null;
};
export type QuotationSupplierRecord = {
  id: string; supplier_id: string; supplier_name: string; contact_name: string | null; contact_email: string | null;
  contact_phone: string | null; status: string; notes: string | null;
};
export type OfferRecord = {
  id: string; supplier_id: string; proposal_number: string | null; proposal_date: string | null; validity_date: string | null;
  payment_terms: string | null; delivery_days: number | null; freight_terms: string | null; warranty_terms: string | null;
  notes: string | null; total_delivered_cost: number;
};
export type OfferItemRecord = {
  id: string; offer_id: string; supplier_id: string; quotation_item_id: string; quantity_offered: number; unit_price: number;
  discount_percent: number; tax_percent: number; freight_amount: number; other_cost_amount: number; delivered_unit_cost: number;
  total_delivered_cost: number; brand: string | null; manufacturer: string | null; delivery_days: number | null;
  meets_specification: boolean; technical_notes: string | null; is_selected: boolean;
};

function isoDate(offset = 0) { const date = new Date(); date.setDate(date.getDate() + offset); return date.toISOString().slice(0, 10); }
function money(value: number) { return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value || 0)); }
function quantity(value: number, digits = 4) { return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: digits }).format(Number(value || 0)); }
function supplierName(supplier: SupplierOption) { return supplier.trade_name || supplier.legal_name; }

export function MaterialQuotationDialog({ eligibleItems, suppliers, quotation, quotationItems = EMPTY_LIST, invitedSuppliers = EMPTY_LIST, autoOpen = false, label, canHistorical = false }: {
  eligibleItems: EligibleRequestItem[]; suppliers: SupplierOption[]; quotation?: QuotationRecord | null;
  quotationItems?: QuotationItemRecord[]; invitedSuppliers?: QuotationSupplierRecord[]; autoOpen?: boolean; label?: string; canHistorical?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [historical,setHistorical] = useState(Boolean(quotation?.is_historical));
  const initialItems = new Map<string, number>(quotationItems.map((item) => [item.request_item_id, Number(item.quantity_to_quote)]));
  const initialSuppliers = new Set(invitedSuppliers.map((item) => item.supplier_id));
  const [selectedItems, setSelectedItems] = useState<Map<string, number>>(initialItems);
  const [selectedSuppliers, setSelectedSuppliers] = useState<Set<string>>(initialSuppliers);
  const [itemQuery, setItemQuery] = useState("");
  const [supplierQuery, setSupplierQuery] = useState("");
  useEffect(() => { if (autoOpen) ref.current?.showModal(); }, [autoOpen]);

  const allItems = useMemo(() => {
    const map = new Map(eligibleItems.map((item) => [item.id, item]));
    quotationItems.forEach((item) => {
      if (!map.has(item.request_item_id)) map.set(item.request_item_id, {
        id: item.request_item_id, request_id: "", request_number: item.request_number, input_code: item.input_code,
        input_name: item.input_name, unit_snapshot: item.unit_snapshot, category_snapshot: "material",
        cost_center_code: item.cost_center_code, cost_center_name: item.cost_center_name,
        requested_quantity: item.requested_quantity, ordered_quantity: item.previously_ordered_quantity,
        needed_date: quotation?.desired_delivery_date ?? quotation?.response_deadline ?? isoDate(7), notes: item.notes,
      });
    });
    return [...map.values()];
  }, [eligibleItems, quotationItems, quotation]);
  const visibleItems = allItems.filter((item) => !itemQuery || [item.request_number,item.input_code,item.input_name,item.cost_center_code,item.cost_center_name].join(" ").toLocaleLowerCase("pt-BR").includes(itemQuery.toLocaleLowerCase("pt-BR")));
  const visibleSuppliers = suppliers.filter((supplier) => !supplierQuery || [supplier.legal_name,supplier.trade_name ?? "",supplier.tax_id ?? ""].join(" ").toLocaleLowerCase("pt-BR").includes(supplierQuery.toLocaleLowerCase("pt-BR")));
  const itemPayload = [...selectedItems.entries()].map(([request_item_id, quantity_to_quote]) => ({ request_item_id, quantity_to_quote }));
  const supplierPayload = [...selectedSuppliers].map((supplier_id) => ({ supplier_id }));
  const selectedQuantity = itemPayload.reduce((sum, item) => sum + Number(item.quantity_to_quote || 0), 0);

  function toggleItem(item: EligibleRequestItem, checked: boolean) {
    setSelectedItems((current) => { const next = new Map(current); if (checked) next.set(item.id, Math.max(0, Number(item.requested_quantity) - Number(item.ordered_quantity) - Number(item.stock_fulfilled_quantity??0))); else next.delete(item.id); return next; });
  }
  function toggleSupplier(id: string, checked: boolean) {
    setSelectedSuppliers((current) => { const next = new Set(current); if (checked) next.add(id); else next.delete(id); return next; });
  }

  return <>
    <button className="elos-button quotation-main-button" type="button" onClick={() => ref.current?.showModal()}>{label ?? (quotation ? "Editar cotação" : "+ Nova cotação")}</button>
    <dialog ref={ref} className="quotation-dialog">
      <form action={saveMaterialQuotation}>
        <input type="hidden" name="quotation_id" value={quotation?.id ?? ""} />
        <input type="hidden" name="items_json" value={JSON.stringify(itemPayload)} />
        <input type="hidden" name="suppliers_json" value={JSON.stringify(supplierPayload)} />
        <div className="quotation-dialog-head"><div><span>Suprimentos · Orçamentos</span><h2>{quotation ? "Editar cotação em elaboração" : "Nova cotação de materiais"}</h2><p>Selecione necessidades aprovadas e os fornecedores que participarão do mapa comparativo.</p></div><button type="button" onClick={() => ref.current?.close()}>×</button></div>
        <div className="quotation-dialog-body">
          {canHistorical ? <section className="quotation-form-grid"><label className="span2"><input type="checkbox" name="is_historical" checked={historical} onChange={event=>setHistorical(event.target.checked)}/>Implantação histórica</label>{historical ? <><label>Data original da cotação<input name="original_date" type="date" max={isoDate()} defaultValue={quotation?.original_date ?? ""} required/></label><label className="span2">Justificativa da implantação<input name="history_reason" defaultValue={quotation?.history_reason ?? ""} required/></label><p>As datas originais serão preservadas. O registro e o responsável ficam auditados na data atual.</p></> : null}</section> : null}
          <section className="quotation-form-grid">
            <label className="span2">Título da cotação<input name="title" defaultValue={quotation?.title ?? ""} placeholder="Ex.: Porcelanatos e argamassas — pavimentos 5 ao 10" required /></label>
            <label>Forma de fechamento<select name="award_mode" defaultValue={quotation?.award_mode ?? "item"}><option value="item">Melhor fornecedor por item</option><option value="lot">Fornecedor único por lote</option></select></label>
            <label>Prazo para resposta<input name="response_deadline" type="date" min={historical ? undefined : isoDate()} defaultValue={quotation?.response_deadline ?? isoDate(5)} required /></label>
            <label>Entrega desejada<input name="desired_delivery_date" type="date" defaultValue={quotation?.desired_delivery_date ?? isoDate(15)} /></label>
            <label>Condição desejada<input name="payment_terms" defaultValue={quotation?.payment_terms ?? ""} placeholder="Ex.: 28/35/42 dias" /></label>
            <label className="span2">Endereço / instrução de entrega<input name="delivery_address" defaultValue={quotation?.delivery_address ?? ""} placeholder="Obra, almoxarifado, horário e contato de recebimento" /></label>
            <label className="span2">Observações<textarea name="notes" rows={2} defaultValue={quotation?.notes ?? ""} placeholder="Marcas homologadas, equivalências, lotes mínimos e condições técnicas." /></label>
          </section>

          <section className="quotation-selection-section">
            <div className="quotation-section-title"><div><span>Origem da demanda</span><h3>Itens das solicitações aprovadas</h3></div><strong>{selectedItems.size} item(ns) · {quantity(selectedQuantity)} un.</strong></div>
            <input className="quotation-search" value={itemQuery} onChange={(event) => setItemQuery(event.target.value)} placeholder="Buscar solicitação, material ou serviço" />
            <div className="quotation-request-items">{visibleItems.map((item) => {
              const remaining = Math.max(0, Number(item.requested_quantity) - Number(item.ordered_quantity) - Number(item.stock_fulfilled_quantity??0));
              const selected = selectedItems.has(item.id);
              return <article key={item.id} className={selected ? "selected" : ""}><label className="quotation-check"><input id={`quote-item-${item.id}`} aria-label={`Selecionar ${item.input_code} · ${item.input_name} · ${item.request_number}`} type="checkbox" checked={selected} onChange={(event) => toggleItem(item,event.target.checked)} /><span /></label><label htmlFor={`quote-item-${item.id}`} className="quotation-item-label"><strong>{item.input_code} · {item.input_name}</strong><span>{item.request_number} · {item.cost_center_code} · {item.cost_center_name}</span><small>Necessidade: {item.needed_date.split("-").reverse().join("/")} · saldo {quantity(remaining)} {item.unit_snapshot}</small></label><label className="quotation-qty">Qtd. a cotar<input type="number" min="0.000001" max={remaining} step="0.000001" disabled={!selected} value={selectedItems.get(item.id) ?? remaining} onChange={(event) => setSelectedItems((current) => { const next=new Map(current); next.set(item.id,Number(event.target.value)); return next; })} /></label></article>;
            })}{!visibleItems.length ? <p className="quotation-muted">Nenhum item pendente encontrado.</p> : null}</div>
          </section>

          <section className="quotation-selection-section">
            <div className="quotation-section-title"><div><span>Concorrência</span><h3>Fornecedores convidados</h3></div><strong>{selectedSuppliers.size} selecionado(s)</strong></div>
            <input className="quotation-search" value={supplierQuery} onChange={(event) => setSupplierQuery(event.target.value)} placeholder="Buscar fornecedor ou CPF/CNPJ" />
            <div className="quotation-supplier-grid">{visibleSuppliers.map((supplier) => { const selected=selectedSuppliers.has(supplier.id); return <label key={supplier.id} className={selected ? "selected" : ""}><input type="checkbox" checked={selected} onChange={(event) => toggleSupplier(supplier.id,event.target.checked)} /><div><strong>{supplierName(supplier)}</strong><span>{supplier.tax_id || "CPF/CNPJ não informado"}</span></div></label>; })}</div>
            <p className="quotation-hint">O sistema permite um fornecedor, mas sinaliza a qualidade da concorrência. Para compras relevantes, convide três ou mais.</p>
          </section>
        </div>
        <div className="quotation-dialog-foot"><div><small>Resumo da cotação</small><strong>{selectedItems.size} itens · {selectedSuppliers.size} fornecedores</strong></div><div><button type="button" onClick={() => ref.current?.close()}>Cancelar</button><button className="primary" type="submit" disabled={!selectedItems.size || !selectedSuppliers.size}>{quotation ? "Salvar alterações" : "Criar cotação"}</button></div></div>
      </form>
    </dialog>
  </>;
}

type OfferRow = { quotation_item_id: string; item_name?:string; quantity_offered: number|null; unit_price: number|null; discount_percent: number|null; tax_percent: number|null; freight_amount: number|null; other_cost_amount: number|null; brand: string; manufacturer: string; delivery_days: number | null; meets_specification: boolean; technical_notes: string };
export type NativeOffer = {id:string;payload:Record<string,unknown>;
  quotations:{id:string;title:string;quotation_number:string}[];
  invites:(QuotationSupplierRecord&{quotation_id:string})[];
  quotationItems:(QuotationItemRecord&{quotation_id:string})[];
  offers:(OfferRecord&{quotation_id:string;updated_at:string})[];
};
const str=(v:unknown)=>typeof v==='string'?v:'';
const numeric=(v:unknown)=>v==null||v===''?null:Number(v);
export function SupplierOfferForm({ quotationId, supplier, items, offer, offerItems = EMPTY_LIST, native }: {
  quotationId: string; supplier: QuotationSupplierRecord; items: QuotationItemRecord[]; offer?: OfferRecord | null; offerItems?: OfferItemRecord[]; native?:NativeOffer;
}) {
  const [state,save,pending]=useActionState(saveNativeSupplierOffer,{error:null as string|null});
  const payload=native?.payload;
  const [selectedQuotation,setQuotation]=useState(quotationId);
  const [selectedSupplier,setSupplier]=useState(supplier.supplier_id);
  const availableItems=native?native.quotationItems.filter(i=>i.quotation_id===selectedQuotation):items;
  const availableSuppliers=native?native.invites.filter(i=>i.quotation_id===selectedQuotation):[supplier];
  const existingOffer=native?.offers.find(o=>o.quotation_id===selectedQuotation&&o.supplier_id===selectedSupplier);
  const [replaceExisting,setReplaceExisting]=useState(false);
  const [rows,setRows]=useState<OfferRow[]>(()=>native?(Array.isArray(payload?.items)?payload.items:[]).map((value:Record<string,unknown>)=>({
    quotation_item_id:str(value.quotation_item_id),item_name:str(value.item_name),quantity_offered:numeric(value.quantity_offered),unit_price:numeric(value.unit_price),discount_percent:numeric(value.discount_percent),tax_percent:numeric(value.tax_percent),freight_amount:numeric(value.freight_amount),other_cost_amount:numeric(value.other_cost_amount),brand:str(value.brand),manufacturer:str(value.manufacturer),delivery_days:numeric(value.delivery_days),meets_specification:value.meets_specification===true,technical_notes:str(value.technical_notes),
  })):items.map(item=>{const current=offerItems.find(r=>r.quotation_item_id===item.id);return {quotation_item_id:item.id,quantity_offered:Number(current?.quantity_offered??item.quantity_to_quote),unit_price:Number(current?.unit_price??0),discount_percent:Number(current?.discount_percent??0),tax_percent:Number(current?.tax_percent??0),freight_amount:Number(current?.freight_amount??0),other_cost_amount:Number(current?.other_cost_amount??0),brand:current?.brand??'',manufacturer:current?.manufacturer??'',delivery_days:current?.delivery_days??null,meets_specification:current?.meets_specification??true,technical_notes:current?.technical_notes??''};}));
  function update(index:number,patch:Partial<OfferRow>){setRows(current=>current.map((r,i)=>i===index?{...r,...patch}:r));}
  function changeQuotation(value:string){setQuotation(value);setSupplier('');setReplaceExisting(false);setRows(current=>current.map(r=>({...r,quotation_item_id:''})));}
  function total(row:OfferRow){if(row.quantity_offered==null||row.unit_price==null)return null;return row.quantity_offered*row.unit_price*(1-Number(row.discount_percent)/100)*(1+Number(row.tax_percent)/100)+Number(row.freight_amount)+Number(row.other_cost_amount);}
  const grandTotal=rows.reduce((sum,row)=>sum+(total(row)??0),0);
  const missing=Boolean(native)&&(!rows.length||!selectedQuotation||!selectedSupplier||!availableSuppliers.some(s=>s.supplier_id===selectedSupplier)||rows.some(r=>!availableItems.some(i=>i.id===r.quotation_item_id)||r.quantity_offered==null||r.quantity_offered<=0||r.unit_price==null)||new Set(rows.map(r=>r.quotation_item_id)).size!==rows.length);
  const value=(key:string,fallback:unknown)=>native?str(payload?.[key]):str(fallback);
  return <details className="quotation-offer-card" open={Boolean(native)||!offer}>
    <summary><div><span>{native?'Conferir documento recebido':supplier.status==='responded'?'Proposta recebida':'Aguardando proposta'}</span><strong>{native?str(payload?.supplierName)||supplier.supplier_name:supplier.supplier_name}</strong></div><b>{offer?money(offer.total_delivered_cost):'Registrar preços'}</b></summary>
    <form action={native?save:saveMaterialSupplierOffer}>
      <input type="hidden" name="proposal_id" value={native?.id??''}/><input type="hidden" name="quotation_id" value={selectedQuotation}/><input type="hidden" name="supplier_id" value={selectedSupplier}/><input type="hidden" name="items_json" value={JSON.stringify(rows)}/><input type="hidden" name="expected_offer_updated_at" value={existingOffer?.updated_at??''}/>
      {native?<section className="quotation-offer-terms">
        <p className="wide">Confira os campos extraídos antes de salvar. Campos vazios não constam no documento. Cada linha precisa corresponder a um item da cotação.</p>
        <label>Cotação<select value={selectedQuotation} onChange={e=>changeQuotation(e.target.value)} required><option value="">Selecione a cotação</option>{native.quotations.map(q=><option key={q.id} value={q.id}>{q.quotation_number} · {q.title}</option>)}</select></label>
        <label>Fornecedor<select value={selectedSupplier} onChange={e=>{setSupplier(e.target.value);setReplaceExisting(false);}} required><option value="">Selecione o fornecedor</option>{availableSuppliers.map(s=><option key={s.supplier_id} value={s.supplier_id}>{s.supplier_name}</option>)}</select></label>
        {!native.quotations.length?<p className="wide">Não há cotação recebendo propostas nesta obra. Os valores extraídos estão preservados abaixo. Crie a cotação e convide o fornecedor em Orçamentos de Materiais; depois reabra este documento pela conversa da IA.</p>:null}
        {selectedQuotation&&!availableSuppliers.length?<p className="wide">Convide o fornecedor nesta cotação para registrar a proposta.</p>:null}
        {existingOffer?<label className="wide"><input type="checkbox" name="replace_existing" checked={replaceExisting} onChange={e=>setReplaceExisting(e.target.checked)}/>Substituir a proposta já registrada deste fornecedor ({money(existingOffer.total_delivered_cost)}) pelos valores conferidos abaixo.</label>:null}
      </section>:null}
      <div className="quotation-offer-terms">
        <label>Proposta nº<input name="proposal_number" defaultValue={value('proposalNumber',offer?.proposal_number)}/></label>
        <label>Data da proposta<input name="proposal_date" type="date" defaultValue={native?value('proposalDate',''):offer?.proposal_date??isoDate()}/></label>
        <label>Validade<input name="validity_date" type="date" defaultValue={native?value('validityDate',''):offer?.validity_date??isoDate(15)}/></label>
        <label>Prazo geral (dias)<input name="delivery_days" type="number" min="0" defaultValue={native?numeric(payload?.deliveryDays)??'':offer?.delivery_days??''}/></label>
        <label className="wide">Condição de pagamento<input name="payment_terms" defaultValue={value('paymentTerms',offer?.payment_terms)}/></label>
        <label>Frete / entrega<input name="freight_terms" defaultValue={value('freightTerms',offer?.freight_terms)}/></label>
        <label>Garantia<input name="warranty_terms" defaultValue={value('warrantyTerms',offer?.warranty_terms)}/></label>
      </div>
      <div className="quotation-offer-items">{rows.map((row,index)=>{const item=availableItems.find(i=>i.id===row.quotation_item_id);return <article key={index}>
        <div className="quotation-offer-item-head"><div><strong>{row.item_name||[item?.input_code,item?.input_name].filter(Boolean).join(' · ')||`Item ${index+1}`}</strong>{item?<span>{item.request_number} · {item.cost_center_name} · solicitado {quantity(item.quantity_to_quote)} {item.unit_snapshot}</span>:<span>Selecione o item correspondente</span>}</div><b>{total(row)==null?'Pendente':money(total(row)!)}</b></div>
        <div className="quotation-offer-item-grid">
          {native?<label className="wide">Item da cotação<select required value={row.quotation_item_id} onChange={e=>update(index,{quotation_item_id:e.target.value})}><option value="">Selecione</option>{availableItems.map(i=><option key={i.id} value={i.id}>{i.input_code} · {i.input_name} ({i.unit_snapshot})</option>)}</select></label>:null}
          <label>Qtd. ofertada<input type="number" required={Boolean(native)} min={native?'0.000001':'0'} max={item?.quantity_to_quote} step="0.000001" value={row.quantity_offered??''} onChange={e=>update(index,{quantity_offered:numeric(e.target.value)})}/></label>
          <label>Preço unitário<input type="number" required={Boolean(native)} min="0" step="0.000001" value={row.unit_price??''} onChange={e=>update(index,{unit_price:numeric(e.target.value)})}/></label>
          {([['discount_percent','Desconto %'],['tax_percent','Impostos %'],['freight_amount','Frete alocado'],['other_cost_amount','Outros custos']] as const).map(([key,label])=><label key={key}>{label}<input type="number" min="0" max={key.endsWith('percent')?100:undefined} step="0.01" value={row[key]??''} onChange={e=>update(index,{[key]:numeric(e.target.value)})}/></label>)}
          <label>Marca<input value={row.brand} onChange={e=>update(index,{brand:e.target.value})}/></label><label>Fabricante<input value={row.manufacturer} onChange={e=>update(index,{manufacturer:e.target.value})}/></label>
          <label>Entrega (dias)<input type="number" min="0" value={row.delivery_days??''} onChange={e=>update(index,{delivery_days:numeric(e.target.value)})}/></label>
          <label className="quotation-spec"><input type="checkbox" checked={row.meets_specification} onChange={e=>update(index,{meets_specification:e.target.checked})}/>Atende à especificação</label>
          <label className="wide">Observação técnica<input value={row.technical_notes} onChange={e=>update(index,{technical_notes:e.target.value})}/></label>
        </div>
        {native?<button className="elos-button" type="button" onClick={()=>setRows(current=>current.filter((_,i)=>i!==index))}>Remover linha</button>:null}
      </article>})}</div>
      <label className="quotation-offer-notes">Observações gerais<textarea name="notes" rows={2} defaultValue={value('notes',offer?.notes)}/></label>
      {state.error?<p className="auth-message error" role="alert">{state.error}</p>:null}
      {missing?<p className="auth-message">Complete os campos pendentes e selecione um item diferente para cada linha.</p>:null}
      <div className="quotation-offer-foot"><div><span>{rows.some(r=>total(r)==null)?'Subtotal preenchido':'Total posto na obra'}</span><strong>{money(grandTotal)}</strong></div><button type="submit" disabled={pending||missing||Boolean(existingOffer&&!replaceExisting)}>{pending?'Salvando…':native?'Conferido · salvar proposta':'Salvar proposta'}</button></div>
    </form>
  </details>;
}

export function QuotationAwardForm({ quotationId, awardMode, items, offerItems, supplierNames }: {
  quotationId:string; awardMode:string; items:QuotationItemRecord[]; offerItems:OfferItemRecord[]; supplierNames:Record<string,string>;
}) {
  const validByItem=useMemo(()=>{const map=new Map<string,OfferItemRecord[]>(); offerItems.filter((item)=>item.meets_specification&&item.quantity_offered>0).forEach((item)=>map.set(item.quotation_item_id,[...(map.get(item.quotation_item_id)??[]),item])); map.forEach((values)=>values.sort((a,b)=>a.delivered_unit_cost-b.delivered_unit_cost)); return map;},[offerItems]);
  const [selection,setSelection]=useState<Record<string,string>>(()=>Object.fromEntries(items.map((item)=>[item.id,(validByItem.get(item.id)??[])[0]?.id??""])));
  const [justifications,setJustifications]=useState<Record<string,string>>({});
  const awards=items.map((item)=>({quotation_item_id:item.id,offer_item_id:selection[item.id]??"",justification:justifications[item.id]??""}));
  const selectedRows=awards.map((award)=>offerItems.find((item)=>item.id===award.offer_item_id)).filter(Boolean) as OfferItemRecord[];
  const total=items.reduce((sum,item,index)=>sum+(selectedRows[index]?Number(item.quantity_to_quote)*Number(selectedRows[index].delivered_unit_cost):0),0);
  return <form action={approveMaterialQuotation} className="quotation-award-form"><input type="hidden" name="quotation_id" value={quotationId}/><input type="hidden" name="awards_json" value={JSON.stringify(awards)}/><div className="quotation-award-alert"><strong>{awardMode==="lot"?"Fechamento por lote":"Fechamento por item"}</strong><span>{awardMode==="lot"?"Todos os itens devem usar o mesmo fornecedor.":"Cada item pode ter um fornecedor vencedor diferente."}</span></div>{items.map((item)=>{const options=validByItem.get(item.id)??[]; const selected=options.find((option)=>option.id===selection[item.id]); const best=options[0]; return <article key={item.id}><div><strong>{item.input_code} · {item.input_name}</strong><span>{quantity(item.quantity_to_quote)} {item.unit_snapshot} · {item.cost_center_name}</span></div><label>Fornecedor vencedor<select value={selection[item.id]??""} onChange={(e)=>setSelection((current)=>({...current,[item.id]:e.target.value}))} required><option value="">Selecione</option>{options.map((option)=><option key={option.id} value={option.id}>{supplierNames[option.supplier_id]??"Fornecedor"} · {money(option.delivered_unit_cost)}/{item.unit_snapshot} · total {money(option.delivered_unit_cost*item.quantity_to_quote)}</option>)}</select></label><label>Justificativa<input value={justifications[item.id]??""} onChange={(e)=>setJustifications((current)=>({...current,[item.id]:e.target.value}))} placeholder={selected&&best&&selected.id!==best.id?"Obrigatória quando não for o menor custo":"Critério técnico, prazo ou negociação"}/></label><div className="quotation-award-cost"><span>Selecionado</span><strong>{selected?money(selected.delivered_unit_cost*item.quantity_to_quote):"—"}</strong>{best&&selected&&selected.id!==best.id?<small>Menor opção: {money(best.delivered_unit_cost*item.quantity_to_quote)}</small>:null}</div></article>})}<label className="quotation-approval-notes">Observações da aprovação<textarea name="approval_notes" rows={2} placeholder="Condições negociadas, divisão por fornecedor e orientações para o pedido."/></label><div className="quotation-award-foot"><div><span>Total aprovado</span><strong>{money(total)}</strong></div><button type="submit" disabled={awards.some((award)=>!award.offer_item_id)}>Aprovar vencedores</button></div></form>;
}
