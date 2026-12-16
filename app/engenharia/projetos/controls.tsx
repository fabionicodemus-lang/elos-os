import type { ReactNode } from "react";
import Link from "next/link";
import { external, path, provider } from "./common";
import { saveDrawing } from "./actions";

export type Scope = {company:string;project:string};
export function Form({scope,op,fields={},children}:{scope:Scope;op:string;fields?:Record<string,string>;children:ReactNode}){
  return <form action={saveDrawing}>
    {Object.entries({...scope,op,...fields}).map(([name,value])=><input type="hidden" name={name} value={value} key={name}/>)}
    {children}
  </form>;
}
export function FileLink({href,label,primary=false}:{href:string|null;label?:string;primary?:boolean}){
  const url=href && external(href);
  if(!url) return null;
  return <a href={url.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
    className={primary?"elos-button primary":"ed-link"} title={url.hostname}>{label || "Abrir"} · {provider(url.hostname)} ↗</a>;
}
export function urlFor(values:Record<string,string|number|undefined>){
  const search=new URLSearchParams();
  for(const [key,value] of Object.entries(values)) if(value) search.set(key,String(value));
  return path+"?"+search.toString();
}
export function Pages({page,more,make}:{page:number;more:boolean;make:(n:number)=>string}){
  return page>1||more?<nav className="ed-tools ed-pages">
    {page>1&&<Link href={make(page-1)}>← Anterior</Link>}<span>Página {page}</span>
    {more&&<Link href={make(page+1)}>Próxima →</Link>}
  </nav>:null;
}
export const dateBR=(date:string|null)=>date ? date.slice(0,10).split("-").reverse().join("/") : "—";
export const timeBR=(date:string|null)=>date ? new Intl.DateTimeFormat("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"}).format(new Date(date)):"—";
export const names:Record<string,string>={pending:"Em análise",approved:"Liberada",returned:"Devolvida",superseded:"Substituída"};
export function Badge({state}:{state:string|null}){
  return <span className={"ed-status "+(state || "")}>{state?names[state]:"A emitir"}</span>;
}
