import { logoDataUrl } from "@/lib/branding/logo.mjs";
import type { resolveActiveWorkspace } from "@/lib/workspace";

type Workspace = Awaited<ReturnType<typeof resolveActiveWorkspace>>;

/** Explicit company and optional actual report project; never infer a project from a fallback selector. */
export async function ReportBranding({supabase,companyId,projectId,companyName,projectName,printOnly=true}:{
  supabase:Workspace["supabase"];companyId:string;projectId:string|null;companyName:string;projectName?:string|null;printOnly?:boolean;
}) {
  const [company,project]=await Promise.all([
    supabase.from("companies").select("name,report_logo_png").eq("id",companyId).maybeSingle(),
    projectId?supabase.from("projects").select("name,report_logo_png").eq("company_id",companyId).eq("id",projectId).maybeSingle():Promise.resolve({data:null,error:null}),
  ]);
  const companyLogo=logoDataUrl(company.data?.report_logo_png);
  const projectLogo=logoDataUrl(project.data?.report_logo_png);
  const name=company.data?.name??companyName;
  // Do not display a logo from another work or silently choose the first project.
  const workName=projectId?(project.data?.name??projectName??null):null;
  if(!companyLogo&&!projectLogo)return null;
  return <div className={`report-branding${printOnly?" report-branding-print":""}`} aria-label="Identidade visual do relatório">
    <div className="report-branding-entity">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {companyLogo?<img src={companyLogo} alt={`Logo ${name}`}/>:<strong>{name}</strong>}
    </div>
    {workName?<div className="report-branding-entity report-branding-project">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {projectLogo?<img src={projectLogo} alt={`Logo ${workName}`}/>:<span>{workName}</span>}
    </div>:null}
  </div>;
}
