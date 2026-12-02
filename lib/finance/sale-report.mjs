import { titleFinancialValues } from './title-balances.mjs';

// Reuse the same title semantics as Contas a Receber. Build totals in integer
// cents from the exact rows shown in the report (including cancelled history).
const toCents = value => BigInt(String(value).replace('.', ''));
const amount = value => Number(value) / 100;
const empty = () => ({base:0n,updated:0n,correction:0n,received:0n,remaining:0n,overdue:0n,cancelledReceived:0n,count:0,openCount:0,paidCount:0,partialCount:0,overdueCount:0,cancelledCount:0});
function add(total,row,values,overdue){
  const paid=toCents(values.paid_amount);
  total.received+=paid;
  if(row.status==='cancelled'){
    total.cancelledCount++;total.cancelledReceived+=paid;return;
  }
  total.count++;
  const original=toCents(values.original_amount),updated=toCents(values.updated_amount),remaining=toCents(values.remaining_amount);
  total.base+=original;total.updated+=updated;total.correction+=updated-original;total.remaining+=remaining;
  if(row.status==='paid')total.paidCount++;
  if(row.status==='open')total.openCount++;
  if(values.partial)total.partialCount++;
  if(overdue){total.overdueCount++;total.overdue+=remaining;}
}
function serialize(total){return Object.fromEntries(Object.entries(total).map(([key,value])=>[key,typeof value==='bigint'?amount(value):value]));}
export function buildSaleReport(receivables,today){
  const total=empty(),groups=new Map();
  const rows=receivables.map(row=>{
    const values=titleFinancialValues(row);
    const overdue=row.status==='open'&&values.remaining>0&&row.due_date<today;
    const status=row.status==='cancelled'?'Cancelada':row.status==='paid'?'Quitada':values.partial?(overdue?'Parcial · vencida':'Parcial'):overdue?'Vencida':'Em aberto';
    const category=row.category||'other';
    if(!groups.has(category))groups.set(category,empty());
    add(total,row,values,overdue);add(groups.get(category),row,values,overdue);
    return {row,values,overdue,status};
  });
  return {rows,total:serialize(total),groups:[...groups].map(([category,group])=>({category,...serialize(group)}))};
}
