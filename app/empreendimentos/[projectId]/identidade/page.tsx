import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { BrandingLogoField } from "@/components/branding-logo-field";
import { requireCompanyPermission } from "@/lib/workspace";
import { logoDataUrl } from "@/lib/branding/logo.mjs";
import { saveProjectLogo } from "./actions";

export default async function ProjectBrandingPage({params,searchParams}:{params:Promise<{projectId:string}>;searchParams:Promise<{error?:string;success?:string}>}){
  const {projectId}=await params;const messages=await searchParams;
  const {supabase,company,companyId,roleKey}=await requireCompanyPermission("projects.view");
  const [project,permission]=await Promise.all([
    supabase.from("projects").select("id,name,code,report_logo_png,updated_at").eq("company_id",companyId).eq("id",projectId).maybeSingle(),
    supabase.rpc("has_company_permission",{target_company_id:companyId,target_permission:"projects.manage"}),
  ]);
  if(!project.data&&!project.error)notFound();
  const row=project.data;const editable=!!row&&!project.error&&(roleKey==="owner"||roleKey==="admin"||permission.data===true);
  return <AppShell activeGroup="projects" activeItem="projects" eyebrow="Empreendimentos · Identidade visual" title={`Logo do empreendimento${row?` · ${row.name}`:""}`} description={company.name} actions={<Link className="elos-button" href="/empreendimentos">Voltar aos empreendimentos</Link>}>
    {messages.success?<div className="auth-message success workspace-message">{messages.success}</div>:null}{messages.error?<div className="auth-message error workspace-message">{messages.error}</div>:null}
    {project.error?<div className="auth-message error">Não foi possível carregar a identidade da obra.</div>:null}
    {row?<section className="registry-table-panel"><div className="section-heading"><div><span>Marca da obra</span><h2>{row.name}</h2></div></div><form className="branding-profile-form" action={saveProjectLogo}><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="project_id" value={row.id}/><BrandingLogoField key={row.updated_at??row.id} initialUrl={logoDataUrl(row.report_logo_png)} name="da obra" editable={editable}/><p className="branding-help">Esta imagem aparecerá junto à logo da construtora nos relatórios específicos deste empreendimento. Não altera a imagem de capa da obra.</p>{editable?<button type="submit" className="elos-button primary">Salvar logo</button>:<p className="branding-help">Somente usuários autorizados podem alterar a logo.</p>}</form></section>:null}
  </AppShell>;
}
