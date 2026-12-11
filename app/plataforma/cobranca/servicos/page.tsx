import Link from "next/link";
import { randomUUID } from "node:crypto";
import { AppShell } from "@/components/app-shell";
import { requireBillingOwner } from "@/lib/platform-admin";
import { BILLING_SERVICE_CATEGORIES } from "@/lib/platform-billing-services";
import { billingStatus } from "@/lib/platform-billing";
import { BillingServiceForm } from "./service-form";
import { cancelBillingService } from "./actions";
import { PlatformSubmitButton } from "../../ambientes/platform-submit-button";
import styles from "../../ambientes/platform-admin.module.css";
import serviceStyles from "./services.module.css";
const money=(v:unknown)=>Number(v ?? 0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const date=(v:string)=>v.slice(0,10).split('-').reverse().join('/');
const validId=(v?:string)=>v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)?v:undefined;
type Environment={company_id:string;company_name:string};
type Service={id:string;company_id:string;name:string;project_name:string;category:keyof typeof BILLING_SERVICE_CATEGORIES;client_name:string;total_amount:number;installment_count:number;received:number;balance:number;prepared_count:number;status:string};
export default async function BillingServicesPage({searchParams}:{searchParams:Promise<{company?:string;page?:string;detail?:string;success?:string;error?:string}>}) {
  const params=await searchParams;
  const {supabase}=await requireBillingOwner();
  const company=validId(params.company), detail=validId(params.detail);
  const page=Math.min(10000,Math.max(1,Math.floor(Number(params.page)||1))),size=25;
  let query=supabase.from('platform_billing_service_overview').select('*',{count:'exact'}).order('created_at',{ascending:false}).order('id').range((page-1)*size,page*size-1);
  if(company) query=query.eq('company_id',company);
  const [envResult,servicesResult,clientResult,detailResult]=await Promise.all([
    supabase.rpc('platform_list_environments'),query,
    company?supabase.from('platform_billing_clients').select('company_id,name,active').eq('company_id',company).maybeSingle():Promise.resolve({data:null,error:null}),
    detail?supabase.from('platform_billing_service_overview').select('*').eq('id',detail).maybeSingle():Promise.resolve({data:null,error:null}),
  ]);
  const environments=(envResult.data ?? []) as Environment[],services=(servicesResult.data ?? []) as Service[];
  const selected=detailResult.data as Service|null;
  const installments=selected?await supabase.from('platform_billing_invoices').select('id,amount,due_date,status,paid_amount,installment_number,company_id').eq('service_id',selected.id).order('installment_number').limit(120):{data:[],error:null};
  const failed=envResult.error || servicesResult.error || clientResult.error || detailResult.error;
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const href=(values:Record<string,string>)=>`/plataforma/cobranca/servicos?${new URLSearchParams({...(company?{company}:{}),...values})}`;
  return <AppShell activeGroup="system" activeItem="platform-billing" eyebrow="Cobrança Elos" title="Implantações e serviços" description="Cadastre cada serviço contratado e suas condições de pagamento. Todas as parcelas ficam reunidas no mesmo serviço."
    actions={<Link className="elos-button" href="/plataforma/cobranca">Voltar às cobranças</Link>}>
    {params.success && <p role="status" className={`${styles.message} ${styles.success}`}>{params.success}</p>}
    {params.error && <p role="alert" className={`${styles.message} ${styles.error}`}>{params.error}</p>}
    {failed && <p role="alert" className={`${styles.message} ${styles.error}`}>Não foi possível carregar os serviços. Tente novamente antes de cadastrar.</p>}
    <form method="get" className={styles.filter}>
      <label>Cliente / construtora<select name="company" defaultValue={company ?? ''}><option value="">Todos os clientes</option>{environments.map(c=><option key={c.company_id} value={c.company_id}>{c.company_name}</option>)}</select></label>
      <button type="submit">Selecionar cliente</button>
    </form>
    <section className={styles.card}>
      <div className={styles.cardHeader}><span>01 · Serviços contratados</span><h2>Implantações e serviços avulsos</h2><p>O saldo previsto inclui as parcelas preparadas que ainda aguardam emissão.</p></div>
      <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th>Cliente / serviço</th><th>Total</th><th>Parcelas</th><th>Recebido</th><th>Saldo previsto</th><th>Situação</th><th>Detalhes</th></tr></thead>
        <tbody>{services.map(row=><tr key={row.id} className={selected?.id===row.id?styles.selected:undefined}>
          <td><strong>{row.client_name}</strong>{row.name}<span className={styles.muted}>{BILLING_SERVICE_CATEGORIES[row.category]}{row.project_name?` · ${row.project_name}`:''}</span></td>
          <td>{money(row.total_amount)}</td><td>{row.installment_count}</td><td>{money(row.received)}</td><td>{money(row.balance)}</td>
          <td><span className={row.status==='cancelled'?styles.inactive:styles.active}>{row.status==='cancelled'?'Cancelado':'Ativo'}</span></td>
          <td><Link className={styles.name} href={href({page:String(page),detail:row.id})}>Ver parcelas</Link></td>
        </tr>)}{!services.length && <tr><td colSpan={7} className={styles.empty}>{failed?'Lista indisponível.':'Nenhum serviço cadastrado para este filtro.'}</td></tr>}</tbody>
      </table></div>
      <div className={styles.pagination}><span>{servicesResult.count ?? 0} serviços · página {page}</span><div>{page>1 && <Link href={href({page:String(page-1)})}>Anterior</Link>}{(servicesResult.count ?? 0)>page*size && <Link href={href({page:String(page+1)})}>Próxima</Link>}</div></div>
      {selected && <div className={serviceStyles.details}>
        <h3>{selected.name} · {selected.client_name}</h3><p>{selected.installment_count} parcela(s) · total {money(selected.total_amount)}</p>
        {installments.error?<p role="alert">Não foi possível consultar as parcelas.</p>:<div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>Parcela</th><th>Vencimento</th><th>Valor</th><th>Recebido</th><th>Situação</th><th>Cobrança</th></tr></thead><tbody>
          {installments.data?.map(row=><tr key={row.id}><td>{row.installment_number}/{selected.installment_count}</td><td>{date(row.due_date)}</td><td>{money(row.amount)}</td><td>{money(row.paid_amount)}</td><td>{billingStatus(row,today)}</td><td><Link className={styles.name} href={`/plataforma/cobranca?${new URLSearchParams({company:row.company_id,month:row.due_date.slice(0,7),detail:row.id})}`}>Abrir cobrança</Link></td></tr>)}
        </tbody></table></div>}
        {selected.status==='active' && Number(selected.prepared_count)===Number(selected.installment_count) && <details className={styles.note}>
          <summary>Cancelar este serviço e todas as parcelas preparadas</summary><p>O cancelamento mantém o histórico e retira as parcelas da previsão. Para corrigir as condições, cadastre novamente o serviço depois.</p>
          <form action={cancelBillingService}><input name="service_id" type="hidden" value={selected.id}/><PlatformSubmitButton pendingLabel="Cancelando...">Confirmar cancelamento do serviço</PlatformSubmitButton></form>
        </details>}
      </div>}
    </section>
    <section className={styles.card}>
      <div className={styles.cardHeader}><span>02 · Novo serviço</span><h2>Cadastrar implantação ou serviço</h2><p>Defina o valor total e confira as parcelas antes de salvar.</p></div>
      {!company?<p className={styles.note}>Selecione o cliente no filtro acima para cadastrar um serviço.</p>:!failed && clientResult.data?.active?<BillingServiceForm key={company} companyId={company} clientName={clientResult.data.name} requestId={randomUUID()} initialDate={today}/>:!failed?<p className={styles.note}>Ative ou complete o cadastro de cobrança deste cliente para continuar. <Link href={`/plataforma/cobranca?company=${company}`}>Abrir cadastro do cliente</Link></p>:null}
    </section>
  </AppShell>;
}
