import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { requireCompanyPermission } from "@/lib/workspace";
import { preparePeriod, saveConfig } from "./actions";
import { CollectionRows, type CollectionListRow } from "./collection-rows";
import { dateBR as date, statusLabel as label, statusLabels as labels } from "./format";

const PATH = "/financeiro/central-cobranca";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
  let query = supabase.from("finance_collection_center").select("receivable_id,client_name,unit_code,project_name,description,due_date,adjusted_amount,paid_amount,balance,suspended,collection_status,collection_id,source_system,import_reviewed,bank_account_id", { count: "exact" }).eq("company_id", companyId).order("due_date").order("receivable_id").range((page - 1) * 40, page * 40 - 1);
  if (project) query = query.eq("project_id", project);
  if (account) query = query.eq("bank_account_id", account);
  if (client) query = query.ilike("client_name", `%${client}%`);
  if (unit) query = query.ilike("unit_code", `%${unit}%`);
  if (from) query = query.gte("due_date", from);
  if (to) query = query.lte("due_date", to);
  if (status === "unprepared") query = query.is("collection_id", null);
  else if (["open", "paid"].includes(status)) query = query.eq("receivable_status", status);
  else if (status) query = query.eq("collection_status", status);
  const [list, accounts, configs, sales, manager, bankManager] = await Promise.all([
    query,
    supabase.from("finance_bank_accounts").select("id,label,legal_entity_id,bank_name,bank_code,status,currency_code").eq("company_id", companyId).order("label"),
    supabase.from("finance_collection_configs").select("*").eq("company_id", companyId).eq("enabled", true).limit(100),
    supabase.from("sales").select("id,number,project_id").eq("company_id", companyId).eq("status", "active").order("number").limit(500),
    supabase.rpc("has_company_permission", { target_company_id: companyId, target_permission: "receivables.manage" }),
    supabase.rpc("has_company_permission", { target_company_id: companyId, target_permission: "finance.bank_accounts.manage" }),
  ]);
  const selectedProject = projects?.find(p => p.id === project);
  const defaultConfig = configs.data?.find(c => c.project_id === project && !c.sale_id);
  const missingConfig = Boolean(selectedProject && !defaultConfig && !configs.error);
  const eligibleAccounts = (accounts.data ?? []).filter(a => a.legal_entity_id && a.status === "active" && a.currency_code === "BRL");
  const speAccounts = eligibleAccounts.filter(a => a.legal_entity_id === selectedProject?.legal_entity_id);
  const suggestedAccount = missingConfig && speAccounts.length === 1 ? speAccounts[0] : undefined;
  const suggestedProvider = suggestedAccount?.bank_code === "748" ? "sicredi" : suggestedAccount?.bank_code === "033" ? "santander" : "";
  const href = (n: number) => `${PATH}?${new URLSearchParams({ project: project || "all", account, client, unit, status, from, to, page: String(n) })}`;
  const pages = Math.max(1, Math.ceil((list.count ?? 0) / 40));
  const accountLabels = Object.fromEntries((accounts.data ?? []).map(a => [a.id, a.label]));
  const initialDetail = UUID.test(params.detail ?? "") ? params.detail! : null;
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
    <section className="registry-table-panel"><div className="section-heading"><h2>Parcelas ({list.count ?? 0})</h2>{manager.data && from && to && from <= to && !list.error ? <details><summary className="elos-button primary">Gerar cobranças do período</summary><form action={preparePeriod} className="registry-toolbar">{Object.entries({ project: project || "all", account, client, unit, status, from, to }).map(([key, val]) => <input type="hidden" key={key} name={key} value={val}/>)}<p>Período: {date(from)} a {date(to)}. Preparar parcelas elegíveis de todos os clientes nos filtros aplicados, inclusive nas outras páginas. Não registra nem envia boletos. As pendências serão informadas.</p><button className="elos-button primary" type="submit">Confirmar geração em lote</button></form></details> : null}</div><div className="registry-table-wrap"><table className="registry-table finance-table"><thead><tr><th>Cliente / unidade</th><th>Parcela</th><th>Vencimento</th><th>Atualizado</th><th>Recebido</th><th>Saldo</th><th>Cobrança</th><th>Conta</th><th>Ação</th></tr></thead><CollectionRows rows={(list.data ?? []) as CollectionListRow[]} accountLabels={accountLabels} initialDetail={initialDetail}/></table></div><div className="registry-pagination">{page > 1 ? <Link href={href(page-1)}>Anterior</Link> : null}<span>Página {page} de {pages}</span>{page < pages ? <Link href={href(page+1)}>Próxima</Link> : null}</div></section>
  </AppShell>;
}
