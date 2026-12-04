'use client';
import {useActionState,useState} from 'react';
import {normalizeBudgetDraft,budgetDraftIssues,budgetItemUnitCost,type BudgetDraft,type BudgetRow} from '@/lib/elos-ia/budget-draft.mjs';
import {saveNativeBudget} from './actions';
const money=(v:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v);
const numeric=(v:string)=>v===''?null:Number(v);
export function BudgetForm({initial,projectId,requestId,proposalId}:{initial:BudgetDraft;projectId:string;requestId:string;proposalId?:string}){
 const [data,setData]=useState(initial);const [state,save,pending]=useActionState(saveNativeBudget,{error:null as string|null});
 const [accepted,setAccepted]=useState(false);
 function update(patch:Partial<BudgetDraft>){setData(old=>({...old,...patch}));setAccepted(false);}
 function row(index:number,patch:Partial<BudgetRow>){update({items:data.items.map((r,i)=>i===index?{...r,...patch}:r)});}
 const issues=budgetDraftIssues(data);const direct=data.items.reduce((sum,r)=>sum+Number(r.quantity??0)*Number(budgetItemUnitCost(r)??0),0);
 return <form action={save} className="native-budget-form">
   <input type="hidden" name="project_id" value={projectId}/><input type="hidden" name="request_id" value={requestId}/><input type="hidden" name="proposal_id" value={proposalId??''}/><input type="hidden" name="payload" value={JSON.stringify(data)}/>
   <section className="native-budget-section"><h2>Dados da revisão</h2>{proposalId?<p>Os campos abaixo foram preenchidos com o documento. Complete os campos vazios e confira grupos, quantidades e custos antes de salvar.</p>:null}
     <div className="native-budget-grid">{(['code','version','name'] as const).map((k,i)=><label key={k}>{['Código','Revisão','Nome da revisão'][i]}<input required value={data[k]} onChange={e=>update({[k]:e.target.value})}/></label>)}
       <label>Data-base<input type="date" value={data.reference_date} onChange={e=>update({reference_date:e.target.value})}/></label>
       <label>Área construída (m²)<input type="number" min="0" step="0.0001" value={data.area_m2??''} onChange={e=>update({area_m2:numeric(e.target.value)})}/></label>
       <label>BDI (%)<input type="number" min="0" step="0.0001" value={data.bdi_percentage??''} onChange={e=>update({bdi_percentage:numeric(e.target.value)})}/></label>
     </div><label>Premissas e observações<textarea rows={3} value={data.notes} onChange={e=>update({notes:e.target.value})}/></label>
   </section>
   <section className="native-budget-section"><h2>Grupos e etapas</h2>{data.groups.map((g,i)=><div className="native-budget-grid" key={i}>
     <label>Código<input required value={g.code} onChange={e=>update({groups:data.groups.map((r,j)=>i===j?{...r,code:e.target.value}:r)})}/></label>
     <label>Nome<input required value={g.name} onChange={e=>update({groups:data.groups.map((r,j)=>i===j?{...r,name:e.target.value}:r)})}/></label>
     <label>Grupo superior<select value={g.parent_code} onChange={e=>update({groups:data.groups.map((r,j)=>i===j?{...r,parent_code:e.target.value}:r)})}><option value="">Sem grupo superior</option>{data.groups.filter((_,j)=>j!==i).map((r,j)=><option key={j} value={r.code}>{r.code} · {r.name}</option>)}</select></label>
     <label>Observações<input value={g.notes} onChange={e=>update({groups:data.groups.map((r,j)=>i===j?{...r,notes:e.target.value}:r)})}/></label>
     <button className="elos-button" type="button" onClick={()=>update({groups:data.groups.filter((_,j)=>j!==i)})}>Remover grupo</button>
   </div>)}<button type="button" className="elos-button" onClick={()=>update({groups:[...data.groups,{code:'',name:'',parent_code:'',notes:''}]})}>Adicionar grupo</button></section>
   <section className="native-budget-section"><h2>Serviços e quantidades · {data.items.length} itens</h2><p>Custos sem divisão por material e mão de obra ficam em “Outros”, identificados como custo sem composição. Confira a classificação. Totais de grupos não devem ser cadastrados como serviços.</p>
     {data.items.map((r,i)=><details className="native-budget-item" open={data.items.length<=15||issues.errors.some(e=>e.startsWith(`Item ${i+1} (`))} key={i}>
       <summary><strong>{r.code||i+1} · {r.description||'Novo serviço'}</strong><span>{r.quantity==null||budgetItemUnitCost(r)==null?'Pendente':money(r.quantity*budgetItemUnitCost(r)!)}</span></summary>
       {r.source?<p>Origem: {r.source}</p>:null}<div className="native-budget-grid">
         <label>Código<input value={r.code} onChange={e=>row(i,{code:e.target.value})}/></label>
         <label className="native-budget-wide">Serviço<input required value={r.description} onChange={e=>row(i,{description:e.target.value})}/></label>
         <label>Grupo<select value={r.group_code} onChange={e=>row(i,{group_code:e.target.value})}><option value="">Sem grupo</option>{data.groups.map((g,j)=><option key={j} value={g.code}>{g.code} · {g.name}</option>)}</select></label>
         <label>Unidade<input required value={r.unit} onChange={e=>row(i,{unit:e.target.value})}/></label>
         <label>Quantidade<input required type="number" min="0" step="0.000001" value={r.quantity??''} onChange={e=>row(i,{quantity:numeric(e.target.value)})}/></label>
         {([['material_unit_cost','Material / un.'],['labor_unit_cost','Mão de obra / un.'],['equipment_unit_cost','Equipamentos / un.'],['other_unit_cost','Outros / un.'],['unit_price','Custo unitário total no documento'],['document_total','Total no documento']] as const).map(([k,label])=><label key={k}>{label}<input type="number" min="0" step="0.000001" value={r[k]??''} onChange={e=>row(i,{[k]:numeric(e.target.value)})}/></label>)}
       </div><label>Observações<textarea value={r.notes} onChange={e=>row(i,{notes:e.target.value})}/></label><button className="elos-button" type="button" onClick={()=>update({items:data.items.filter((_,j)=>i!==j)})}>Remover item</button>
     </details>)}<button type="button" className="elos-button" onClick={()=>update({items:[...data.items,normalizeBudgetDraft({items:[{}]}).items[0]]})}>Adicionar serviço</button>
   </section>
   {issues.errors.length?<div className="auth-message"><strong>Pendências</strong><ul>{issues.errors.map((e,i)=><li key={i}>{e}</li>)}</ul></div>:null}
   {issues.warnings.length?<div className="auth-message"><strong>Divergências</strong><ul>{issues.warnings.map((e,i)=><li key={i}>{e}</li>)}</ul><label><input type="checkbox" name="accept_differences" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>Conferi as diferenças; salvar com as quantidades e custos preenchidos.</label></div>:null}
   {state.error?<p className="auth-message error" role="alert">{state.error}</p>:null}
   <footer className="native-budget-footer"><div><span>{issues.errors.length?'Subtotal preenchido':'Custo direto'}</span><strong>{money(direct)}</strong><small>Com BDI: {money(direct*(1+Number(data.bdi_percentage??0)/100))}</small></div><p>A revisão será salva em rascunho. A aprovação como orçamento base é feita depois, na revisão.</p><button className="elos-button primary" disabled={pending||issues.errors.length>0||(issues.warnings.length>0&&!accepted)} type="submit">{pending?'Salvando…':'Salvar revisão em rascunho'}</button></footer>
 </form>;
}
