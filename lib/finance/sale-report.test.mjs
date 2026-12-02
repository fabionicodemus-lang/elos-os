import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSaleReport} from './sale-report.mjs';

test('sale mirror keeps original/updated principal, net received and remaining distinct, including partial and cancelled titles',()=>{
  const base={category:'monthly',due_date:'2026-11-01',amount:'100.00',adjusted_amount:'120.00'};
  const rows=[{...base,status:'paid',paid_amount:'120.00'}, {...base,status:'open',paid_amount:'35.50'}, {...base,status:'open',paid_amount:null,due_date:'2027-01-01',category:'keys'}, {...base,status:'cancelled',paid_amount:'10.00'}];
  const report=buildSaleReport(rows,'2026-12-02');
  assert.deepEqual(report.total,{base:300,updated:360,correction:60,received:165.5,remaining:204.5,overdue:84.5,cancelledReceived:10,count:3,openCount:2,paidCount:1,partialCount:1,overdueCount:1,cancelledCount:1});
  assert.deepEqual(report.rows.map(r=>r.status),['Quitada','Parcial · vencida','Em aberto','Cancelada']);
  assert.equal(report.rows[3].values.remaining,0);assert.equal(report.groups[0].base,200);assert.equal(report.groups[1].remaining,120);
});
test('zero and fractional cents are not manufactured by the aggregation; due today is not overdue',()=>{
  const rows=Array.from({length:10},()=>({category:'entry',due_date:'2026-12-02',amount:'0.10',adjusted_amount:'0.10',paid_amount:'0.00',status:'open'}));
  const report=buildSaleReport(rows,'2026-12-02');assert.equal(report.total.base,1);assert.equal(report.total.remaining,1);assert.equal(report.total.overdue,0);
  assert.equal(buildSaleReport([],'2026-12-02').total.count,0);
});
