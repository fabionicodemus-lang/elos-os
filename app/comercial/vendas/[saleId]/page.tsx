import { randomUUID } from "node:crypto";
import { titleFinancialValues } from "@/lib/finance/title-balances.mjs";
import { buildSaleReport } from "@/lib/finance/sale-report.mjs";
import { loadReceivableCorrectionLabels, receivableCorrectionLabel } from "@/lib/finance/correction-labels.mjs";
import { loadCompleteFinanceRows } from "@/lib/finance/payment-history";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { ReportBranding } from "@/components/report-branding";
import { requireCompanyPermission } from "@/lib/workspace";
import { ContractAdjustmentForm } from "@/components/contract-adjustment-form";
import { EobraSaleDetails } from "@/components/eobra-sale-details";
import type { ContractAdjustment, AdjustmentCalculation } from "@/lib/contract-adjustments/types";
import { updateSale } from "../actions";
import { SalePrintButton } from "./print-button";
import { SalePrintDocument } from "./sale-print-document";
import { buildSalePrintPlan } from "@/lib/finance/sale-print-plan.mjs";
import { logoDataUrl } from "@/lib/branding/logo.mjs";
import {
  cancelReceivable,
  createReceivableSeries,
  markReceivablePaid,
} from "@/app/comercial/planos-de-pagamento/actions";

type Client = {
  id: string;
  name: string;
  tax_id: string | null;
  status?: string;
};

type Unit = {
  id: string;
  code: string;
  floor: number | null;
  type: string | null;
  status: string;
};

type SaleUnit = {
  id: string;
  unit_id: string;
  is_primary: boolean;
  allocated_amount: number | null;
  status: "active" | "inactive";
  units: Unit | Unit[] | null;
};

type CorrectionIndex = {
  id: string;
  code: string;
  name: string;
  value_type: "index_number" | "percentage";
  unit_label: string;
};

type Sale = {
  id: string;
  project_id: string;
  client_id: string;
  unit_id: string;
  number: string;
  source_code: string | null;
  source_system: string | null;
  contract_number: string | null;
  sale_date: string;
  total_amount: number;
  commission_pct: number;
  commission_amount: number;
  broker_name: string | null;
  status: "active" | "cancelled";
  payment_plan_available: boolean;
  correction_start_month: number;
  adjustment_policy_id: string | null;
  notes: string | null;
  clients: Client | Client[] | null;
  units: Unit | Unit[] | null;
  projects:
    | { id: string; name: string; code: string | null }
    | { id: string; name: string; code: string | null }[]
    | null;
};

type Receivable = {
  id: string;
  source_system: string | null;
  category: string;
  description: string;
  sequence_number: number;
  sequence_total: number;
  due_date: string;
  amount: number;
  adjusted_amount: number;
  correction_amount: number;
  adjustment_index: string | null;
  correction_base_month: string | null;
  correction_base_value: number | null;
  correction_reference_month: string | null;
  correction_reference_value: number | null;
  correction_locked: boolean;
  adjustment_policy_id: string | null;
  adjustment_calculation: AdjustmentCalculation | null;
  interest_rate_monthly: number | null;
  status: "open" | "paid" | "cancelled";
  paid_at: string | null;
  paid_amount: number | null;
  paid_account_name: string | null;
};

type Summary = {
  base_amount: number;
  updated_amount: number;
  correction_amount: number;
  total_count: number;
  open_count: number;
  paid_count: number;
  partial_count?: number;
  overdue_count: number;
  open_amount: number;
  paid_amount: number;
};

const categoryLabels: Record<string, string> = {
  entry: "Entrada",
  monthly: "Mensal",
  reinforcement: "Reforço",
  keys: "Chaves",
  post_keys: "Pós-chaves",
  other: "Outra",
};

function relatedOne<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? value[0] ?? null : value;
}

function money(value: number | null | undefined) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(Number(value ?? 0));
}

function decimal(value: number | null | undefined, maximumFractionDigits = 4) {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits }).format(Number(value));
}

function inputMoney(value: number | null | undefined) {
  return Number(value ?? 0).toFixed(2).replace(".", ",");
}

function dateBR(value: string | null) {
  if (!value) return "—";
  const [year, month, day] = value.slice(0,10).split("-");
  return `${day}/${month}/${year}`;
}

function monthBR(value: string | null) {
  if (!value) return "";
  const [year, month] = value.split("-");
  return `${month}/${year}`;
}

export default async function SaleDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ saleId: string }>;
  searchParams: Promise<{ error?: string; success?: string; modo?: string; origem?: string }>;
}) {
  const { saleId } = await params;
  const messages = await searchParams;
  const { supabase, company, companyId, roleKey, projectId } = await requireCompanyPermission("sales.view");
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone:"America/Sao_Paulo", year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date());
  const requestedEdit = messages.modo === "editar";

  const saleResult = await supabase
    .from("sales")
    .select(
      "id, project_id, client_id, unit_id, number, source_code, source_system, contract_number, sale_date, total_amount, commission_pct, commission_amount, broker_name, status, payment_plan_available, correction_start_month, adjustment_policy_id, notes, clients(id, name, tax_id), units(id, code, floor, type, status), projects(id, name, code)",
    )
    .eq("id", saleId)
    .eq("company_id", companyId)
    .maybeSingle();

  if (!saleResult.data) notFound();
  const sale = saleResult.data as unknown as Sale;
  const privileged = roleKey === "owner" || roleKey === "admin";
  const [salesManageResult,receivablesManageResult,receivablesViewResult] = await Promise.all([
    supabase.rpc("has_company_permission", {target_company_id:companyId,target_permission:"sales.manage"}),
    supabase.rpc("has_company_permission", {target_company_id:companyId,target_permission:"receivables.manage"}),
    supabase.rpc("has_company_permission", {target_company_id:companyId,target_permission:"receivables.view"}),
  ]);
  const canEditSale = privileged || salesManageResult.data === true;
  const canManagePlan = privileged || receivablesManageResult.data === true;
  const canViewPlan = canManagePlan || receivablesViewResult.data === true;
  const editing = requestedEdit && (canEditSale || canManagePlan) && projectId === sale.project_id;

  const [
    clientsResult,
    unitsResult,
    receivablesResult,
    summaryResult,
    correctionIndicesResult,
    paymentAccountsResult,
    saleUnitsResult,
  ] = await Promise.all([
    editing && canEditSale ? supabase
      .from("clients")
      .select("id, name, tax_id, status")
      .eq("company_id", companyId)
      .order("name")
      .limit(1200) : Promise.resolve({data:[],error:null}),
    editing && canEditSale ? supabase
      .from("units")
      .select("id, code, floor, type, status")
      .eq("company_id", companyId)
      .eq("project_id", sale.project_id)
      .neq("status", "inactive")
      .order("code") : Promise.resolve({data:[],error:null}),
    canViewPlan ? loadCompleteFinanceRows(supabase
      .from("receivables")
      .select(
        "id, source_system, category, description, sequence_number, sequence_total, due_date, amount, adjusted_amount, correction_amount, adjustment_index, correction_base_month, correction_base_value, correction_reference_month, correction_reference_value, correction_locked, adjustment_policy_id, adjustment_calculation, interest_rate_monthly, status, paid_at, paid_amount, paid_account_name",
      )
      .eq("company_id", companyId)
      .eq("project_id", sale.project_id)
      .eq("sale_id", saleId)
      .order("due_date", { ascending: true })
      .order("id")) : Promise.resolve({data:[],error:null}),
    canViewPlan && editing ? supabase.rpc("receivables_summary", {
      p_company_id: companyId,
      p_project_id: sale.project_id,
      p_sale_id: saleId,
    }) : Promise.resolve({data:null,error:null}),
    supabase
      .from("correction_indices")
      .select("id, code, name, value_type, unit_label")
      .eq("company_id", companyId)
      .eq("status", "active")
      .order("code"),
    editing && canManagePlan ? supabase.from("finance_bank_accounts").select("id,label").eq("company_id",companyId).eq("status","active").order("label").limit(500) : Promise.resolve({data:[],error:null}),
    supabase.from("commercial_sale_units")
      .select("id,unit_id,is_primary,allocated_amount,status,units(id,code,floor,type,status)")
      .eq("company_id", companyId).eq("project_id", sale.project_id).eq("sale_id", saleId)
      .order("is_primary", { ascending: false }).order("id"),
  ]);

  const [policyResult, policyHistoryResult] = await Promise.all([
    sale.adjustment_policy_id ? supabase.from("contract_adjustment_versions").select("*").eq("company_id", companyId).eq("sale_id", saleId).eq("id", sale.adjustment_policy_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    supabase.from("contract_adjustment_versions").select("id,mode,reason,created_at").eq("company_id", companyId).eq("sale_id", saleId).order("created_at", { ascending: false }).limit(12),
  ]);
  const contractPolicy = policyResult.data as ContractAdjustment | null;
  const client = relatedOne(sale.clients);
  const unit = relatedOne(sale.units);
  const project = relatedOne(sale.projects);
  const clients = (clientsResult.data ?? []) as Client[];
  const units = (unitsResult.data ?? []) as Unit[];
  const receivables = (receivablesResult.data ?? []) as Receivable[];
  const correctionLabels = await loadReceivableCorrectionLabels({
    supabase, companyId, projectId: sale.project_id,
    titleIds: receivables.filter(row => row.source_system === "eobra_snapshot" && !row.adjustment_index?.trim()).map(row => row.id),
  });
  const correctionIndices = (correctionIndicesResult.data ?? []) as CorrectionIndex[];
  const paymentAccounts = (paymentAccountsResult.data ?? []) as Array<{ id: string; label: string }>;
  const saleUnits = (saleUnitsResult.data ?? []) as unknown as SaleUnit[];
  const importedPolicy = sale.source_system === "eobra_snapshot";
  const defaultCorrectionIndexId = "";
  const summary = (summaryResult.data ?? {
    base_amount: 0,
    updated_amount: 0,
    correction_amount: 0,
    total_count: 0,
    open_count: 0,
    paid_count: 0,
    overdue_count: 0,
    open_amount: 0,
    paid_amount: 0,
  }) as Summary;
  const returnPath = `/comercial/vendas/${saleId}`;
  const fromReceivables = messages.origem === "receber";
  const reportHref = `${returnPath}${fromReceivables ? "?origem=receber" : ""}`;
  const backHref = fromReceivables ? "/financeiro/contas-a-receber" : "/comercial/vendas";
  const backLabel = fromReceivables ? "Voltar a Contas a Receber" : "Voltar às vendas";
  const editHref = `${returnPath}?modo=editar${fromReceivables?"&origem=receber":""}`;
  const editWorkspaceHref = `/api/workspace/select?${new URLSearchParams({company_id:companyId,project_id:sale.project_id,return_to:editHref}).toString()}`;

  if (!editing) {
    const report = canViewPlan ? buildSaleReport(receivables,today) : null;
    const totals = report?.total;
    const planDifference = totals ? Math.round((Number(sale.total_amount)-totals.base)*100)/100 : 0;
    const correctionRule = contractPolicy?.mode === "none" ? "Sem reajuste" : contractPolicy?.mode === "phased" ? "Até / após as chaves" : contractPolicy?.mode === "pending" ? "Definição pendente" : importedPolicy ? "Condições históricas por parcela (eObra)" : "Condições registradas nas parcelas";
    const indexName = (id:string|null) => correctionIndices.find(index=>index.id===id)?.code || (id ? "Índice cadastrado" : "Sem índice");
    const printCorrectionRule = policyResult.error ? "conforme contrato" : contractPolicy?.mode === "none" ? "sem reajuste" : contractPolicy?.mode === "phased" ? `${indexName(contractPolicy.pre_index_id)} até as chaves e ${indexName(contractPolicy.post_index_id)} após as chaves` : contractPolicy?.mode === "pending" ? "definição pendente" : "conforme contrato, aplicado parcela a parcela";
    const printPlan = report ? buildSalePrintPlan(report.rows) : null;
    const [companyBrand, projectBrand] = report ? await Promise.all([
      supabase.from("companies").select("report_logo_png").eq("id", companyId).maybeSingle(),
      supabase.from("projects").select("report_logo_png").eq("company_id", companyId).eq("id", sale.project_id).maybeSingle(),
    ]) : [null, null];
    const printIndexLabel = report ? [...new Set(report.rows.filter(item=>item.row.status!=="cancelled").map(item=>receivableCorrectionLabel(item.row, correctionLabels.labels)))].join(" / ") || "—" : "—";
    const activeUnitCodes = saleUnits.filter(item=>item.status==="active").map(item=>relatedOne(item.units)?.code).filter(Boolean) as string[];
    const printUnitLabel = activeUnitCodes.length > 1 ? `Unidades ${activeUnitCodes.join(", ")}` : `Unidade ${activeUnitCodes[0] ?? unit?.code ?? "—"}`;
    return <AppShell activeGroup={fromReceivables?"finance":"commercial"} activeItem={fromReceivables?"receivables":"sales"} eyebrow="Comercial · Espelho de venda" title={`Venda ${sale.number}`} description={`${company.name} · ${project?.name ?? "Empreendimento"}`} actions={<>
      <Link prefetch={false} className="elos-button" href={backHref}>{backLabel}</Link>
      <SalePrintButton disabled={!report || Boolean(saleUnitsResult.error) || correctionLabels.unavailable} />
      {(canEditSale||canManagePlan) ? projectId===sale.project_id
        ? <Link prefetch={false} className="elos-button primary" href={editHref}>Editar venda</Link>
        : <a className="elos-button primary" href={editWorkspaceHref}>Editar venda</a> : null}
    </>}>
      {messages.error?<div className="auth-message error workspace-message">{messages.error}</div>:null}
      {messages.success?<div className="auth-message success workspace-message">{messages.success}</div>:null}
      {requestedEdit ? <div className="auth-message error workspace-message">{canEditSale||canManagePlan ? "Selecione o empreendimento desta venda no cabeçalho antes de editar." : "Seu perfil possui acesso somente para consulta."}</div>:null}
      {correctionLabels.unavailable ? <p className="auth-message error">Não foi possível conferir os índices históricos das parcelas. A impressão ficará disponível após essa conferência.</p> : null}
      <div className="sale-report-page">
        {totals && report && printPlan ? <SalePrintDocument
          companyName={company.name} projectName={project?.name ?? "Empreendimento"} saleNumber={sale.number} today={today}
          active={sale.status==="active"} clientName={client?.name ?? "Não informado"} taxId={client?.tax_id ?? null}
          unitLabel={printUnitLabel} saleDate={sale.sale_date} contractNumber={sale.contract_number} brokerName={sale.broker_name}
          commissionText={`${decimal(sale.commission_pct,2)}% · ${money(sale.commission_amount)}`} indexLabel={printIndexLabel}
          correctionRule={printCorrectionRule} contractAmount={Number(sale.total_amount)}
          companyLogo={logoDataUrl(companyBrand?.data?.report_logo_png)} projectLogo={logoDataUrl(projectBrand?.data?.report_logo_png)}
          totals={totals} plan={printPlan}/> : null}
        <ReportBranding supabase={supabase} companyId={companyId} companyName={company.name} projectId={sale.project_id} projectName={project?.name} printOnly={false}/>
        <section className="registry-table-panel sale-report-identification">
          <div className="section-heading"><div><span>{company.name} · {project?.name ?? "Empreendimento"}</span><h2>Espelho da venda {sale.number}</h2></div><p>Posição em {dateBR(today)} · <span className={`status-badge ${sale.status}`}>{sale.status==="active"?"Ativa":"Cancelada"}</span></p></div>
          <dl className="sale-report-fields">
            <div><dt>Cliente principal</dt><dd>{client?.name ?? "Não informado"}</dd></div><div><dt>CPF / CNPJ</dt><dd>{client?.tax_id ?? "—"}</dd></div>
            <div><dt>Unidade principal</dt><dd>{unit?.code ?? "—"}{unit?.type?` · ${unit.type}`:""}</dd></div><div><dt>Contrato</dt><dd>{sale.contract_number || "Sem numeração"}</dd></div>
            <div><dt>Data da venda</dt><dd>{dateBR(sale.sale_date)}</dd></div><div><dt>Valor contratado</dt><dd>{money(sale.total_amount)}</dd></div>
            <div><dt>Corretor / origem</dt><dd>{sale.broker_name || "—"}</dd></div><div><dt>Comissão</dt><dd>{decimal(sale.commission_pct,2)}% · {money(sale.commission_amount)}</dd></div>
            {sale.source_code?<div><dt>Código de origem</dt><dd>{sale.source_code}</dd></div>:null}
          </dl>
          {sale.notes?<p className="sale-report-note"><strong>Observações: </strong>{sale.notes}</p>:null}
        </section>
        {saleUnitsResult.error?<p className="auth-message error">Não foi possível conferir as unidades vinculadas. Impressão indisponível até carregar os dados.</p>:null}
        {saleUnits.length>0?<section className="registry-table-panel sale-report-compact"><div className="section-heading"><div><span>Imóveis do contrato</span><h2>Unidades vinculadas</h2></div></div><div className="registry-table-wrap"><table className="registry-table"><thead><tr><th>Unidade</th><th>Vínculo</th><th>Valor atribuído</th><th>Situação</th></tr></thead><tbody>{saleUnits.map(item=><tr key={item.id}><td>{relatedOne(item.units)?.code ?? "—"}</td><td>{item.is_primary?"Principal":"Adicional"}</td><td>{item.allocated_amount==null?"Não informado":money(item.allocated_amount)}</td><td>{item.status==="active"?"Ativo":"Inativo"}</td></tr>)}</tbody></table></div></section>:null}
        {totals && report ? <>
          <section className="finance-summary-grid sale-finance-summary sale-report-totals">
            <article><span>Valor contratado</span><strong>{money(sale.total_amount)}</strong><small>Plano original: {money(totals.base)}</small></article>
            <article><span>Valor atualizado</span><strong>{money(totals.updated)}</strong><small>Variação sobre a base: {money(totals.correction)}</small></article>
            <article><span>Total recebido</span><strong>{money(totals.received)}</strong><small>{totals.paidCount} quitada(s) · {totals.partialCount} parcial(is)</small></article>
            <article><span>A receber</span><strong>{money(totals.remaining)}</strong><small>{totals.openCount} parcela(s) em aberto</small></article>
            <article><span>Vencido</span><strong>{money(totals.overdue)}</strong><small>{totals.overdueCount} parcela(s) vencida(s)</small></article>
            <article><span>A vencer</span><strong>{money(Math.round((totals.remaining-totals.overdue)*100)/100)}</strong><small>Saldo não vencido</small></article>
          </section>
          {planDifference!==0?<p className="sale-report-note auth-message warning">O valor contratado e a soma original das parcelas não canceladas diferem em {money(Math.abs(planDifference))} (plano {planDifference>0?"inferior":"superior"} ao contrato). Os valores reais registrados foram preservados, sem forçar equivalência.</p>:null}
          {totals.cancelledCount>0?<p className="sale-report-note">{totals.cancelledCount} parcela(s) cancelada(s) mantida(s) no histórico, sem saldo exigível.{totals.cancelledReceived!==0?` O recebido inclui ${money(totals.cancelledReceived)} de títulos cancelados.`:""}</p>:null}
          <section className="registry-table-panel sale-report-compact"><div className="section-heading"><div><span>Condição negociada</span><h2>Composição do pagamento</h2></div><p>{totals.count} parcela(s) não cancelada(s)</p></div><div className="registry-table-wrap"><table className="registry-table sale-report-grid"><thead><tr><th>Tipo</th><th>Qtd.</th><th>Valor original</th><th>Atualizado</th><th>Recebido</th><th>A receber</th><th>Vencido</th></tr></thead><tbody>{report.groups.map(group=><tr key={group.category}><td>{categoryLabels[group.category]??group.category}</td><td>{group.count}</td><td>{money(group.base)}</td><td>{money(group.updated)}</td><td>{money(group.received)}</td><td>{money(group.remaining)}</td><td>{money(group.overdue)}</td></tr>)}{!report.groups.length?<tr><td colSpan={7}>Nenhuma condição de pagamento cadastrada.</td></tr>:null}</tbody></table></div><p className="sale-report-note"><strong>Reajuste:</strong> {policyResult.error?"Não foi possível consultar a regra do contrato":correctionRule}{contractPolicy?.mode==="phased"?` · base ${monthBR(contractPolicy.base_month)} · chaves ${monthBR(contractPolicy.keys_month)||"não informadas"} · até as chaves: ${indexName(contractPolicy.pre_index_id)} · após: ${indexName(contractPolicy.post_index_id)}`:""}. As regras e valores efetivos de cada parcela estão abaixo.</p></section>
          <section className="registry-table-panel sale-report-installments"><div className="section-heading"><div><span>Extrato financeiro</span><h2>Parcelas da venda</h2></div><p>{receivables.length} parcela(s), incluindo histórico cancelado</p></div><div className="registry-table-wrap"><table className="registry-table sale-report-grid sale-report-parcels"><thead><tr><th>Tipo / parcela</th><th>Vencimento</th><th>Original</th><th>Atualizado</th><th>Recebido</th><th>A receber</th><th>Correção</th><th>Última baixa</th><th>Situação</th></tr></thead><tbody>{report.rows.map(({row,values,status,overdue})=><tr key={row.id}>
            <td><strong>{categoryLabels[row.category]??row.category} {row.sequence_number}/{row.sequence_total}</strong><small>{row.description}</small></td><td>{dateBR(row.due_date)}</td><td>{money(values.original)}</td><td>{money(values.updated)}</td><td>{money(values.paid)}</td><td><strong>{money(values.remaining)}</strong></td><td>{receivableCorrectionLabel(row, correctionLabels.labels)}<small>{money(row.correction_amount)}{row.correction_base_month?` · base ${monthBR(row.correction_base_month)}`:""}{row.correction_reference_month?` · ref. ${monthBR(row.correction_reference_month)}`:""}{row.correction_locked?" · histórico":""}{row.interest_rate_monthly?` · ${decimal(row.interest_rate_monthly,4)}% a.m.`:""}</small>{row.adjustment_calculation?.ready===false?<small>Reajuste pendente</small>:null}</td><td>{dateBR(row.paid_at)}{row.paid_account_name?<small>{row.paid_account_name}</small>:null}</td><td><span className={`status-badge ${overdue?"overdue":row.status}`}>{status}</span></td>
          </tr>)}{!report.rows.length?<tr><td colSpan={9}>Nenhuma parcela cadastrada para esta venda.</td></tr>:null}</tbody><tfoot><tr><th colSpan={2}>Total (saldo atual)</th><th>{money(totals.base)}</th><th>{money(totals.updated)}</th><th>{money(totals.received)}</th><th>{money(totals.remaining)}</th><th colSpan={3}>Vencido: {money(totals.overdue)}</th></tr></tfoot></table></div><p className="sale-report-note">Valores originais e atualizados excluem títulos cancelados nos totais; recebimentos refletem as baixas líquidas registradas, inclusive históricos. O saldo a receber nunca inclui parcelas canceladas ou quitadas.</p></section>
        </>:<p className="auth-message warning">Seu perfil não possui acesso às informações financeiras desta venda. Nenhum valor de recebimento ou saldo foi exibido.</p>}
        <p className="sale-report-footer">Elos OS · Espelho de venda · {company.name} · {project?.name ?? ""} · Emitido em {dateBR(today)}</p>
      </div>
      {importedPolicy?<div className="sale-report-no-print"><EobraSaleDetails supabase={supabase} companyId={companyId} projectId={sale.project_id} saleId={saleId}/></div>:null}
    </AppShell>;
  }

  return (
    <AppShell
      activeGroup="commercial"
      activeItem="sales"
      eyebrow="Comercial · Edição de venda"
      title={`Editar venda ${sale.number}`}
      description={`${company.name}${project ? ` · ${project.code ? `${project.code} · ` : ""}${project.name}` : ""}`}
      actions={
        <>
          <Link prefetch={false} className="elos-button primary" href={reportHref}>Voltar ao espelho da venda</Link>
          <Link prefetch={false} className="elos-button" href={`/comercial/planos-de-pagamento?sale=${sale.id}`}>Visão financeira</Link>
          <Link prefetch={false} className="elos-button" href="/financeiro/indices-de-correcao">Índices de correção</Link>
        </>
      }
    >
      {messages.error ? <div className="auth-message error workspace-message">{messages.error}</div> : null}
      {messages.success ? <div className="auth-message success workspace-message">{messages.success}</div> : null}
      {saleUnitsResult.error ? <div className="auth-message error workspace-message">Não foi possível carregar as unidades vinculadas ao contrato.</div> : null}
      {correctionIndicesResult.error ? (
        <div className="auth-message error workspace-message">
          Instale o cadastro de índices para usar CUB-SC, IPCA e INCC no plano de pagamento.
        </div>
      ) : null}

      <section className="sale-detail-hero">
        <div>
          <span>Unidade principal e cliente</span>
          <h2>{unit?.code || "Unidade"} · {client?.name || "Cliente"}</h2>
          <p>
            Contrato {sale.contract_number || "sem numeração"} · venda em {dateBR(sale.sale_date)} · {importedPolicy ? "correção e data-base por parcela" : `mês 0 da correção ${monthBR(`${sale.sale_date.slice(0, 7)}-01`)}`}
          </p>
        </div>
        <div className="sale-detail-values">
          <div><span>Valor contrato</span><strong>{money(sale.total_amount)}</strong></div>
          {canViewPlan && !summaryResult.error ? <><div><span>Valor atualizado</span><strong>{money(summary.updated_amount)}</strong></div>
          <div><span>Correção acumulada</span><strong>{money(summary.correction_amount)}</strong></div></> : null}
        </div>
      </section>

      {saleUnits.length > 0 ? (
        <section className="registry-table-panel">
          <div className="section-heading">
            <div><span>Imóveis do contrato</span><h2>Unidades da venda</h2></div>
            <p>{saleUnits.length} unidade(s) · valor único do contrato: {money(sale.total_amount)}</p>
          </div>
          <div className="registry-table-wrap">
            <table className="registry-table">
              <thead><tr><th>Unidade</th><th>Vínculo</th><th>Valor atribuído</th><th>Situação do vínculo</th></tr></thead>
              <tbody>{saleUnits.map(item => {
                const linkedUnit = relatedOne(item.units);
                return <tr key={item.id}>
                  <td><strong>{linkedUnit?.code || "Unidade"}</strong><small>{[linkedUnit?.type, linkedUnit?.floor != null ? `${linkedUnit.floor}º andar` : null].filter(Boolean).join(" · ")}</small></td>
                  <td>{item.is_primary ? "Principal" : "Adicional"}</td>
                  <td>{item.allocated_amount == null ? "Não informado na origem" : money(item.allocated_amount)}</td>
                  <td>{item.status === "active" ? "Ativo" : "Inativo"}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </section>
      ) : null}

      {canViewPlan && !summaryResult.error ? <section className="finance-summary-grid sale-finance-summary">
        <article><span>Parcelas</span><strong>{summary.total_count}</strong><small>{summary.open_count} em aberto</small></article>
        <article><span>Em aberto</span><strong>{money(summary.open_amount)}</strong><small>saldo atualizado após recebimentos · {summary.overdue_count} vencida(s)</small></article>
        <article><span>Recebido</span><strong>{money(summary.paid_amount)}</strong><small>{summary.paid_count} quitada(s){summary.partial_count ? ` · ${summary.partial_count} parcial(is)` : ""}</small></article>
        <article><span>Regra para novas parcelas</span><strong>{contractPolicy?.mode === "none" ? "Sem reajuste" : contractPolicy?.mode === "phased" ? "Até / após as chaves" : contractPolicy?.mode === "pending" ? "Definição pendente" : "Regra anterior"}</strong><small>Condições individuais do contrato</small></article>
      </section> : null}

      <section className="registry-table-panel">
        <div className="section-heading"><div><span>Negociação individual</span><h2>Reajustes até e após as chaves</h2></div></div>
        <p>Alterações no padrão do empreendimento não modificam este contrato. Cada parcela mantém a regra com que foi criada, salvo revisão explícita das parcelas elegíveis.</p>
        {importedPolicy ? <p>Parcelas importadas do eObra mantêm política e referência próprias, com valores históricos preservados.</p> : null}
        {policyResult.error ? <p className="auth-message error">Não foi possível carregar a regra do contrato.</p> : null}
        {!contractPolicy ? <p>Contrato anterior a esta configuração: as condições e parcelas atuais estão preservadas.</p> : <p>{contractPolicy.mode === "pending" ? "Defina as condições negociadas antes de preparar cobranças." : contractPolicy.mode === "none" ? "Novas parcelas sem reajuste monetário." : `Mês-base ${monthBR(contractPolicy.base_month)} · chaves ${monthBR(contractPolicy.keys_month)}.`}</p>}
        {canEditSale && sale.status === "active" && !policyResult.error ? <details className="registry-create" open={contractPolicy?.mode === "pending"}><summary>Definir / revisar condições do contrato</summary>
          <ContractAdjustmentForm saleId={sale.id} saleDate={sale.sale_date} policy={contractPolicy} indices={correctionIndices} canApply={canManagePlan} />
        </details> : null}
        {policyHistoryResult.data?.length ? <details><summary>Histórico de condições</summary><ul>{policyHistoryResult.data.map(p => <li key={p.id}>{new Date(p.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · {p.mode === "none" ? "Sem reajuste" : p.mode === "pending" ? "Aguardando negociação" : "Reajuste em duas fases"} · {p.reason}</li>)}</ul></details> : null}
      </section>

      {importedPolicy ? <EobraSaleDetails supabase={supabase} companyId={companyId} projectId={sale.project_id} saleId={saleId} /> : null}

      <section className="sale-detail-columns">
        {canEditSale ? <details className="registry-create sale-edit-panel" open>
          <summary>Editar dados da venda</summary>
          {!clientsResult.error && !unitsResult.error && !saleUnitsResult.error ? (
            <form action={updateSale}>
              <input type="hidden" name="sale_id" value={sale.id} />
              <div className="registry-form-grid sale-edit-grid">
                <label>Cliente
                  <select name="client_id" defaultValue={sale.client_id} required>
                    {clients.map((item) => <option key={item.id} value={item.id}>{item.name}{item.status === "inactive" ? " · inativo" : ""}</option>)}
                  </select>
                </label>
                <label>Unidade principal
                  {saleUnits.length > 0 ? <input type="hidden" name="unit_id" value={sale.unit_id} /> : null}
                  <select name={saleUnits.length > 0 ? undefined : "unit_id"} defaultValue={sale.unit_id} required disabled={saleUnits.length > 0}>
                    {units.map((item) => (
                      <option key={item.id} value={item.id} disabled={item.status === "sold" && item.id !== sale.unit_id}>
                        {item.code}{item.type ? ` · ${item.type}` : ""}{item.status === "sold" && item.id !== sale.unit_id ? " · vendida" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label>Identificação da venda<input name="number" defaultValue={sale.number} required /></label>
                <label>Código de origem<input name="source_code" defaultValue={sale.source_code ?? ""} /></label>
                <label>Número do contrato<input name="contract_number" defaultValue={sale.contract_number ?? ""} /></label>
                <label>Data da venda<input name="sale_date" type="date" defaultValue={sale.sale_date} required /></label>
                <label>Valor total<input name="total_amount" inputMode="decimal" defaultValue={inputMoney(sale.total_amount)} required /></label>
                <label>Comissão (%)<input name="commission_pct" inputMode="decimal" defaultValue={inputMoney(sale.commission_pct)} /></label>
                <label>Corretor / origem<input name="broker_name" defaultValue={sale.broker_name ?? ""} /></label>
                <label>Status
                  <select name="status" defaultValue={sale.status}>
                    <option value="active">Ativa</option>
                    <option value="cancelled">Cancelada</option>
                  </select>
                </label>
                <label className="registry-wide">Observações<textarea name="notes" rows={3} defaultValue={sale.notes ?? ""} /></label>
              </div>
              <button className="auth-primary" type="submit">Salvar alterações da venda</button>
            </form>
          ) : <p className="sale-readonly-message">Não foi possível carregar os clientes ou as unidades para editar com segurança.</p>}
        </details> : null}

        {canManagePlan ? <details className="registry-create sale-plan-panel" open={summary.total_count === 0 && !summaryResult.error}>
          <summary>+ Adicionar ao plano de pagamento</summary>
          {canManagePlan && sale.status === "active" ? (
            <form action={createReceivableSeries}>
              <input type="hidden" name="sale_id" value={sale.id} />
              <input type="hidden" name="return_path" value={returnPath} />
              <div className="registry-form-grid receivable-plan-grid">
                <label>Tipo
                  <select name="category" defaultValue="monthly" required>
                    {Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label>Descrição<input name="description" placeholder="Ex.: Mensais até as chaves" /></label>
                <label>Primeiro vencimento<input name="first_due_date" type="date" required /></label>
                <label>Valor base por parcela<input name="amount" inputMode="decimal" placeholder="0,00" required /></label>
                <label>Quantidade<input name="quantity" type="number" min={1} max={240} defaultValue={1} required /></label>
                <label>Periodicidade
                  <select name="frequency" defaultValue="monthly">
                    <option value="once">Única</option>
                    <option value="monthly">Mensal</option>
                    <option value="bimonthly">Bimestral</option>
                    <option value="quarterly">Trimestral</option>
                    <option value="semiannual">Semestral</option>
                    <option value="annual">Anual</option>
                  </select>
                </label>
                {!contractPolicy ? <label>Índice de correção (regra anterior)
                  <select name="correction_index_id" defaultValue={defaultCorrectionIndexId}>
                    <option value="">Sem correção</option>
                    {correctionIndices.map((index) => <option key={index.id} value={index.id}>{index.code} · {index.unit_label}</option>)}
                  </select>
                </label> : <label>Correção<input readOnly value={contractPolicy.mode === "pending" ? "Definição contratual pendente" : contractPolicy.mode === "none" ? "Sem reajuste" : "Condições até / após as chaves"} /></label>}
                <p>As novas parcelas seguem as condições salvas neste contrato. Confira as duas fases antes de gerar.</p>
                <label>Juros ao mês (%)<input name="interest_rate_monthly" inputMode="decimal" placeholder="0,00" /></label>
                <label className="registry-wide">Observações<textarea name="notes" rows={3} /></label>
              </div>
              <button className="auth-primary" type="submit" disabled={contractPolicy?.mode === "pending"}>Adicionar parcelas à venda</button>
            </form>
          ) : <p className="sale-readonly-message">Venda cancelada ou perfil sem permissão para alterar o plano.</p>}
        </details> : null}
      </section>

      {canViewPlan ? <section className="registry-table-panel sale-plan-table-panel">
        <div className="section-heading">
          <div><span>Plano do contrato</span><h2>Parcelas da venda</h2></div>
          <p>{receivables.length} parcela(s) cadastrada(s){!summaryResult.error ? ` · Base das parcelas: ${money(summary.base_amount)}` : ""}.</p>
        </div>

        <div className="registry-table-wrap">
          <table className="registry-table finance-table">
            <thead>
              <tr>
                <th>Tipo</th><th>Descrição</th><th>Parcela</th><th>Vencimento</th><th>Valor base</th><th>Valor</th><th>Correção</th><th>Status</th><th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {receivables.map((receivable) => {
                const overdue = receivable.status === "open" && receivable.due_date < today;
                const values = titleFinancialValues(receivable);
                const updatedValue = values.updated;
                const correctionDetails = [
                  receivable.correction_base_month ? `base ${monthBR(receivable.correction_base_month)}` : "",
                  receivable.correction_base_value ? `CUB ${decimal(receivable.correction_base_value, 6)}` : "",
                  receivable.correction_reference_month ? `aplicado ${monthBR(receivable.correction_reference_month)}` : "",
                  receivable.correction_reference_value ? `CUB ${decimal(receivable.correction_reference_value, 6)}` : "",
                  receivable.correction_locked ? "valor histórico" : "automático",
                ].filter(Boolean).join(" · ");

                return (
                  <tr key={receivable.id}>
                    <td><span>{categoryLabels[receivable.category] || "Outra"}</span></td>
                    <td><strong>{receivable.description}</strong></td>
                    <td>{receivable.sequence_number}/{receivable.sequence_total}</td>
                    <td>{dateBR(receivable.due_date)}</td>
                    <td><strong>{money(receivable.amount)}</strong><small>lançamento original</small></td>
                    <td>
                      <strong>{money(updatedValue)}</strong><small>Saldo exigível: {money(values.remaining)}</small>{receivable.status === "cancelled" ? <small>Saldo histórico: {money(values.historical_balance)}</small> : null}
                      <small>{receivable.correction_amount ? `Correção: ${money(receivable.correction_amount)}` : "Sem correção no período"}</small>
                      {values.paid > 0 ? <small>Recebido: {money(values.paid)}</small> : null}
                    </td>
                    <td>
                      <span>{receivableCorrectionLabel(receivable, correctionLabels.labels)}</span>
                      <small>{correctionDetails}</small>
                      {receivable.adjustment_calculation?.ready === false ? <strong className="auth-message error">Reajuste pendente · emissão bloqueada</strong> : null}
                      {receivable.adjustment_policy_id && receivable.adjustment_policy_id !== sale.adjustment_policy_id ? <small>Condições anteriores preservadas nesta parcela</small> : null}
                      {receivable.adjustment_calculation?.pre || receivable.adjustment_calculation?.post ? <details><summary>Memória por fase</summary>{(["pre", "post"] as const).map(phase => {
                        const memory = receivable.adjustment_calculation?.[phase];
                        return memory ? <p key={phase}>{phase === "pre" ? "Até as chaves" : "Após as chaves"}: {memory.code ?? "Sem variação aplicada"} · base {monthBR(memory.base_month ?? null)} · até {monthBR(memory.target_month ?? null)} · {memory.reason ?? `fator ${decimal(memory.factor ?? 1, 8)}`}</p> : null;
                      })}</details> : null}
                      {receivable.interest_rate_monthly ? <small>{receivable.interest_rate_monthly}% a.m.</small> : null}
                    </td>
                    <td><span className={`status-badge ${receivable.status}`}>{receivable.status === "paid" ? "Recebida" : receivable.status === "cancelled" ? "Cancelada" : values.partial ? overdue ? "Parcial · vencida" : "Parcial" : overdue ? "Vencida" : "Em aberto"}</span></td>
                    <td>
                      {canManagePlan && receivable.status === "open" ? (
                        <div className="payable-actions">
                          <details>
                            <summary>Baixar</summary>
                            <form action={markReceivablePaid}>
                                  <input type="hidden" name="payment_request_id" value={randomUUID()} />
                              <input type="hidden" name="receivable_id" value={receivable.id} />
                              <input type="hidden" name="sale_id" value={sale.id} />
                              <input type="hidden" name="return_path" value={returnPath} />
                              <label>Data recebida<input name="paid_at" type="date" defaultValue={today} required /></label>
                              <label>Valor recebido<input name="paid_amount" inputMode="decimal" defaultValue={inputMoney(values.remaining)} required /></label>
                              <label>Conta bancária<select name="bank_account_id" required defaultValue=""><option value="">Selecione a conta</option>{paymentAccounts.map(account => <option key={account.id} value={account.id}>{account.label}</option>)}</select></label>
                              <button type="submit">Registrar recebimento</button>
                            </form>
                          </details>
                          <form action={cancelReceivable}>
                            <input type="hidden" name="receivable_id" value={receivable.id} />
                            <input type="hidden" name="sale_id" value={sale.id} />
                            <input type="hidden" name="return_path" value={returnPath} />
                            <button className="table-action" type="submit">Cancelar</button>
                          </form>
                        </div>
                      ) : <span>—</span>}
                    </td>
                  </tr>
                );
              })}
              {receivables.length === 0 ? <tr><td className="empty-table" colSpan={9}>Nenhuma parcela cadastrada. Use o formulário acima para montar o plano desta venda.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section> : null}
    </AppShell>
  );
}
