// Document facts only. IDs are resolved against the current tenant before preparing a form.
const text=v=>typeof v==='string'?v.trim().slice(0,4000):'';
const number=v=>v==null||v===''?null:(Number.isFinite(Number(v))?Number(v):null);
const date=v=>/^\d{4}-\d{2}-\d{2}$/.test(text(v))&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:'';
export const saleCategories={entry:'Entrada',monthly:'Mensal',reinforcement:'Reforço',keys:'Chaves',post_keys:'Pós-chaves',other:'Outra'};
export function normalizeSaleDraft(raw={}) {
 const list=(k,max)=>(Array.isArray(raw[k])?raw[k]:[]).slice(0,max);
 return {
  number:text(raw.number),contract_number:text(raw.contract_number),sale_date:date(raw.sale_date),total_amount:number(raw.total_amount),commission_pct:number(raw.commission_pct),broker_name:text(raw.broker_name),notes:text(raw.notes),
  buyers:list('buyers',20).map(b=>({client_id:text(b.client_id),name:text(b.name),tax_id:text(b.tax_id),person_type:['PF','PJ','OTHER'].includes(b.person_type)?b.person_type:'',email:text(b.email),phone:text(b.phone),address:text(b.address),city:text(b.city),state:text(b.state),role:['buyer','co_buyer','spouse','guarantor','assignee','representative','other'].includes(b.role)?b.role:'buyer',ownership_percent:number(b.ownership_percent),create_new:b.create_new===true})),
  units:list('units',30).map(u=>({unit_id:text(u.unit_id),code:text(u.code),allocated_amount:number(u.allocated_amount)})),
  installments:list('installments',600).map(r=>({description:text(r.description),category:Object.hasOwn(saleCategories,r.category)?r.category:'other',due_date:date(r.due_date),amount:number(r.amount),interest_rate_monthly:number(r.interest_rate_monthly),notes:text(r.notes)})),
  adjustment:{mode:['pending','none','phased'].includes(raw.adjustment?.mode)?raw.adjustment.mode:'',base_month:text(raw.adjustment?.base_month),keys_month:text(raw.adjustment?.keys_month),pre_index_id:raw.adjustment?.pre_index_id==='none'?'':text(raw.adjustment?.pre_index_id),post_index_id:raw.adjustment?.post_index_id==='none'?'':text(raw.adjustment?.post_index_id),pre_index:text(raw.adjustment?.pre_index),post_index:text(raw.adjustment?.post_index),pre_interval:number(raw.adjustment?.pre_interval),post_interval:number(raw.adjustment?.post_interval),pre_lag:number(raw.adjustment?.pre_lag),post_lag:number(raw.adjustment?.post_lag),start_month:number(raw.adjustment?.start_month),limit_rule:text(raw.adjustment?.limit_rule),reason:text(raw.adjustment?.reason)},
  warnings:list('warnings',50).map(text),
 };
}
export function exactUniqueFact(value,candidates,keys){
 const fold=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
 if(!fold(value))return '';
 const matches=candidates.filter(c=>keys.some(k=>fold(c[k])===fold(value)));
 return matches.length===1?matches[0].id:'';
}

export function expandInstallmentSeries(series){
 const count=number(series.count),interval=number(series.interval_months),first=date(series.first_due_date),amount=number(series.amount);
 if(!Number.isInteger(count)||count<1||count>600||!Number.isInteger(interval)||interval<0||interval>60||!first||amount==null||amount<=0)throw Error('Série de parcelas incompleta: confira quantidade, intervalo, primeiro vencimento e valor.');
 const [year,month,day]=first.split('-').map(Number);
 return Array.from({length:count},(_,i)=>{
  const target=new Date(Date.UTC(year,month-1+interval*i,1));const last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();target.setUTCDate(Math.min(day,last));
  return {description:`${text(series.description)||'Parcela'} ${i+1}/${count}`,category:series.category,due_date:target.toISOString().slice(0,10),amount,interest_rate_monthly:series.interest_rate_monthly,notes:series.notes};
 });
}
