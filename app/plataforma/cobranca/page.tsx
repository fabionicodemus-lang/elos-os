import Link from "next/link";
import { requireBillingOwner } from "@/lib/platform-admin";
import { randomUUID } from "node:crypto";
import { AppShell } from "@/components/app-shell";
import { BILLING_KINDS, billingMonth, billingStatus } from "@/lib/platform-billing";
import { saveBillingClient, prepareBillingInvoice, cancelBillingDraft } from "./actions";
import { PlatformSubmitButton } from "../ambientes/platform-submit-button";
import styles from "../ambientes/platform-admin.module.css";

type Environment = {company_id:string;company_name:string;company_status:string};
type Invoice = {id:string;company_id:string;kind:keyof typeof BILLING_KINDS;period:string;description:string;amount:number;due_date:string;status:string;payer_name:string;payer_document:string;payer_email:string;payer_phone:string;bank_identifier:string|null;paid_amount:number;last_checked_at:string|null;sent_at:string|null;created_at:string;service_id:string|null;installment_number:number|null};
const money=(value:unknown)=>Number(value ?? 0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const date=(value:string)=>value.slice(0,10).split('-').reverse().join('/');
const uuid=(value?:string)=>value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
export default async function PlatformBillingPage({searchParams}:{searchParams:Promise<{month?:string;company?:string;page?:string;status?:string;detail?:string;success?:string;error?:string}>}) {
  const params=await searchParams;
  const {supabase}=await requireBillingOwner();
  const month=billingMonth(params.month), from=`${month}-01`;
  const to=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),1)).toISOString().slice(0,10);
  const company=uuid(params.company), page=Math.min(10000,Math.max(1,Math.floor(Number(params.page)||1))), pageSize=25;
  const statuses=['draft','registered','paid','cancelled','review','registering'];
  const status=statuses.includes(params.status ?? '') ? params.status : undefined;
  let query=supabase.from('platform_billing_invoices').select('*',{count:'exact'}).gte('due_date',from).lt('due_date',to).order('due_date').order('id').range((page-1)*pageSize,page*pageSize-1);
  if(company) query=query.eq('company_id',company);
  if(status) query=query.eq('status',status);
  const [environmentResult,invoiceResult,summaryResult]=await Promise.all([
    supabase.rpc('platform_list_environments'),query,supabase.rpc('platform_billing_summary',{p_month:from,p_company:company ?? null}),
  ]);
  const environments=(environmentResult.data ?? []) as Environment[];
  const selectedCompany=environments.find(c=>c.company_id===company);
  const clientResult=selectedCompany ? await supabase.from('platform_billing_clients').select('*').eq('company_id',selectedCompany.company_id).maybeSingle() : {data:null,error:null};
  const client=clientResult.data;
  const invoices=(invoiceResult.data ?? []) as Invoice[];
  const detail=uuid(params.detail);
  const detailResult=detail ? await supabase.from("platform_billing_invoices").select("*").eq("id",detail).maybeSingle() : {data:null,error:null};
  const detailInvoice=detailResult.data as Invoice|null;
  const eventResult=detailInvoice ? await supabase.from('platform_billing_events').select('id,action,details,created_at').eq('invoice_id',detailInvoice.id).order('created_at',{ascending:false}).limit(20) : {data:[],error:null};
  const summary=summaryResult.data ?? {};
  const failed=environmentResult.error || invoiceResult.error || summaryResult.error || clientResult.error || detailResult.error;
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const href=(changes:Record<string,string>)=>`/plataforma/cobranca?${new URLSearchParams({month,...(company?{company}:{}),...(status?{status}:{}),...changes})}`;
  return <AppShell activeGroup="system" activeItem="platform-billing" eyebrow="Elos OS · Administração global" title="Cobrança Elos" description="Mensalidades, implantação e serviços cobrados dos clientes da Elos. Acesso exclusivo da sua conta."
    actions={<><Link className="elos-button primary" href={`/plataforma/cobranca/servicos${company?`?company=${company}`:""}`}>Implantações e serviços</Link><Link className="elos-button" href="/plataforma/ambientes">Construtoras e acessos</Link><Link className="elos-button" href="/plataforma/consumo-ia">Consumo de IA</Link></>}>
    {params.success && <div className={`${styles.message} ${styles.success}`} role="status">{params.success}</div>}
    {params.error && <div className={`${styles.message} ${styles.error}`} role="alert">{params.error}</div>}
    {failed && <div className={`${styles.message} ${styles.error}`} role="alert">Não foi possível carregar o painel de cobrança. Os dados abaixo podem estar indisponíveis; tente novamente.</div>}
    <section className={styles.card}>
      <div className={styles.cardHeader}><span>Sicredi · CNAB 240 homologado</span><h2>Cobrança da Elos</h2><p>O Sicredi confirmou a homologação das remessas CNAB 240 da Nicodemus Engenharia em 15/12/2026.</p><p>A API de Cobrança Online ainda não foi confirmada. Este painel prepara cobranças, mas ainda não gera ou transmite remessas, registra boletos ou concilia pagamentos.</p></div>
      <details><summary>O que solicitar ao gerente do Sicredi</summary>
        <p className={styles.note}>Olá! Quero habilitar a Cobrança Online por API na conta da Elos para emitir boletos pelo Elos OS e consultar os pagamentos. Preciso do código de beneficiário/convênio, cooperativa e posto, da liberação da aplicação de produção e das orientações para gerar o código de acesso no Internet Banking. Por favor, confirmem também a conta e o CNPJ beneficiário vinculados.</p>
        <p className={styles.footer}>Após a habilitação, as credenciais serão configuradas somente no servidor. Não envie senha bancária nem código de acesso por este formulário.</p>
        <a className="elos-button" target="_blank" rel="noopener noreferrer" href="https://developers.sicredi.com.br/public/docs/como-obter-acesso-%C3%A0-api-de-cobran%C3%A7a">Instruções oficiais do Sicredi</a>
      </details>
    </section>
    <form className={styles.filter} method="get">
      <label>Vencimentos no mês<input type="month" name="month" defaultValue={month} required /></label>
      <label>Construtora<select name="company" defaultValue={company ?? ''}><option value="">Todas as construtoras</option>{environments.map(c=><option key={c.company_id} value={c.company_id}>{c.company_name}</option>)}</select></label>
      <label>Situação<select name="status" defaultValue={status ?? ''}><option value="">Todas</option>{statuses.map(s=><option key={s} value={s}>{billingStatus({status:s,due_date:today,amount:0,paid_amount:0},today)}</option>)}</select></label>
      <button type="submit">Filtrar</button>
    </form>
    <section className={styles.summary} aria-label="Resumo financeiro do mês e construtora selecionados">
      {[['Preparadas',summary.prepared],['A receber',summary.open],['Vencidas',summary.overdue],['Recebido nas cobranças do mês',summary.received]].map(([label,value])=><article key={label}><span>{label}</span><strong>{failed?'—':money(value)}</strong></article>)}
    </section>
    <p className={styles.footer}>Totais por mês de vencimento e construtora, incluindo todas as situações. Cobranças preparadas ainda não são boletos emitidos.</p>
    <section className={styles.card}>
      <div className={styles.cardHeader}><span>01 · Cobranças</span><h2>Controle de recebimentos</h2><p>Selecione uma cobrança para conferir os dados e o histórico.</p></div>
      <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>Cliente / descrição</th><th>Vencimento</th><th>Valor</th><th>Recebido</th><th>Situação</th><th>Detalhes</th></tr></thead><tbody>
        {invoices.map(row=><tr key={row.id} className={detail===row.id?styles.selected:undefined}><td><strong>{row.payer_name}</strong>{row.description}<span className={styles.muted}>{BILLING_KINDS[row.kind]} · {row.period.slice(0,7)}</span></td><td>{date(row.due_date)}</td><td>{money(row.amount)}</td><td>{money(row.paid_amount)}</td><td><span className={row.status==='paid'?styles.active:styles.pending}>{billingStatus(row,today)}</span></td><td><Link className={styles.name} href={href({page:String(page),detail:row.id})}>Ver detalhes</Link></td></tr>)}
        {!invoices.length && <tr><td colSpan={6} className={styles.empty}>{failed?'Cobranças indisponíveis.':'Nenhuma cobrança neste período. Cadastre um cliente e prepare a primeira cobrança abaixo.'}</td></tr>}
      </tbody></table></div>
      <div className={styles.pagination}><span>{invoiceResult.count ?? 0} cobranças · página {page}</span><div>{page>1 && <Link href={href({page:String(page-1)})}>Anterior</Link>}{(invoiceResult.count ?? 0)>page*pageSize && <Link href={href({page:String(page+1)})}>Próxima</Link>}</div></div>
      {detailInvoice && <div className={styles.note}>
        <h3>{detailInvoice.description}</h3><p>{detailInvoice.payer_name} · CPF/CNPJ: {detailInvoice.payer_document || 'Não informado'} · E-mail: {detailInvoice.payer_email || 'Não informado'} · Telefone: {detailInvoice.payer_phone || 'Não informado'}</p>
        <p>Nosso número: {detailInvoice.bank_identifier || 'Ainda não emitido'} · Última consulta: {detailInvoice.last_checked_at?date(detailInvoice.last_checked_at):'Ainda não consultado'} · Envio confirmado: {detailInvoice.sent_at?date(detailInvoice.sent_at):'Nenhum'}</p>
        <p>Remessa CNAB 240 homologada pelo Sicredi. Emissão, envio e conciliação ainda indisponíveis neste painel.</p>
        {detailInvoice.service_id && <p><Link className={styles.name} href={`/plataforma/cobranca/servicos?company=${detailInvoice.company_id}&detail=${detailInvoice.service_id}`}>Ver serviço e todas as parcelas</Link></p>}
        {detailInvoice.status==='draft' && !detailInvoice.service_id && <form action={cancelBillingDraft}><input type="hidden" name="invoice_id" value={detailInvoice.id}/><PlatformSubmitButton pendingLabel="Cancelando...">Cancelar cobrança preparada</PlatformSubmitButton></form>}
        <h4>Últimos 20 eventos</h4>{eventResult.error?<p>Histórico indisponível.</p>:<ul>{eventResult.data?.map(event=><li key={event.id}>{date(event.created_at)} · {event.action==='prepared'?'Cobrança preparada':'Cobrança atualizada'} · {money(event.details.amount)} · {billingStatus({status:event.details.status,due_date:event.details.due_date,amount:event.details.amount,paid_amount:event.details.paid_amount},today)}</li>)}</ul>}
      </div>}
    </section>
    <div className={styles.grid}>
      <section className={styles.card}><div className={styles.cardHeader}><span>02 · Cliente</span><h2>Cadastro de cobrança</h2><p>Selecione a construtora no filtro acima para editar seu cadastro e plano.</p></div>
        {!selectedCompany && <p className={styles.note}>Selecione uma construtora para abrir seu cadastro de cobrança.</p>}
        {selectedCompany && <form key={selectedCompany.company_id} className={styles.form} action={saveBillingClient}>
          <input type="hidden" name="company_id" value={selectedCompany.company_id}/><input type="hidden" name="month" value={month}/>
          <label>Construtora<input value={selectedCompany.company_name} readOnly/></label>
          <label>Nome / razão social do pagador<input name="name" defaultValue={client?.name ?? selectedCompany.company_name} maxLength={150} required/></label>
          <label>CPF / CNPJ<input name="document" defaultValue={client?.document ?? ''} maxLength={18}/></label>
          <div className={styles.formRow}><label>E-mail de cobrança<input name="email" type="email" defaultValue={client?.email ?? ''} maxLength={254}/></label><label>WhatsApp com DDD<input name="phone" defaultValue={client?.phone ?? ''} maxLength={20}/></label></div>
          <label>Plano / serviço<input name="plan" defaultValue={client?.plan ?? ''} maxLength={100} placeholder="Ex.: Elos OS PRO"/></label>
          <div className={styles.formRow}><label>Mensalidade (R$)<input name="monthly_amount" type="number" step="0.01" min="0" defaultValue={client?.monthly_amount ?? 0} required/></label><label>Dia de vencimento<input name="due_day" type="number" min="1" max="28" defaultValue={client?.due_day ?? 10} required/></label></div>
          <label className={styles.checkLabel}><input type="checkbox" name="active" defaultChecked={client?.active ?? true}/> Cliente ativo para cobrança</label>
          <PlatformSubmitButton pendingLabel="Salvando..." disabled={Boolean(failed)}>Salvar cliente</PlatformSubmitButton>
        </form>}
      </section>
      <section className={styles.card}><div className={styles.cardHeader}><span>03 · Nova cobrança</span><h2>Preparar mensalidade</h2><p>Mensalidades usam a competência para evitar duplicidade. Nenhum boleto ou mensagem é enviado ao preparar.</p></div>
        {client?.active ? <form key={`${client.company_id}-${month}`} className={styles.form} action={prepareBillingInvoice}>
          <input type="hidden" name="request_id" value={randomUUID()}/><input type="hidden" name="company_id" value={client.company_id}/>
          <label>Cliente<input value={client.name} readOnly/></label>
          <input name="kind" type="hidden" value="monthly"/>
          <label>Descrição<input name="description" defaultValue={client.plan || 'Mensalidade Elos OS'} maxLength={200} required/></label>
          <div className={styles.formRow}><label>Competência<input name="period" type="month" defaultValue={month} required/></label><label>Valor (R$)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={client.monthly_amount || ''} required/></label></div>
          <label>Vencimento<input name="due_date" type="date" defaultValue={`${month}-${String(client.due_day).padStart(2,'0')}`} required/></label>
          <PlatformSubmitButton pendingLabel="Preparando..." disabled={Boolean(failed)}>Preparar cobrança</PlatformSubmitButton>
        </form> : <p className={styles.note}>Salve o cadastro do cliente com a opção ativo para preparar sua cobrança.</p>}
        <p className={styles.note}>Para contratar uma implantação, orçamento, cronograma ou outro serviço, <Link href={`/plataforma/cobranca/servicos${company?`?company=${company}`:""}`}>abra Implantações e serviços</Link>. Você pode definir pagamento à vista ou parcelado.</p>
      </section>
    </div>
  </AppShell>;
}
