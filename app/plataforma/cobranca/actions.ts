"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireBillingOwner } from "@/lib/platform-admin";
import { billingAmount, billingDate, billingPeriod } from "@/lib/platform-billing";

const field = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
function finish(message: string, error=false, company?:string, month?:string): never {
  revalidatePath("/plataforma/cobranca");
  const params=new URLSearchParams({[error?"error":"success"]:message});
  if(company && /^[0-9a-f-]{36}$/i.test(company)) params.set("company",company);
  if(month && /^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) params.set("month",month);
  redirect(`/plataforma/cobranca?${params}`);
}
export async function saveBillingClient(form: FormData) {
  const {supabase} = await requireBillingOwner();
  let message = "";
  try {
    const name=field(form,'name'), email=field(form,'email'), phone=field(form,'phone').replace(/\D/g,''), document=field(form,'document').replace(/\D/g,'');
    const dueDay=Number(field(form,'due_day'));
    if (!name || name.length>150 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || (document && !/^(\d{11}|\d{14})$/.test(document)) || (phone && !/^\d{10,15}$/.test(phone)) || !Number.isInteger(dueDay) || dueDay<1 || dueDay>28) throw new Error("Confira o nome, CPF/CNPJ, contato e dia de vencimento (1 a 28).");
    const companyId=field(form,'company_id');
    const {data:environments,error:environmentError}=await supabase.rpc('platform_list_environments');
    if(environmentError || !environments?.some((c:{company_id:string})=>c.company_id===companyId)) throw new Error('Construtora não encontrada.');
    const billing_address={street:field(form,'street'),district:field(form,'district'),zip:field(form,'zip').replace(/\D/g,''),city:field(form,'city'),state:field(form,'state').toUpperCase()};
    if(billing_address.street.length>40 || billing_address.district.length>15 || billing_address.city.length>15 || billing_address.state.length>2 || billing_address.zip.length>8) throw new Error('Confira o endereço de cobrança.');
    const payload={name,email,phone,document,billing_address,plan:field(form,'plan'),monthly_amount:billingAmount(field(form,'monthly_amount'),true),due_day:dueDay,active:form.get('active')==='on'};
    const {data:existing,error:lookupError}=await supabase.from('platform_billing_clients').select('company_id').eq('company_id',companyId).maybeSingle();
    if(lookupError) throw new Error('Não foi possível consultar o cadastro.');
    const {error}=existing ? await supabase.from('platform_billing_clients').update(payload).eq('company_id',companyId) : await supabase.from('platform_billing_clients').insert({...payload,company_id:companyId});
    if(error) throw new Error('Não foi possível salvar o cliente. Confira os dados.');
  } catch(error) { message=error instanceof Error ? error.message : 'Falha ao salvar cliente.'; }
  finish(message || 'Cliente de cobrança salvo.',Boolean(message),field(form,'company_id'),field(form,'month'));
}
export async function prepareBillingInvoice(form: FormData) {
  const {supabase}=await requireBillingOwner();
  let message='';
  try {
    const kind=field(form,'kind'),description=field(form,'description');
    if(kind!=='monthly' || !description || description.length>200) throw new Error('Confira o tipo e a descrição da cobrança.');
    const {error}=await supabase.from('platform_billing_invoices').insert({company_id:field(form,'company_id'),request_id:field(form,'request_id'),kind,description,period:billingPeriod(field(form,'period')),amount:billingAmount(field(form,'amount')),due_date:billingDate(field(form,'due_date'))});
    if(error?.code==='23505') throw new Error('Esta cobrança já foi preparada. Só é permitida uma mensalidade por cliente e competência.');
    if(error) throw new Error('Não foi possível preparar. Confirme que o cliente está ativo e os campos estão preenchidos.');
  } catch(error) {message=error instanceof Error ? error.message : 'Falha ao preparar cobrança.';}
  finish(message || 'Cobrança preparada. Selecione a cobrança para gerar a remessa.',Boolean(message),field(form,'company_id'),field(form,'due_date').slice(0,7));
}
export async function cancelBillingDraft(form: FormData) {
  const {supabase}=await requireBillingOwner();
  const {data,error}=await supabase.from('platform_billing_invoices').update({status:'cancelled'}).eq('id',field(form,'invoice_id')).eq('status','draft').is('service_id',null).select('id,company_id,due_date');
  finish(error || !data?.length ? 'Não foi possível cancelar: somente cobranças ainda não emitidas podem ser canceladas aqui.' : 'Cobrança preparada cancelada.',Boolean(error || !data?.length),data?.[0]?.company_id,data?.[0]?.due_date?.slice(0,7));
}
