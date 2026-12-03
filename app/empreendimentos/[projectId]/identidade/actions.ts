"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCompanyPermission } from "@/lib/workspace";
import { normalizeLogo } from "@/lib/branding/logo.mjs";

export async function saveProjectLogo(form:FormData) {
  const {supabase,companyId}=await requireCompanyPermission("projects.manage");
  const projectId=String(form.get("project_id")??"");
  if(!/^[0-9a-f-]{36}$/i.test(projectId)||String(form.get("company_id")??"")!==companyId)redirect("/empreendimentos?error=Empreendimento%20inválido");
  const path=`/empreendimentos/${projectId}/identidade`;
  const back=(message:string,type:"error"|"success"="error")=>`${path}?${new URLSearchParams({[type]:message})}`;
  const project=await supabase.from("projects").select("id").eq("company_id",companyId).eq("id",projectId).maybeSingle();
  if(!project.data||project.error)redirect("/empreendimentos?error=Empreendimento%20não%20localizado");
  let logo:string|null|undefined;
  try{logo=await normalizeLogo(form.get("logo_image"));if(logo===undefined&&form.get("remove_logo")==="true")logo=null;}catch(error){redirect(back(error instanceof Error?error.message:"Logo inválida."));}
  if(logo===undefined)redirect(back("Selecione uma logo ou marque a opção para remover a atual."));
  const result=await supabase.from("projects").update({report_logo_png:logo,updated_at:new Date().toISOString()}).eq("company_id",companyId).eq("id",projectId).select("id").maybeSingle();
  if(result.error||!result.data)redirect(back("Não foi possível salvar a logo. Verifique sua permissão e a atualização do sistema."));
  revalidatePath("/","layout");
  redirect(back("Logo do empreendimento atualizada.","success"));
}
