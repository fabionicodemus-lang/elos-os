"use client";
import { useActionState, useState } from 'react';
import Link from 'next/link';
import { studyFields,reportedFields,unitFields,areaFields,feasibilityImportWarnings,type FeasibilityImport,type ImportField,type ImportRow } from '@/lib/elos-ia/feasibility-import.mjs';
import { saveStudyEditor } from './study-editor-actions';
const groups: [string,string[]][] = [
 ['Dados do empreendimento',['name','code','city','state','project_type']],
 ['Terreno e viabilização',['land_cash_amount','iptu_amount','onerous_grant_amount','other_land_amount']],
 ['Custos da construção',['apartment_cost_m2','design_cost_m2','contingency_pct']],
 ['Custos da incorporação',['commission_pct','tax_regime','tax_rate_pct','marketing_amount','central_office_amount','financial_cost_amount']],
 ['Cronograma e retorno',['preconstruction_months','construction_start_date','construction_duration_months','discount_rate_annual_pct']],
 ['Vendas e recebimentos',['sales_start_offset_months','sales_velocity_units_month','entry_pct','during_construction_pct','keys_pct','post_keys_pct','post_keys_months']],
 ['CUB-base do estudo',['vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value','cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value']],
];
export function FeasibilityStudyEditor({initial,studyId,proposalId,revision,updatedAt,canEdit=true,sourceFile,existingStudy,entities=[],legalEntityId}: {
 initial:FeasibilityImport;studyId?:string;proposalId?:string;revision?:number;updatedAt?:string;canEdit?:boolean;sourceFile?:string|null;
 existingStudy?:{id:string;name:string;code:string|null};entities?:{id:string;legal_name:string;trade_name:string|null}[];legalEntityId?:string|null;
}) {
 const [data,setData]=useState(initial);
 const [entity,setEntity]=useState(legalEntityId??"");
 const [state,action,pending]=useActionState(saveStudyEditor,{error:null});
 const conflict=Boolean(!studyId&&existingStudy&&String(data.study.code??'').trim().toUpperCase()===String(existingStudy.code??'').trim().toUpperCase());
 const warnings=sourceFile?feasibilityImportWarnings(data):[];
 function fields(defs:ImportField[],row:ImportRow,change:(key:string,value:string|number|null)=>void){return defs.map(([key,label,type])=><label key={key}>{label}{['tax_regime','project_type'].includes(key)?<select value={row[key]??''} onChange={e=>change(key,e.target.value||null)}><option value="">Não informado</option>{(key==='tax_regime'?[['ret','RET'],['common','Regime comum']]:[['residential','Residencial'],['commercial','Comercial'],['mixed','Misto'],['land','Terreno'],['industrial','Industrial'],['other','Outro']]).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>:<input aria-label={label} type={type==='date'?'date':['number','integer'].includes(type)?'number':'text'} step={type==='integer'?'1':'any'} required={key==='name'&&row===data.study} placeholder="Não informado" value={row[key]??''} onChange={e=>change(key,e.target.value===''?null:['number','integer'].includes(type)?Number(e.target.value):e.target.value)}/>}</label>);}
 function collection(key:'unit_types'|'construction_areas',defs:ImportField[],title:string){return <section className="feasibility-card feasibility-section" id={key==='unit_types'?'produto':'areas'}><div className="feasibility-section-title"><div><span>Composição do estudo</span><h2>{title}</h2></div><p>{data[key].length} linha(s)</p></div>{data[key].map((row,i)=><div key={i} className="feasibility-editor-row"><div className="feasibility-form">{fields(defs,row,(field,value)=>setData({...data,[key]:data[key].map((r,j)=>i===j?{...r,[field]:value}:r)}))}</div>{canEdit?<button type="button" className="elos-button" onClick={()=>setData({...data,[key]:data[key].filter((_,j)=>j!==i)})}>Remover linha {i+1}</button>:null}</div>)}{!data[key].length?<p>Nenhuma linha informada.</p>:null}{canEdit?<button className="elos-button" type="button" disabled={data[key].length>=150} onClick={()=>setData({...data,[key]:[...data[key],{}]})}>Adicionar {key==='unit_types'?'tipologia':'área'}</button>:null}</section>;}
 return <form action={action}>
  <input type="hidden" name="study_id" value={studyId??''}/><input type="hidden" name="proposal_id" value={proposalId??''}/><input type="hidden" name="revision" value={revision??''}/><input type="hidden" name="updated_at" value={updatedAt??''}/><input type="hidden" name="payload" value={JSON.stringify(data)}/>
  {sourceFile?<div className="auth-message workspace-message"><strong>Campos preenchidos a partir de {sourceFile}</strong><p>Revise os valores no formulário abaixo. Campos não encontrados permanecem em branco. Nada será gravado até você salvar.</p></div>:null}
  {state.error?<div className="auth-message error" role="alert">{state.error}</div>:null}
  {conflict?<div className="auth-message warning"><p>Já existe o estudo {existingStudy?.name} com esse código. Confira o cadastro antes de criar outro.</p><Link className="elos-button" href={`/comercial/incorporacao/viabilidade/${existingStudy?.id}`}>Abrir estudo existente</Link></div>:null}
  <fieldset disabled={!canEdit||pending} className="feasibility-editor-fieldset">
  {groups.map(([title,keys],i)=><section key={title} className="feasibility-card feasibility-section" id={i===0?'premissas':i===5?'vendas':i===6?'cub':undefined}><div className="feasibility-section-title"><div><span>Premissas do estudo</span><h2>{title}</h2></div></div><div className="feasibility-form">{fields(studyFields.filter(([key])=>keys.includes(key)),data.study,(key,value)=>setData({...data,study:{...data.study,[key]:value}}))}{i===0&&!proposalId?<label>Incorporadora / SPE<select name="legal_entity_id" value={entity} onChange={e=>setEntity(e.target.value)}><option value="">Não informada</option>{entities.map(e=><option key={e.id} value={e.id}>{e.trade_name||e.legal_name}</option>)}</select></label>:null}</div></section>)}
  {collection('unit_types',unitFields,'Tipologias e permutas')}
  {collection('construction_areas',areaFields,'Áreas e custos de construção')}
  {sourceFile||data.observations.length?<section className="feasibility-card feasibility-section"><div className="feasibility-section-title"><div><span>Referências para conferência</span><h2>Totais declarados no documento</h2></div><p>Referências do documento; não substituem os indicadores calculados.</p></div><div className="feasibility-form">{fields(reportedFields,data.reported,(key,value)=>setData({...data,reported:{...data.reported,[key]:value}}))}</div>{data.observations.length?<details><summary>Informações complementares e origem dos valores</summary>{data.observations.map((o,i)=><p key={i}><strong>{o.label}:</strong> {o.value} <small>{o.source}</small></p>)}</details>:null}</section>:null}
  <section className="feasibility-card feasibility-section"><h2>Observações</h2><label className="feasibility-form">Notas do estudo<textarea value={data.study.notes??''} onChange={e=>setData({...data,study:{...data.study,notes:e.target.value||null}})}/></label>{warnings.length?<details><summary>{warnings.length} ponto(s) para conferir</summary><ul>{warnings.map(w=><li key={w}>{w}</li>)}</ul></details>:null}</section>
  </fieldset>
  {canEdit?<div className="feasibility-actions feasibility-save-bar"><span>Salvar mantém o estudo em elaboração. A aprovação como base é uma ação separada.</span><button className="feasibility-primary" disabled={pending||conflict} type="submit">{pending?'Salvando…':studyId?'Salvar estudo':'Criar estudo'}</button></div>:null}
 </form>;
}
