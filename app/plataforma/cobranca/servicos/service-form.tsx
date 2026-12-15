"use client";
import { useActionState, useState } from "react";
import { amountToCents, BILLING_SERVICE_CATEGORIES, generateBillingInstallments, validateBillingInstallments, type BillingInstallment } from "@/lib/platform-billing-services";
import { createBillingService } from "./actions";
import styles from "../../ambientes/platform-admin.module.css";
import serviceStyles from "./services.module.css";
const money=(cents:number)=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
export function BillingServiceForm({companyId,clientName,requestId,initialDate}:{companyId:string;clientName:string;requestId:string;initialDate:string}) {
  const [state,action,pending]=useActionState(createBillingService,{error:""});
  const [total,setTotal]=useState('');
  const [name,setName]=useState(''),[category,setCategory]=useState('setup'),[project,setProject]=useState('');
  const [count,setCount]=useState('1');
  const [firstDue,setFirstDue]=useState(initialDate);
  const [rows,setRows]=useState<BillingInstallment[]>([]);
  const [planKey,setPlanKey]=useState('');
  const [generateError,setGenerateError]=useState('');
  const currentKey=JSON.stringify([total,count,firstDue]);
  let validationError='';
  try {validateBillingInstallments(total,rows);} catch(error) {validationError=error instanceof Error?error.message:'Confira as parcelas.';}
  const stale=planKey!==currentKey;
  const sum=rows.reduce((sum,row)=>{try{return sum+amountToCents(row.amount);}catch{return sum;}},0);
  function generate() {
    try {setRows(generateBillingInstallments(total,Number(count),firstDue));setPlanKey(currentKey);setGenerateError('');}
    catch(error){setGenerateError(error instanceof Error?error.message:'Confira os dados.');}
  }
  function update(index:number,key:keyof BillingInstallment,value:string) {
    setRows(previous=>previous.map((row,i)=>i===index?{...row,[key]:value}:row));
  }
  return <form action={action} className={styles.form}>
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="request_id" value={requestId}/>
    <input type="hidden" name="installments" value={JSON.stringify(rows)}/>
    <label>Cliente<input value={clientName} readOnly/></label>
    <div className={styles.formRow}>
      <label>Tipo de serviço<select name="category" value={category} onChange={e=>setCategory(e.target.value)} required disabled={pending}>{Object.entries(BILLING_SERVICE_CATEGORIES).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>Obra / referência (opcional)<input name="project_name" value={project} onChange={e=>setProject(e.target.value)} maxLength={150} placeholder="Ex.: Paradise Beach Home" disabled={pending}/></label>
    </div>
    <label>Nome / descrição do serviço<input name="name" value={name} onChange={e=>setName(e.target.value)} maxLength={160} placeholder="Ex.: Implantação Elos OS ou orçamento detalhado da obra" required disabled={pending}/></label>
    <div className={serviceStyles.conditions}>
      <label>Valor total (R$)<input name="total" inputMode="decimal" value={total} onChange={e=>setTotal(e.target.value)} placeholder="6.000,00" required disabled={pending}/></label>
      <label>Número de parcelas<input type="number" min="1" max="120" step="1" value={count} onChange={e=>setCount(e.target.value)} required disabled={pending}/></label>
      <label>Primeiro vencimento<input type="date" value={firstDue} onChange={e=>setFirstDue(e.target.value)} required disabled={pending}/></label>
    </div>
    <p className={styles.footer}>Uma parcela corresponde ao pagamento à vista. A divisão inicial é mensal; ajuste abaixo os valores e vencimentos combinados com o cliente, inclusive a entrada.</p>
    <button type="button" className="elos-button" onClick={generate} disabled={pending}>{rows.length?'Recalcular parcelas':'Montar parcelas'}</button>
    {generateError && <p role="alert" className={`${styles.message} ${styles.error}`}>{generateError}</p>}
    {rows.length>0 && <>
      <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th>Parcela</th><th>Vencimento</th><th>Valor (R$)</th></tr></thead>
        <tbody>{rows.map((row,index)=><tr key={index}>
          <td>{index+1}/{rows.length}</td>
          <td><input aria-label={`Vencimento da parcela ${index+1}`} type="date" value={row.due_date} onChange={e=>update(index,'due_date',e.target.value)} required disabled={pending}/></td>
          <td><input aria-label={`Valor da parcela ${index+1}`} inputMode="decimal" value={row.amount} onChange={e=>update(index,'amount',e.target.value)} required disabled={pending}/></td>
        </tr>)}</tbody>
      </table></div>
      <p><strong>Soma das parcelas: {money(sum)}</strong></p>
      {stale && <p role="alert" className={styles.note}>Você alterou as condições. Clique em Recalcular parcelas para conferir a nova divisão.</p>}
      {!stale && validationError && <p role="alert" className={`${styles.message} ${styles.error}`}>{validationError}</p>}
    </>}
    {state.error && <p role="alert" className={`${styles.message} ${styles.error}`}>{state.error}</p>}
    <button type="submit" className="auth-primary" disabled={pending || stale || Boolean(validationError)}>{pending?'Salvando serviço e parcelas...':'Salvar serviço e preparar cobranças'}</button>
    <p className={styles.footer}>As parcelas entram no painel de cobrança. Selecione a construtora e as parcelas em Cobrança Elos para gerar a remessa do Sicredi.</p>
  </form>;
}
