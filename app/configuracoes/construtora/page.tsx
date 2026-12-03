import { AppShell } from "@/components/app-shell";
import { BrandingLogoField } from "@/components/branding-logo-field";
import { resolveActiveWorkspace } from "@/lib/workspace";
import { logoDataUrl } from "@/lib/branding/logo.mjs";
import { saveCompanyProfile } from "./actions";

export default async function CompanyProfilePage({searchParams}:{searchParams:Promise<{success?:string;error?:string}>}){
  const messages=await searchParams;
  const {supabase,company,companyId,roleKey}=await resolveActiveWorkspace();
  const [profile,permission]=await Promise.all([
    supabase.from("companies").select("id,name,document,legal_name,contact_email,contact_phone,website,postal_code,street,address_number,complement,district,city,state,report_logo_png,updated_at").eq("id",companyId).maybeSingle(),
    supabase.rpc("has_company_permission",{target_company_id:companyId,target_permission:"admin.company.manage"}),
  ]);
  const editable=(roleKey==="owner"||roleKey==="admin"||permission.data===true)&&!profile.error;
  const row=profile.data;
  const field=(name:string,label:string,max=200,type="text")=><label key={name}>{label}<input name={name} type={type} defaultValue={String(row?.[name as keyof typeof row]??(name==="name"?company.name:""))} maxLength={max} required={name==="name"} readOnly={!editable}/></label>;
  return <AppShell activeGroup="system" activeItem="company-profile" eyebrow="Sistema · Identidade da empresa" title="Construtora / Incorporadora" description="Dados gerais e identidade visual para os relatórios do Elos OS." >
    {messages.success?<div className="auth-message success workspace-message">{messages.success}</div>:null}{messages.error?<div className="auth-message error workspace-message">{messages.error}</div>:null}
    {profile.error?<div className="auth-message error workspace-message">Cadastro indisponível. Aguarde a atualização do banco de dados.</div>:null}
    <section className="registry-table-panel"><div className="section-heading"><div><span>Cadastro institucional</span><h2>{company.name}</h2></div></div>
      <form action={saveCompanyProfile} className="branding-profile-form"><input type="hidden" name="company_id" value={companyId}/>
        <BrandingLogoField key={row?.updated_at??companyId} initialUrl={logoDataUrl(row?.report_logo_png)} name="da construtora" editable={editable}/>
        <div className="registry-form-grid">{field("name","Nome fantasia / nome de apresentação",160)}{field("legal_name","Razão social")}{field("document","CNPJ",30)}{field("contact_email","E-mail",254,"email")}{field("contact_phone","Telefone / WhatsApp",40)}{field("website","Site",250)}</div>
        <h3>Endereço da sede</h3><div className="registry-form-grid">{field("postal_code","CEP",20)}{field("street","Logradouro")}{field("address_number","Número",30)}{field("complement","Complemento")}{field("district","Bairro")}{field("city","Cidade",100)}{field("state","UF",2)}</div>
        <p className="branding-help">Estes dados são institucionais. O cadastro fiscal e bancário de cada SPE continua em Empreendimentos → Empresas / SPEs. A logo será utilizada em relatórios; cada empreendimento pode adicionar a sua própria logo.</p>
        {editable?<button className="elos-button primary" type="submit">Salvar cadastro</button>:<p className="branding-help">Somente usuários autorizados podem alterar o cadastro.</p>}
      </form>
    </section>
  </AppShell>;
}
