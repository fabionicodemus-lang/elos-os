"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ElosIaClientAction } from "./elos-ia-action-card";

type Preview = {
  neededDate?: string; notes?: string; number?: string;
  centers: { id:string; code:string; description:string }[];
  items: { requested:string; description:string; quantity:number; unit:string; code:string|null;
    notes:string; choices:string[]; serviceId:string|null; suggested:boolean }[];
};

export function MaterialRequestCard({action,onChange}:{action:ElosIaClientAction;onChange?:(next:ElosIaClientAction)=>void}) {
  const router=useRouter();
  const [current,setCurrent]=useState(action);
  const preview=current.preview as Preview;
  const [date,setDate]=useState(preview.neededDate??"");
  const [services,setServices]=useState(()=>preview.items?.map(item=>item.serviceId??"")??[]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  if(!Array.isArray(preview.items)||!Array.isArray(preview.centers)) return <p>Prévia indisponível. Refaça a solicitação.</p>;
  const pending=current.status==="pending_review";
  const saved=current.status==="executed";
  const newCount=preview.items.filter(i=>!i.code).length;
  const ready=date && services.every(Boolean) && current.canExecute;

  async function decide(decision:"execute"|"reject") {
    if(busy)return;
    setBusy(true);setError("");
    try {
      const response=await fetch("/api/elos-ia/actions/"+current.id,{method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({decision,review:{neededDate:date,services,createInputs:newCount>0}})});
      const body=await response.json();
      if(!response.ok||!body.ok)throw new Error(body.error||"Não foi possível concluir a solicitação.");
      const receipt=body.result;
      const next={...current,status:body.status,preview:receipt?{...preview,number:receipt.number,neededDate:receipt.neededDate,
        items:preview.items.map((item,index)=>({...item,serviceId:receipt.services[index]}))}:current.preview};
      setCurrent(next);onChange?.(next);
      if(receipt){setServices(receipt.services);setDate(receipt.neededDate);router.refresh();}
    }catch(err){setError(err instanceof Error?err.message:"Confira a conexão e tente novamente.");}
    finally{setBusy(false);}
  }

  return <section className={"elos-ia-action "+current.status}>
    <header><div><span>{saved?preview.number+" · Enviada para aprovação":pending?"Conferir solicitação":"Solicitação descartada"}</span>
      <h3>{current.title}</h3><p>{current.summary}</p></div></header>
    <div className="elos-ia-action-body ia-material">
      <label>Data de necessidade<input type="date" value={date} disabled={!pending||busy} onChange={e=>setDate(e.target.value)}/></label>
      {preview.notes?<p>{preview.notes}</p>:null}
      {preview.items.map((item,index)=><div key={index}>
        <strong>{item.quantity.toLocaleString("pt-BR",{maximumFractionDigits:6})} {item.unit} · {item.description}</strong>
        <small>{item.code||(saved?"Insumo vinculado":"Novo insumo")}{item.requested!==item.description?" · "+item.requested:""}</small>
        {item.notes?<p>{item.notes}</p>:null}
        <label>{pending&&item.suggested?"Serviço sugerido · confira":"Serviço"}
          <select value={services[index]} disabled={!pending||busy} onChange={e=>setServices(services.map((id,k)=>k===index?e.target.value:id))}>
            <option value="">Selecione o serviço</option>
            {preview.centers.filter(c=>item.choices.includes(c.id)).map(c=><option key={c.id} value={c.id}>{c.description} · {c.code}</option>)}
          </select>
        </label>
      </div>)}
    </div>
    {error?<div className="elos-ia-action-alert" role="alert">{error}</div>:null}
    {pending?<footer>
      <button className="elos-button primary" type="button" disabled={!ready||busy} onClick={()=>void decide("execute")}>
        {busy?"Aguarde…":newCount?"Cadastrar insumos e solicitar":"Enviar para aprovação"}</button>
      <button className="elos-button" type="button" disabled={busy} onClick={()=>void decide("reject")}>Descartar</button>
      <small>{!current.canExecute?"Você não tem permissão para criar esta solicitação.":!date?"Informe a data de necessidade.":!services.every(Boolean)?"Escolha o serviço de cada item.":"A aprovação e a compra são etapas separadas."}</small>
    </footer>:null}
    {saved?<footer><Link className="elos-button" prefetch={false} href={"/execucao/solicitacoes-materiais?q="+encodeURIComponent(preview.number??"")}>Abrir {preview.number}</Link></footer>:null}
  </section>;
}
