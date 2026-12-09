import Link from "next/link";
import { Fragment } from "react";
import { AppShell } from "@/components/app-shell";
import { requireCompanyPermission } from "@/lib/workspace";
import { adjustAmount, allocate, command, prepare, preparePeriod, reviewImport, saveChannels, saveConfig } from "./actions";

const PATH = "/financeiro/central-cobranca";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const labels: Record<string, string> = { prepared: "Preparada", registration_requested: "Registro solicitado", registered: "Registrada", failed: "Falha", cancellation_requested: "Cancelamento solicitado", cancelled: "Cancelada", open: "Em aberto", paid: "Quitada", pending: "Agendada", dispatching: "Envio em conferência", sent: "Enviada", delivered: "Entregue", opened: "Abertura detectada", read: "Leitura confirmada", initial: "Boleto", "d-1": "D−1", d0: "D0" };
const label = (s: string | null) => s ? labels[s] ?? s : "Sem cobrança";
const money = (n: unknown) => Number(n ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (s: string | null) => s ? s.slice(0, 10).split("-").reverse().join("/") : "—";
const instant = (s: string) => new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
const safe = (s?: string) => (s ?? "").slice(0, 80).replace(/[,%()_*]/g, " ").trim();

export default async function CollectionCenter({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const { supabase, company, companyId, projectId } = await requireCompanyPermission("receivables.view");
  const { data: projects } = await supabase.from("projects").select("id,name,legal_entity_id").eq("company_id", companyId).order("name");
  const project = params.project === "all" ? "" : (projects ?? []).some(p => p.id === params.project) ? params.project! : projectId ?? "";
  const account = UUID.test(params.account ?? "") ? params.account! : "";
  const client = safe(params.client), unit = safe(params.unit);
  const status = Object.keys(labels).includes(params.status ?? "") ? params.status! : params.status === "unprepared" ? "unprepared" : "";
  const page = Math.max(1, Math.min(10000, Number.parseInt(params.page ?? "1", 10) || 1));
  const monthParts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const year = Number(monthParts.find(p => p.type === "year")!.value);
  const month = Number(monthParts.find(p => p.type === "month")!.value);
  const monthPrefix = String(year) + "-" + String(month).padStart(2, "0");
  const initialPeriod = params.from === undefined && params.to === undefined;
  const from = initialPeriod ? monthPrefix + "-01" : /^\d{4}-\d{2}-\d{2}$/.test(params.from ?? "") ? params.from! : "";
  const to = initialPeriod ? monthPrefix + "-" + new Date(Date.UTC(year, month, 0)).getUTCDate() : /^\d{4}-\d{2}-\d{2}$/.test(params.to ?? "") ? params.to! : "";
  let query = supabase.from("finance_collection_center").select("*", { count: "exact" }).eq("company_id", companyId).order("due_date").order("receivable_id").range((page - 1) * 40, page * 40 - 1);
  if (project) query = query.eq("project_id", project);
  if (account) query = query.eq("bank_account_id", account);
  if (client) query = query.ilike("client_name", `%${client}%`);
  if (unit) query = query.ilike("unit_code", `%${unit}%`);
  if (from) query = query.gte("due_date", from);
  if (to) query = query.lte("due_date", to);
  if (status === "unprepared") query = query.is("collection_id", null);
  else if (["open", "paid"].includes(status)) query = query.eq("receivable_status", status);
  else if (status) query = query.eq("collection_status", status);
  const [list, accounts, configs, sales, manager, bankManager, reconciler, detail] = await Promise.all([
    query,
    supabase.from("finance_bank_accounts").select("id,label,legal_entity_id,bank_name,bank_code,status,currency_code").eq("company_id", companyId).order("label"),
    supabase.from("finance_collection_configs").select("*").eq("company_id", companyId).eq("enabled", true).limit(100),
    supabase.from("sales").select("id,number,project_id").eq("company_id", companyId).eq("status", "active").order("number").limit(500),
    supabase.rpc("has_company_permission", { target_company_id: companyId, target_permission: "receivables.manage" }),
    supabase.rpc("has_company_permission", { target_company_id: companyId, target_permission: "finance.bank_accounts.manage" }),
    supabase.rpc("has_company_permission", { target_company_id: companyId, target_permission: "finance.bank_accounts.reconcile" }),
    UUID.test(params.detail ?? "") ? supabase.from("finance_collection_center").select("*").eq("company_id", companyId).eq("receivable_id", params.detail!).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const selectedProject = projects?.find(p => p.id === project);
  const defaultConfig = configs.data?.find(c => c.project_id === project && !c.sale_id);
  const missingConfig = Boolean(selectedProject && !defaultConfig && !configs.error);
  const eligibleAccounts = (accounts.data ?? []).filter(a => a.legal_entity_id && a.status === "active" && a.currency_code === "BRL");
  const speAccounts = eligibleAccounts.filter(a => a.legal_entity_id === selectedProject?.legal_entity_id);
  const suggestedAccount = missingConfig && speAccounts.length === 1 ? speAccounts[0] : undefined;
  const suggestedProvider = suggestedAccount?.bank_code === "748" ? "sicredi" : suggestedAccount?.bank_code === "033" ? "santander" : "";
  const item = list.data?.some(r => r.receivable_id === detail.data?.receivable_id) ? detail.data : null;
  const allCharges = item ? await supabase.from("finance_collections").select("id,status,amount,due_date,bank_account_id,created_at").eq("company_id", companyId).eq("receivable_id", item.receivable_id).order("created_at", { ascending: false }).limit(100) : { data: [] };
  const selectedCharge = allCharges.data?.find(c => c.id === params.charge) ?? allCharges.data?.find(c => c.id === item?.collection_id);
  const cid = selectedCharge?.id;
  const [history, messages, allocations, charge, candidates, importRecord, preference, components, contact, detailEvents] = await Promise.all([
    cid ? supabase.from("finance_collection_history").select("*").eq("company_id", companyId).eq("collection_id", cid).order("created_at", { ascending: false }).limit(100) : Promise.resolve({ data: [] }),
    cid ? supabase.from("finance_collection_messages").select("*,finance_collection_message_events(*)").eq("company_id", companyId).eq("collection_id", cid).order("scheduled_at").limit(100) : Promise.resolve({ data: [] }),
    cid ? supabase.from("finance_collection_allocations").select("*").eq("company_id", companyId).eq("collection_id", cid).order("created_at").limit(100) : Promise.resolve({ data: [] }),
    cid ? supabase.from("finance_collections").select("*").eq("company_id", companyId).eq("id", cid).maybeSingle() : Promise.resolve({ data: null }),
    cid && manager.data && reconciler.data ? supabase.from("finance_reconciliation_links").select("id,amount,finance_bank_transactions!inner(id,bank_account_id,transaction_date,direction,description,transaction_type,status)").eq("company_id", companyId).is("reversed_at", null).eq("finance_bank_transactions.bank_account_id", selectedCharge.bank_account_id).eq("finance_bank_transactions.status", "reconciled").order("created_at", { ascending: false }).limit(100) : Promise.resolve({ data: [] }),
    ["eobra","eobra_snapshot"].includes(item?.source_system ?? "") && item ? supabase.from("integration_import_records").select("external_id,integration_import_rows(normalized_data)").eq("company_id", companyId).eq("entity_kind", "receivable").eq("target_id", item.receivable_id).limit(3) : Promise.resolve({ data: [] }),
    item?.client_id ? supabase.from("finance_collection_client_preferences").select("channel_mode").eq("company_id",companyId).eq("project_id",item.project_id).eq("client_id",item.client_id).maybeSingle() : Promise.resolve({data:null,error:null}),
    item ? supabase.from("receivables").select("amount,correction_amount,installment_interest_amount,late_fee_amount,other_accrual_amount,discount_amount").eq("company_id",companyId).eq("id",item.receivable_id).maybeSingle() : Promise.resolve({data:null,error:null}),
    item?.client_id ? supabase.from("clients").select("email,phone").eq("company_id",companyId).eq("id",item.client_id).maybeSingle() : Promise.resolve({data:null,error:null}),
    item ? supabase.from("finance_collection_detail_events").select("id,kind,before_values,after_values,reason,created_at").eq("company_id",companyId).eq("receivable_id",item.receivable_id).order("created_at",{ascending:false}).limit(20) : Promise.resolve({data:[],error:null}),
  ]);
  const href = (n: number, id?: string) => `${PATH}?${new URLSearchParams({ project: project || "all", account, client, unit, status, from, to, page: String(n), ...(id ? { detail: id } : {}) })}`;
  const pages = Math.max(1, Math.ceil((list.count ?? 0) / 40));
  const detailFields = Object.entries({ project: project || "all", account, client, unit, status, from, to, page: String(page) }).map(([key,val]) => <input type="hidden" key={key} name={"filter_" + key} value={val}/>);
  const pendingReview = Boolean(item && ["eobra","eobra_snapshot"].includes(item.source_system ?? "") && !item.import_reviewed);
  const liveCharge = Boolean(item?.collection_id && item.collection_status !== "cancelled");
  const channelLabels: Record<string,string> = { default: "Padrão do empreendimento", both: "E-mail e WhatsApp", email: "Somente e-mail", whatsapp: "Somente WhatsApp", none: "Não enviar" };
  const detailPanel = item ? <section id="detalhe" style={{padding:"16px",border:"1px solid #c9ddda",borderRadius:10,background:"var(--surface, transparent)",whiteSpace:"normal",scrollMarginTop:96}}><div className="section-heading"><h2>{item.client_name} · {item.unit_code} · {item.description}</h2><Link className="table-action" href={href(page)}>Fechar detalhes</Link></div><p>{label(item.receivable_status)} · saldo {money(item.balance)} · vence {date(item.due_date)}</p>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))",gap:16,margin:"16px 0"}}>
        <section style={{padding:12,border:"1px solid #c9ddda",borderRadius:8}}>
          <h3>Preferência de envio do cliente</h3>
          <p>E-mail: {contact.data?.email || "Não cadastrado"} · WhatsApp: {contact.data?.phone || "Não cadastrado"}</p>
          {preference.error ? <p>Não foi possível carregar a preferência de envio.</p> : manager.data && item.client_id ? <form action={saveChannels} className="registry-toolbar">{detailFields}
            <label>Enviar cobranças por<select name="channel_mode" defaultValue={preference.data?.channel_mode ?? "default"}>{Object.entries(channelLabels).map(([key,title]) => <option key={key} value={key}>{title}</option>)}</select></label>
            <input type="hidden" name="receivable" value={item.receivable_id}/><button type="submit" className="elos-button primary">Salvar padrão do cliente</button>
          </form> : <p>{channelLabels[preference.data?.channel_mode ?? "default"]}</p>}
          <small>Vale para as parcelas deste cliente neste empreendimento. Somente canais habilitados e homologados podem enviar.</small>
        </section>
        <section style={{padding:12,border:"1px solid #c9ddda",borderRadius:8}}>
          <h3>Valor, multa e desconto da parcela</h3>
          {components.data ? <><p>Principal {money(components.data.amount)} · Correção {money(components.data.correction_amount)} · Juros contratuais {money(components.data.installment_interest_amount)} · Outros acréscimos {money(components.data.other_accrual_amount)}</p>
          <p>Multa atual {money(components.data.late_fee_amount)} · Desconto atual {money(components.data.discount_amount)}</p>
          {manager.data && item.receivable_status === "open" ? <form action={adjustAmount} className="registry-toolbar">{detailFields}
            <input type="hidden" name="receivable" value={item.receivable_id}/>
            <label>Multa por atraso (R$)<input type="number" name="late_fee" min="0" step="0.01" defaultValue={Number(components.data.late_fee_amount ?? 0).toFixed(2)} required disabled={pendingReview || liveCharge}/></label>
            <label>Desconto (R$)<input type="number" name="discount" min="0" step="0.01" defaultValue={Number(components.data.discount_amount ?? 0).toFixed(2)} required disabled={pendingReview || liveCharge}/></label>
            <label>Justificativa<input name="reason" minLength={5} maxLength={500} required disabled={pendingReview || liveCharge}/></label>
            <button type="submit" className="elos-button primary" disabled={pendingReview || liveCharge}>Salvar ajustes da parcela</button>
          </form> : null}
          <small>{liveCharge ? "Já existe cobrança ativa: confirme seu cancelamento antes de alterar o valor." : pendingReview ? "Confirme primeiro que não há boleto ativo no eObra." : "Informe zero para não aplicar multa ou desconto. Multa adicional somente após o vencimento, respeitando o contrato. O principal e a correção permanecem preservados."}</small></> : <p>Componentes financeiros indisponíveis.</p>}
        </section>
      </div>
      {detailEvents.data?.length ? <details><summary>Histórico de alterações da parcela</summary><ul>{detailEvents.data.map(e => <li key={e.id}>{instant(e.created_at)} · {e.kind === "channels" ? "Envio: " + (channelLabels[e.after_values?.mode] ?? e.after_values?.mode) : "Multa " + money(e.after_values?.late_fee) + " · Desconto " + money(e.after_values?.discount) + " · Atualizado " + money(e.after_values?.total)} · {e.reason}</li>)}</ul></details> : null}
      {["eobra","eobra_snapshot"].includes(item.source_system ?? "") ? <><p>Importação eObra: correção preservada. Identificadores na origem:</p>{importRecord.data?.map(r => { const row = Array.isArray(r.integration_import_rows) ? r.integration_import_rows[0] : r.integration_import_rows; return <p key={r.external_id}>{r.external_id} · Boleto: {row?.normalized_data?.bank_identifier ?? "não informado"} · Convênio: {row?.normalized_data?.bank_agreement ?? "não informado"}</p>; })}</> : null}
      {(allCharges.data?.length ?? 0) > 1 ? <div><h3>Versões da cobrança</h3>{allCharges.data?.map(c => <p key={c.id}><Link className="table-action" href={`${href(page,item.receivable_id)}&charge=${c.id}#detalhe`}>{date(c.due_date)} · {money(c.amount)} · {label(c.status)}{c.id === cid ? " (selecionada)" : ""}</Link></p>)}</div> : null}
      {manager.data && ["eobra","eobra_snapshot"].includes(item.source_system ?? "") && !item.import_reviewed && !cid && item.receivable_status === "open" ? <form action={reviewImport}>{detailFields}<input type="hidden" name="receivable" value={item.receivable_id}/><label>Evidência de inexistência de boleto ativo<input name="reason" minLength={15} required/></label><button className="elos-button">Registrar conferência</button></form> : null}
      {manager.data && (!cid || item.collection_status === "cancelled") && item.receivable_status === "open" ? <form action={prepare}>{detailFields}<input type="hidden" name="receivable" value={item.receivable_id}/><button className="elos-button primary">Preparar cobrança</button></form> : null}
      {charge.data ? <><p>Beneficiário: {charge.data.beneficiary_name} ({charge.data.beneficiary_cnpj}) · {charge.data.provider} / {charge.data.agreement} · {label(charge.data.status)} · identificador: {charge.data.bank_identifier ?? "Aguardando registro"}</p><p>Valor do boleto {money(charge.data.amount)} · vencimento {date(charge.data.due_date)}</p><details><summary>Memória de correção e conta na emissão</summary><pre>{JSON.stringify({ correção: charge.data.correction_snapshot, conta: charge.data.account_snapshot }, null, 2)}</pre></details>
      {manager.data ? <form action={command} className="registry-toolbar">{detailFields}<input type="hidden" name="collection" value={cid}/><input type="hidden" name="receivable" value={item.receivable_id}/><label>Intervenção<select name="command"><option value="request">Solicitar registro</option><option value="suspend">Suspender envios</option><option value="cancel">Cancelar cobrança</option></select></label><label>Justificativa<input name="reason"/></label><button className="elos-button">Confirmar intervenção</button></form> : null}</> : null}
      {cid ? <><h3>Histórico de cobrança</h3><ul>{history.data?.map(h => <li key={h.id}>{instant(h.created_at)} · {label(h.event)} · {h.detail}</li>)}</ul><h3>Comunicações e lembretes</h3><div className="registry-table-wrap"><table className="registry-table finance-table"><thead><tr><th>Canal</th><th>Destinatário</th><th>Agendamento</th><th>Situação</th><th>Eventos do provedor</th></tr></thead><tbody>{messages.data?.map(m => <tr key={m.id}><td>{m.channel === "email" ? "E-mail" : "WhatsApp"} · {label(m.purpose)}</td><td>{m.recipient}</td><td>{instant(m.scheduled_at)}</td><td>{label(m.status)} · {m.failure_reason}</td><td>{(m.finance_collection_message_events ?? []).map((e: {id:string;event:string;occurred_at:string;automatic_open:boolean|null;reason:string|null}) => <div key={e.id}>{instant(e.occurred_at)} · {label(e.event)}{e.event === "opened" ? e.automatic_open ? " (automática)" : " (não prova leitura humana)" : ""} · {e.reason}</div>)}{m.channel === "whatsapp" && !(m.finance_collection_message_events ?? []).some((e: {event:string}) => e.event === "read") ? "Leitura não confirmada" : ""}</td></tr>)}</tbody></table></div>
      <h3>Recebimentos conciliados e estornos</h3><div className="registry-table-wrap"><table className="registry-table finance-table"><thead><tr><th>Data</th><th>Tipo</th><th>Bruto</th><th>Líquido</th><th>Tarifa</th><th>Aplicado</th><th>Crédito não aplicado</th><th>Motivo</th></tr></thead><tbody>{allocations.data?.map(a => <tr key={a.id}><td>{instant(a.created_at)}</td><td>{a.reversal_of ? "Estorno" : "Recebimento"}</td><td>{money(a.gross_amount)}</td><td>{money(a.net_amount)}</td><td>{money(a.fee_amount)}</td><td>{money(a.applied_amount)}</td><td>{money(a.available_credit)}</td><td>{a.reason}</td></tr>)}</tbody></table></div>
      {manager.data && reconciler.data ? <form action={allocate} className="registry-toolbar">{detailFields}<input type="hidden" name="collection" value={cid}/><input type="hidden" name="receivable" value={item.receivable_id}/><label>Vínculo conciliado (mesma conta)<select name="link" required><option value="">Conferir movimento</option>{candidates.data?.map(l => <option key={l.id} value={l.id}>{money(l.amount)} · {JSON.stringify(l.finance_bank_transactions)}</option>)}</select></label><label>Tarifa conciliada (opcional)<select name="fee"><option value="">Sem tarifa</option>{candidates.data?.map(l => <option key={l.id} value={l.id}>{money(l.amount)} · {l.id}</option>)}</select></label><label>Estorno de recebimento<select name="reversal"><option value="">Recebimento novo</option>{allocations.data?.filter(a => !a.reversal_of).map(a => <option key={a.id} value={a.id}>{money(a.gross_amount)} · {instant(a.created_at)}</option>)}</select></label><label>Motivo / identificação<input name="reason" required minLength={5}/></label><button className="elos-button primary">Vincular evidência conciliada</button></form> : null}</> : null}
    </section> : null;
  return <AppShell activeGroup="finance" activeItem="collections" eyebrow="Financeiro · Cobranças e conciliação" title="Central de Cobrança" description={`${company.name} · ${project ? projects?.find(p => p.id === project)?.name : "Todos os empreendimentos"}`} actions={<><Link className="elos-button" href="/financeiro/gestao-inadimplencias">Inadimplências</Link><Link className="elos-button" href="/financeiro/contas-bancarias">Conciliação bancária</Link></>}>
    <div className="auth-message workspace-message">A emissão e as comunicações externas permanecem bloqueadas até a homologação dos respectivos provedores. Abertura de e-mail não comprova leitura humana. A baixa depende exclusivamente de evidência conciliada nas cobranças desta central.</div>
    {params.error || list.error ? <div className="auth-message error workspace-message">{params.error || "Não foi possível consultar a central. Verifique a migration."}</div> : null}
    {params.success ? <div className="auth-message workspace-message">{params.success}</div> : null}
    <section className="registry-table-panel"><div className="section-heading"><h2>Configuração por empreendimento / SPE</h2></div>
      <div className="registry-table-wrap"><table className="registry-table finance-table"><thead><tr><th>Empreendimento</th><th>Conta</th><th>Convênio</th><th>Contrato</th><th>Homologação</th><th>Lembretes</th></tr></thead><tbody>
        {(configs.data ?? []).map(c => <tr key={c.id}><td>{projects?.find(p => p.id === c.project_id)?.name}</td><td>{accounts.data?.find(a => a.id === c.bank_account_id)?.label ?? "Conta restrita"}</td><td>{c.provider} · {c.agreement}</td><td>{c.sale_id ? sales.data?.find(s => s.id === c.sale_id)?.number ?? c.sale_id : "Padrão"}</td><td>{c.bank_verified ? "Banco homologado" : "Banco pendente"} · {c.email_verified ? "E-mail OK" : "E-mail pendente"} · {c.whatsapp_verified ? "WhatsApp OK" : "WhatsApp pendente"}</td><td>{c.reminder_time} · São Paulo</td></tr>)}
      </tbody></table></div>
      {missingConfig ? <div className="auth-message workspace-message error">O empreendimento selecionado não tem configuração padrão de cobrança. {suggestedAccount ? "Conta da SPE localizada: " + suggestedAccount.label + ". Informe o convênio confirmado pelo banco e salve a configuração abaixo." : speAccounts.length > 1 ? "Selecione a conta correta da SPE e informe o convênio." : "Verifique o vínculo da SPE e cadastre uma conta BRL ativa."} A emissão depende de homologação; exceções contratuais existentes são preservadas.</div> : null}
      {manager.data && bankManager.data ? <details open={missingConfig || undefined}><summary>Nova configuração / substituir configuração</summary><form action={saveConfig} className="registry-toolbar">
        <label>Empreendimento<select name="project" required defaultValue={project}><option value="">Selecione</option>{projects?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Conta da SPE<select name="account" required defaultValue={suggestedAccount?.id ?? ""}><option value="">Selecione</option>{eligibleAccounts.map(a => <option key={a.id} value={a.id}>{a.label} · {a.bank_name}</option>)}</select></label>
        <label>Contrato (exceção)<select name="sale"><option value="">Padrão do empreendimento</option>{sales.data?.map(s => <option key={s.id} value={s.id}>{s.number} · {projects?.find(p => p.id === s.project_id)?.name}</option>)}</select></label>
        <label>Motivo da exceção<input name="reason" maxLength={500}/></label><label>Banco / provedor<input name="provider" required maxLength={80} defaultValue={suggestedProvider}/></label><label>Convênio<input name="agreement" required maxLength={120} placeholder="Convênio confirmado pelo banco"/></label>
        <label>Remetente de e-mail<input name="email" type="email" placeholder="Desativado se vazio"/></label><label>Remetente WhatsApp<input name="whatsapp" placeholder="Desativado se vazio"/></label><label>Horário D−1 / D0<input type="time" name="reminder_time" defaultValue="09:00" required/></label><button className="elos-button primary" type="submit">Salvar (pendente de homologação)</button>
      </form></details> : null}
    </section>
    <section className="registry-toolbar"><form method="get" className="delinquency-filter"><label>Empreendimento<select name="project" defaultValue={project || "all"}><option value="all">Todos</option>{projects?.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label><label>Conta<select name="account" defaultValue={account}><option value="">Todas</option>{accounts.data?.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label><label>Cliente<input name="client" defaultValue={client}/></label><label>Unidade<input name="unit" defaultValue={unit}/></label><label>De<input type="date" name="from" defaultValue={from}/></label><label>Até<input type="date" name="to" defaultValue={to}/></label><label>Situação<select name="status" defaultValue={status}><option value="">Todas</option><option value="unprepared">Sem cobrança</option>{["open","paid","prepared","registration_requested","registered","failed","cancellation_requested","cancelled"].map(s => <option value={s} key={s}>{label(s)}</option>)}</select></label><button className="elos-button primary">Filtrar</button></form></section>
    <section className="registry-table-panel"><div className="section-heading"><h2>Parcelas ({list.count ?? 0})</h2>{manager.data && from && to && from <= to && !list.error ? <details><summary className="elos-button primary">Gerar cobranças do período</summary><form action={preparePeriod} className="registry-toolbar">{Object.entries({ project: project || "all", account, client, unit, status, from, to }).map(([key, val]) => <input type="hidden" key={key} name={key} value={val}/>)}<p>Período: {date(from)} a {date(to)}. Preparar parcelas elegíveis de todos os clientes nos filtros aplicados, inclusive nas outras páginas. Não registra nem envia boletos. As pendências serão informadas.</p><button className="elos-button primary" type="submit">Confirmar geração em lote</button></form></details> : null}</div><div className="registry-table-wrap"><table className="registry-table finance-table"><thead><tr><th>Cliente / unidade</th><th>Parcela</th><th>Vencimento</th><th>Atualizado</th><th>Recebido</th><th>Saldo</th><th>Cobrança</th><th>Conta</th><th>Ação</th></tr></thead><tbody>{list.data?.map(r => <Fragment key={r.receivable_id}><tr aria-expanded={item?.receivable_id === r.receivable_id}><td>{r.client_name} · {r.unit_code}<br/><small>{r.project_name}</small></td><td>{r.description}</td><td>{date(r.due_date)}</td><td>{money(r.adjusted_amount)}</td><td>{money(r.paid_amount)}</td><td>{money(r.balance)}</td><td>{r.suspended ? "Suspensa · " : ""}{label(r.collection_status)}{["eobra","eobra_snapshot"].includes(r.source_system ?? "") && !r.import_reviewed && !r.collection_id ? " · Conferir eObra" : ""}</td><td>{accounts.data?.find(a => a.id === r.bank_account_id)?.label ?? "—"}</td><td><Link className="table-action" href={item?.receivable_id === r.receivable_id ? href(page) : `${href(page, r.receivable_id)}#detalhe`}>{item?.receivable_id === r.receivable_id ? "Fechar" : "Detalhes"}</Link></td></tr>{item?.receivable_id === r.receivable_id ? <tr><td colSpan={9} style={{padding:8,whiteSpace:"normal"}}>{detailPanel}</td></tr> : null}</Fragment>)}</tbody></table></div><div className="registry-pagination">{page > 1 ? <Link href={href(page-1)}>Anterior</Link> : null}<span>Página {page} de {pages}</span>{page < pages ? <Link href={href(page+1)}>Próxima</Link> : null}</div></section>
  </AppShell>;
}
