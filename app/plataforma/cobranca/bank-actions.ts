"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireBillingOwner } from "@/lib/platform-admin";
import { createAuthAdminClient } from "@/lib/supabase/admin";
import { codes, fileName, makeTicket, parseReturn, remittance, type Ticket } from "@/lib/platform-billing-sicredi";
import { bankSession, verifiedMovement } from "@/lib/platform-billing-online";

const validId=(id:string)=>/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id);
const path="/plataforma/cobranca";
function done(form:FormData,message:string,failed=false,batch?:string): never {
  revalidatePath(path);
  revalidatePath(path+"/servicos");
  const params=new URLSearchParams({[failed?"error":"success"]:message});
  for (const key of ["company","detail","month"]) {
    const value=String(form.get(key)??"");
    if(key==="month"?/^\d{4}-\d{2}$/.test(value):validId(value)) params.set(key,value);
  }
  if(batch) params.set("batch",batch);
  redirect(path+"?"+params);
}
function clock() {
  const stamp=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(new Date());
  return {issued:stamp.slice(0,10),time:stamp.slice(-8).replace(/:/g,"")};
}
export async function issueBankBatch(form:FormData) {
  const {userId,supabase}=await requireBillingOwner();
  const company=String(form.get("company")??"");
  const ids=form.getAll("invoice").map(String);
  const api=form.get("channel")==="api";
  if(!validId(company)||!ids.length||ids.length>(api?1:25)||!ids.every(validId)||form.get("confirm")!=="on")
    done(form,"Selecione as cobranças de uma construtora e confirme os dados. Para a API, escolha uma por vez.",true);
  const db=createAuthAdminClient();
  const [cfg,client,invoices]=await Promise.all([
    db.from("platform_billing_sicredi").select("*").single(),
    supabase.from("platform_billing_clients").select("billing_address,document").eq("company_id",company).eq("active",true).single(),
    supabase.from("platform_billing_invoices").select("id,company_id,payer_name,payer_document,due_date,amount,description,updated_at")
      .eq("company_id",company).eq("status","draft").in("id",ids).order("due_date").order("id"),
  ]);
  if(!cfg.data) done(form,"Convênio da Elos indisponível.",true);
  if(!client.data?.billing_address) done(form,"Complete o endereço no cadastro de cobrança.",true);
  if(!invoices.data || invoices.data.length!==ids.length || invoices.data.some(i=>i.updated_at!==form.get("version_"+i.id) || i.payer_document!==client.data.document))
    done(form,"A seleção mudou ou o documento do pagador diverge. Recarregue e confira as cobranças.",true);
  const {issued,time}=clock(), c=cfg.data, address=client.data.billing_address;
  const sequence=c.last_file+1, daily=c.file_day===issued?c.daily+1:1;
  let tickets:Ticket[], body="", filename="";
  try {
    tickets=invoices.data.map((row,i)=>makeTicket(row,address,c.agreement,issued,c.last_number+i+1));
    if(!api) {
      filename=fileName(c.agreement.beneficiary,issued,daily);
      body=remittance(tickets,sequence,time);
    }
  } catch(e) {done(form,e instanceof Error?e.message:"Confira os dados das cobranças.",true);}
  let session;
  if(api) {
    try {
      session=await bankSession(c.agreement);
      if(await session.lookup(tickets[0])) throw new Error();
    } catch {done(form,"Não foi possível confirmar a disponibilidade do número no Sicredi. Nenhum registro solicitado.",true);}
  }
  const {data,error}=await db.rpc("platform_billing_bank",{p_actor:userId,p_action:api?"api":"cnab",
    p_data:{issued,company,address,last:c.last_number,sequence,daily,tickets,body,filename}});
  if(error || !data?.count) done(form,"Não foi possível confirmar a reserva. Atualize a lista antes de tentar novamente.",true);
  if(!api) done(form,"Remessa "+filename+" gerada. Baixe o arquivo e envie uma única vez ao Sicredi. Depois importe o retorno.",false,data.batch);
  const t=tickets[0];
  form.set("detail",t.id);
  try { await session!.register(t); }
  catch { done(form,"O registro ficou sem confirmação. O número está reservado. Use Consultar Sicredi antes de qualquer outra ação.",true); }
  return consultBank(form);
}
export async function consultBank(form:FormData) {
  const {supabase,userId}=await requireBillingOwner();
  const {data}=await supabase.from("platform_billing_invoices").select("bank_ticket").eq("id",String(form.get("detail")))
    .eq("bank_channel","api").in("status",["registering","registered","review"]).maybeSingle();
  if(!data?.bank_ticket) done(form,"Não há registro online disponível para consultar.",true);
  const t:Ticket=data.bank_ticket;
  let message="";
  try {
    const session=await bankSession(t.agreement);
    const movement=verifiedMovement(t,await session.lookup(t),codes(t),clock().issued);
    const result=await createAuthAdminClient().rpc("platform_billing_bank",{p_actor:userId,p_action:"lookup",p_data:[movement]});
    if(result.error) throw new Error();
    message="Consulta concluída. Confira a situação e o histórico da cobrança.";
  } catch {done(form,"Sem confirmação dos dados no Sicredi. O número continua reservado. Consulte novamente mais tarde.",true);}
  done(form,message);
}
export async function importBankReturn(form:FormData) {
  const {userId}=await requireBillingOwner();
  const db=createAuthAdminClient(), file=form.get("file");
  if(!(file instanceof File)||!file.size||file.size>900000) done(form,"Selecione um retorno CNAB 240 de até 900 KB.",true);
  const {data}=await db.from("platform_billing_sicredi").select("agreement").single();
  if(!data) done(form,"Convênio da Elos indisponível.",true);
  let events;
  try { events=parseReturn(new TextDecoder("latin1").decode(await file.arrayBuffer()),data.agreement); }
  catch(e) {done(form,e instanceof Error?e.message:"Confira o arquivo de retorno.",true);}
  const result=await db.rpc("platform_billing_bank",{p_actor:userId,p_action:"return",p_data:events});
  if(result.error||!result.data) done(form,"Falha ao conferir o retorno. Verifique o histórico antes de reimportar.",true);
  const {changed,skipped,unmatched,reviews}=result.data;
  done(form,"Retorno processado. "+changed+" mudança(s) de situação, "+reviews+" para conferência e "+skipped+" repetida(s). "+unmatched+" sem correspondência exata."+(unmatched?" Confira os títulos divergentes no Sicredi.":""),Boolean(reviews||unmatched));
}
