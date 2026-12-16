import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { resolveActiveWorkspace } from "@/lib/workspace";
import { createClient } from "@/lib/supabase/server";
import { selectWorkspace } from "@/app/dashboard/actions";
import { drawingKey,idPattern,path,rev,type Report } from "./common";
import { Form,FileLink,Pages,urlFor,dateBR,Badge } from "./controls";
import { DrawingDetail } from "./detail";
import "./drawings.css";

const messages:Record<string,string>={
  scope:"A obra mudou. Reabra o cadastro para continuar.",
  link:"Use um link HTTPS de compartilhamento sem credenciais temporárias.",
  denied:"Você não tem permissão para esta ação nesta obra.",
  recipient:"Selecione usuários ativos com acesso aos projetos da obra.",
  reason:"Explique o que o projetista precisa corrigir.",
  pending:"Esta prancha já tem uma revisão em análise.",
  reused_link:"Cada revisão precisa de um arquivo separado. Use um novo link.",
  stale:"A revisão mudou ou a ação já foi concluída. Confira o histórico.",
  duplicate:"Este código de prancha ou projeto já foi cadastrado na obra.",
  invalid:"Não foi possível salvar. Confira os campos, o projeto e os links."
};
const tabs:Record<string,string>={designs:"Projetos",sheets:"Pranchas",review:"Aprovações",open:"Pendências",released:"Liberadas",distribution:"Distribuição",inbox:"Meu recebimento"};
const numberOf=(v:string)=> Math.min(10000,Math.max(1,Math.floor(Number(v))||1));

export default async function Drawings({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const params=await searchParams;
  const read=(key:string)=>typeof params[key]==="string"?params[key]:"";
  const token=drawingKey(read("prancha"));
  if(params.prancha && !token) notFound();
  const [sheet,copy]=token.split(".");
  if(token){
    const client=await createClient();
    const {data}=await client.auth.getClaims();
    if(!data?.claims) redirect("/login?prancha="+token);
  }
  const ws=await resolveActiveWorkspace();
  const {companyId:c,projectId:p,supabase}=ws;
  if(sheet){
    const {data:target}=await supabase.rpc("drawing_location",{s:sheet});
    if(!target) notFound();
    if(target.company!==c||target.project!==p) return <AppShell activeGroup="engineering" activeItem="drawings" eyebrow="Engenharia" title="Conferir prancha">
      <section className="registry-toolbar">
        <h2>Esta prancha pertence a outra obra</h2>
        <form action={selectWorkspace}>
          <input type="hidden" name="company_id" value={target.company}/><input type="hidden" name="project_id" value={target.project}/>
          <input type="hidden" name="return_to" value={urlFor({prancha:token})}/>
          <button className="elos-button primary">Abrir em {target.name}</button>
        </form>
      </section>
    </AppShell>;
  }
  if(!p) return <AppShell activeGroup="engineering" activeItem="drawings" eyebrow="Engenharia" title="Projetos">
    <section className="registry-toolbar">Selecione uma obra no topo da tela para consultar seus projetos.</section>
  </AppShell>;
  const tab=Object.hasOwn(tabs,read("tab")) ? read("tab") : read("design") ? "sheets" : "designs";
  const design=idPattern.test(read("design")) ? read("design") : "";
  const page=numberOf(read("page")),dp=numberOf(read("dp")),rp=numberOf(read("rp"));
  const q=read("q").slice(0,100),person=read("person").slice(0,100);
  const {data,error}=await supabase.rpc("drawing_read",{c,p,filters:{sheet,copy,design,tab,page,q,person,rp,dp}});
  if(error?.message==="denied") redirect("/dashboard?error="+encodeURIComponent(messages.denied));
  if(error||!data) throw new Error("Não foi possível consultar os projetos desta obra.");
  const report=data as Report;
  const {stats,rows,manage,approve,design:group,inbox}=report;
  const scope={company:c,project:p};
  const errorText=Object.hasOwn(messages,read("error"))?messages[read("error")]:"";
  const listing=tab==="designs";
  const search={tab,design,q};
  return <AppShell activeGroup="engineering" activeItem="drawings" eyebrow="Engenharia"
    title={sheet?report.sheet.code+" · "+report.sheet.title:group?.name||"Projetos"}
    description={[ws.company.name,report.project,sheet?report.sheet.discipline:group?.discipline].filter(Boolean).join(" · ")}
    actions={sheet?<Link className="elos-button" href={urlFor({design:report.sheet.designId})}>← {report.sheet.design}</Link>:
      manage?<Link className="elos-button primary" href={urlFor(group?{design,create:"sheet"}:{tab:"designs",create:"design"})}>{group?"+ Nova prancha":"+ Novo projeto"}</Link>:undefined}>
    {errorText&&<div role="alert" className="auth-message error">{errorText}</div>}
    <div className="ed">
      {sheet?<DrawingDetail {...{report,scope,token,copy,page,rp,person}}/>:<>
        <section className="budget-kpi-grid">
          <article><span>Projetos da obra</span><strong>{stats.designs}</strong><small>{stats.total} pranchas cadastradas</small></article>
          <article className="preobra-kpi-ok"><span>Liberadas para obra</span><strong>{stats.released}</strong><small>Com revisão vigente</small></article>
          <article className="preobra-kpi-warn"><span>Em análise</span><strong>{stats.review}</strong><small>Revisões aguardando decisão</small></article>
          <article className="preobra-kpi-bad"><span>Prazo vencido</span><strong>{stats.late}</strong><small>Sem liberação até a data prevista</small></article>
        </section>
        <nav className="ed-tabs" aria-label="Controle de projetos">
          {Object.entries(tabs).filter(([key])=>key!=="distribution"||manage||approve).map(([key,name])=>
            <Link key={key} href={urlFor({tab:key})} aria-current={key===tab?"page":undefined}>{name}{key==="inbox"&&inbox>0?" ("+inbox+")":""}</Link>)}
        </nav>
        {inbox>0 && tab!=="inbox"&&<Link className="ed-notice" href={urlFor({tab:"inbox"})}>Há {inbox} entrega(s) para confirmar. Conferir revisões →</Link>}
        {manage && read("create")==="design"&&<details className="registry-create" open>
          <summary>Novo projeto de engenharia</summary>
          <Form scope={scope} op="design">
            <div className="registry-form-grid">
              <label>Nome do projeto<input name="name" placeholder="Ex. Estrutura da torre" required minLength={2} maxLength={120}/></label>
              <label>Disciplina<input name="discipline" list="disciplines" placeholder="Selecione ou digite" required minLength={2} maxLength={80}/></label>
              <datalist id="disciplines">{["Arquitetônico","Estrutural","Hidrossanitário","Elétrico","Preventivo","Climatização","Interiores","Paisagismo","Impermeabilização","Fundações"].map(d=><option key={d}>{d}</option>)}</datalist>
              <label>Projetista ou escritório<input name="designer" required minLength={2} maxLength={120}/></label>
              <label className="registry-wide">Pasta externa do projeto (opcional)<input name="folder" type="url" placeholder="https://" maxLength={2048}/></label>
            </div>
            <p>Use a pasta da construtora no Google Drive, OneDrive, SharePoint, Dropbox ou outra nuvem. A permissão para abrir os arquivos continua no provedor.</p>
            <div className="ed-tools"><button className="elos-button primary">Criar projeto</button><Link href={path}>Cancelar</Link></div>
          </Form>
        </details>}
        {group&&<div className="ed-tools"><Link href={path}>← Todos os projetos</Link><span>Projetista · {group.designer}</span><FileLink href={group.folder} label="Abrir pasta"/></div>}
        {group && manage && read("create")==="sheet"&&<details className="registry-create" open>
          <summary>Nova prancha em {group.name}</summary>
          <Form scope={scope} op="sheet" fields={{design}}>
            <div className="registry-form-grid">
              <label>Código único na obra<input name="code" required placeholder="EST-015" maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9._&#92;/&#92;-]*"/></label>
              <label>Título<input name="title" required placeholder="Forma da laje do 12º pavimento" minLength={2} maxLength={180}/></label>
              <label>Liberação prevista<input name="due" type="date"/></label>
            </div>
            <button className="elos-button primary">Cadastrar prancha</button>
          </Form>
        </details>}
        {listing && stats.disciplines.length>0&&<details className="registry-create ed-summary">
          <summary>Avanço por disciplina</summary>
          <div className="ed-grid">{stats.disciplines.slice(0,25).map(item=><div key={item.discipline}>
            <strong>{item.discipline}</strong><progress value={item.released} max={item.total||1}/>
            <small>{item.released} de {item.total} liberadas · {item.review} em análise</small>
          </div>)}</div>
          <Pages page={dp} more={stats.disciplines.length>25} make={n=>urlFor({...search,dp:n})}/>
        </details>}
        <section className="registry-table-panel">
          <div className="ed-head"><h2>{tabs[tab]}</h2>
            <form className="ed-tools" action={path}>
              <input type="hidden" name="tab" value={tab}/><input type="hidden" name="design" value={design}/>
              <input type="search" name="q" aria-label="Buscar projetos" placeholder="Projeto, disciplina ou projetista" defaultValue={q} maxLength={100}/>
              <button className="elos-button">Buscar</button>{q&&<Link href={urlFor({tab,design})}>Limpar</Link>}
            </form>
          </div>
          {rows.length===0?<div className="ed-empty">
            <h3>{!stats.designs?"Cadastre o primeiro projeto da obra":group&&!q?"Este projeto ainda não tem pranchas":"Nenhum resultado para esta seleção"}</h3>
            {!stats.designs&&<p>Organize pranchas por disciplina e projetista. Os arquivos ficam na nuvem da construtora.</p>}
            {manage && (!stats.designs||group) && !read("create") &&<Link className="elos-button primary" href={urlFor(group?{design,create:"sheet"}:{create:"design"})}>{group?"Cadastrar prancha":"Criar projeto"}</Link>}
          </div>:<div className="registry-table-wrap"><table className="registry-table">
            <thead><tr>{(listing?["Projeto","Disciplina","Projetista","Liberadas","Pasta",""]:["Prancha","Projeto","Prazo","Vigente","Última emissão",""]).map(label=><th key={label}>{label}</th>)}</tr></thead>
            <tbody>{rows.slice(0,25).map(r=>listing?<tr key={r.id}>
              <td><Link href={urlFor({design:r.id})}>{r.name}</Link></td><td>{r.discipline}</td><td>{r.designer}</td>
              <td>{r.released} de {r.total}</td><td>{r.folder?<FileLink href={r.folder} label="Pasta"/>:"—"}</td>
              <td><Link className="elos-button" href={urlFor({design:r.id})}>Ver pranchas →</Link></td>
            </tr>:<tr key={r.id}>
              <td><Link href={urlFor({prancha:r.id})}>{r.code}</Link><small>{r.title}</small></td>
              <td>{r.name}<small>{r.discipline} · {r.designer}</small></td><td>{dateBR(r.due)}</td>
              <td>{r.seq!==null?<FileLink href={r.link} label={rev(r.seq)}/>:"Sem liberação"}</td>
              <td>{r.latest!==null&&rev(r.latest)+" "}<Badge state={r.state}/>{r.must_ack?<small>Confirme o recebimento</small>:tab==="distribution"&&<small>{r.waiting?"Aguardando confirmação":"Ver distribuição"}</small>}</td>
              <td><Link className="elos-button" href={urlFor({prancha:r.id})}>Abrir prancha →</Link></td>
            </tr>)}</tbody>
          </table></div>}
          <Pages page={page} more={rows.length>25} make={n=>urlFor({...search,page:n})}/>
        </section>
      </>}
    </div>
  </AppShell>;
}
