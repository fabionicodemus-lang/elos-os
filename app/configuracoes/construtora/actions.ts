"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCompanyPermission } from "@/lib/workspace";
import { hasValidCnpj } from "@/lib/cnpj";
import { normalizeLogo } from "@/lib/branding/logo.mjs";

const path="/configuracoes/construtora";
const back=(message:string,type:"error"|"success"="error")=>`${path}?${new URLSearchParams({[type]:message})}`;
const text=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const optional=(form:FormData,key:string,max=200)=>{
  const value=text(form,key);if(value.length>max)throw Error(`Valor muito longo: ${key}.`);return value||null;
};

export async function saveCompanyProfile(form:FormData) {
  const {supabase,companyId}=await requireCompanyPermission("admin.company.manage");
  const current=await supabase.from("companies").select("id,document").eq("id",companyId).maybeSingle();
  if(current.error||!current.data)redirect(back("Não foi possível localizar a construtora ativa."));
  // A stale form from another company cannot edit the newly selected workspace.
  if(text(form,"company_id")!==companyId)redirect(back("A construtora ativa foi alterada. Abra o cadastro novamente."));
  let payload:Record<string,unknown>;
  try {
    const name=optional(form,"name",160);if(!name)throw Error("Informe o nome da construtora.");
    const document=optional(form,"document",30);
    if(document&&document!==current.data.document&&!hasValidCnpj(document))throw Error("Informe um CNPJ válido ou deixe em branco.");
    const email=optional(form,"contact_email",254);
    if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error("Informe um e-mail válido.");
    const state=optional(form,"state",2)?.toUpperCase()??null;
    if(state&&!/^[A-Z]{2}$/.test(state))throw Error("Informe a UF com duas letras.");
    const website=optional(form,"website",250);
    if(website){const url=new URL(website.startsWith("http")?website:`https://${website}`);if(!["https:","http:"].includes(url.protocol)||!url.hostname.includes(".")||url.username||url.password)throw Error("Informe um site válido.");}
    payload={name,document,legal_name:optional(form,"legal_name",200),contact_email:email,contact_phone:optional(form,"contact_phone",40),website,postal_code:optional(form,"postal_code",20),street:optional(form,"street"),address_number:optional(form,"address_number",30),complement:optional(form,"complement"),district:optional(form,"district"),city:optional(form,"city",100),state,updated_at:new Date().toISOString()};
    const logo=await normalizeLogo(form.get("logo_image"));
    if(logo!==undefined)payload.report_logo_png=logo;
    else if(text(form,"remove_logo")==="true")payload.report_logo_png=null;
  }catch(error){redirect(back(error instanceof Error?error.message:"Revise os dados da construtora."));}
  const saved=await supabase.from("companies").update(payload).eq("id",companyId).select("id").maybeSingle();
  if(saved.error||!saved.data)redirect(back("Não foi possível salvar os dados. Verifique sua permissão e a atualização do sistema."));
  revalidatePath("/","layout");
  redirect(back("Cadastro da construtora atualizado com sucesso.","success"));
}
