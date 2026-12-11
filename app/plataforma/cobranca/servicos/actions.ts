"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireBillingOwner } from "@/lib/platform-admin";
import { amountToCents, centsToAmount, BILLING_SERVICE_CATEGORIES, validateBillingInstallments } from "@/lib/platform-billing-services";
export type ServiceActionState = { error: string };
const field = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
export async function createBillingService(_state: ServiceActionState, form: FormData): Promise<ServiceActionState> {
  const { supabase } = await requireBillingOwner();
  let id: string;
  const company = field(form, "company_id");
  try {
    const name=field(form,"name"), category=field(form,"category"), project=field(form,"project_name"), total=field(form,"total");
    if (!name || name.length>160 || project.length>150 || !Object.hasOwn(BILLING_SERVICE_CATEGORIES,category)) return {error:"Confira o nome e o tipo do serviço."};
    const rows=validateBillingInstallments(total,JSON.parse(field(form,"installments")));
    const {data,error}=await supabase.rpc("platform_create_billing_service",{
      p_company_id:company,p_request_id:field(form,"request_id"),p_category:category,p_name:name,
      p_project_name:project,p_total:centsToAmount(amountToCents(total)),p_installments:rows,
    });
    if(error) return {error:error.code==='P0001'?error.message:"Não foi possível salvar o serviço. Confira o cliente ativo e tente novamente."};
    if(typeof data!=="string") return {error:"Não foi possível confirmar o cadastro do serviço."};
    id=data;
  } catch(error) {return {error:error instanceof SyntaxError?"Confira as parcelas antes de salvar.":error instanceof Error?error.message:"Falha ao salvar o serviço."};}
  revalidatePath("/plataforma/cobranca");
  revalidatePath("/plataforma/cobranca/servicos");
  redirect(`/plataforma/cobranca/servicos?${new URLSearchParams({company,detail:id,success:"Serviço cadastrado com todas as parcelas preparadas."})}`);
}
export async function cancelBillingService(form: FormData) {
  const {supabase}=await requireBillingOwner();
  const id=field(form,"service_id");
  const {error}=await supabase.rpc("platform_cancel_billing_service",{p_service_id:id});
  revalidatePath("/plataforma/cobranca");
  revalidatePath("/plataforma/cobranca/servicos");
  const message=error?(error.code==='P0001'?error.message:"Não foi possível cancelar o serviço."):"Serviço e parcelas preparadas cancelados.";
  const params=new URLSearchParams({[error?'error':'success']:message});
  if(/^[0-9a-f-]{36}$/i.test(id)) params.set('detail',id);
  redirect(`/plataforma/cobranca/servicos?${params}`);
}
