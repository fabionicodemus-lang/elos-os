import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFinancialReport,reportDate} from '../../lib/reports/financial.mjs';
import {REPORTS,isFinancialReportRequest,parseReportPath,sanitizeReports} from '../../lib/reports/catalog.mjs';

export const today='2026-12-02';
export const receivable=(overrides={})=>({id:'r1',projectId:'p',projectName:'Obra teste',clientId:'c1',client:'Ana Souza',unit:'101',category:'monthly',sequenceNumber:1,sequenceTotal:2,dueDate:'2026-10-01',amount:100,adjustedAmount:120,paidAmount:30,status:'open',paymentEvents:[{event_id:'e1',title_id:'r1',title_kind:'receivable',project_id:'p',occurred_on:'2026-10-02',amount:'40.00',kind:'payment'},{event_id:'e2',title_id:'r1',title_kind:'receivable',project_id:'p',occurred_on:'2026-11-02',amount:'-10.00',kind:'reversal'}],...overrides});

test('delinquency uses adjusted residuals and full list, omits today, future, cancelled and paid',()=>{
 const rows=[receivable(),receivable({id:'r2',dueDate:today,paidAmount:0}),receivable({id:'r3',status:'paid'}),receivable({id:'r4',status:'cancelled'})];
 const r=buildFinancialReport({kind:'inadimplencia',today,receivables:rows});
 assert.equal(r.recordCount,1);assert.equal(r.summary.saldo_vencido,90);assert.equal(r.chart.rows[2].values[0],90);
 assert.match(r.sections.at(-1).rows[0].join(' '),/120,00.*30,00.*90,00/);
 const many=Array.from({length:1205},(_,i)=>receivable({id:`r${i}`,clientId:`c${i}`,client:`Cliente ${i}`,paidAmount:0}));
 const complete=buildFinancialReport({kind:'inadimplencia',today,receivables:many});
 assert.equal(complete.recordCount,1205);assert.equal(complete.sections[0].rows.length,1205);assert.equal(complete.summary.saldo_vencido,144600);
});
test('exact entity scope prevents merging homonyms or substring matches',()=>{
 const rows=[receivable(),receivable({id:'r2',clientId:'c2',client:'Ana Souza'})];
 assert.throws(()=>buildFinancialReport({kind:'inadimplencia_cliente',today,party:'Ana Souza',receivables:rows}),/mais de um/);
 assert.equal(buildFinancialReport({kind:'inadimplencia_cliente',today,party:'c2',receivables:rows}).recordCount,1);
 assert.throws(()=>buildFinancialReport({kind:'inadimplencia_cliente',today,receivables:rows}),/Informe o cliente/);
 assert.throws(()=>buildFinancialReport({kind:'recebimentos',today,party:'Não existe',receivables:rows}),/Não localizei/);
});
test('received cash follows dated partial payments and reversals, not last payment or face value',()=>{
 const r=buildFinancialReport({kind:'recebimentos',today,receivables:[receivable()]});
 assert.equal(r.summary.liquido,30);assert.equal(r.summary.baixas,40);assert.equal(r.summary.estornos,10);assert.equal(r.recordCount,2);
 assert.equal(r.summary.meses[0].recebido,40);assert.equal(r.summary.meses[1].recebido,-10);
 const filtered=buildFinancialReport({kind:'recebimentos',today,from:'2026-11-01',to:'2026-11-30',receivables:[receivable()]});
 assert.equal(filtered.summary.liquido,-10);assert.equal(filtered.recordCount,1);
});
test('inconsistent dated history is explicitly partial; missing dates are disclosed',()=>{
 const r=buildFinancialReport({kind:'recebimentos',today,receivables:[receivable({paidAmount:60})]});
 assert.equal(r.summary.liquido,0);assert.match(r.notes.join(' '),/histórico por data divergente.*parcial/);
 const row=receivable();row.paymentEvents[0].history_dates_complete=false;
 assert.match(buildFinancialReport({kind:'recebimentos',today,receivables:[row]}).notes.join(' '),/data de baixa\/estorno incompleta/);
});
test('cashflow separates realized and forecast, includes opening and engineering',()=>{
 const p=receivable({id:'p1',supplierId:'s1',supplier:'Fornecedor',clientId:undefined,amount:10,adjustedAmount:10,paidAmount:0,dueDate:'2026-11-15',paymentEvents:[]});
 const r=buildFinancialReport({kind:'fluxo_de_caixa',today,from:'2026-11-01',to:'2026-12-31',receivables:[receivable()],payables:[p],engineeringMonths:[{key:'2026-11',engineeringProjected:20}]});
 assert.equal(r.summary.saldo_inicial,130); // received 40 + overdue residual 90 before period
 assert.equal(r.summary.recebido,-10);assert.equal(r.summary.a_pagar,10);assert.equal(r.summary.saldo_final,90);
 assert.match(r.notes.join(' '),/não é saldo bancário/);
});
test('strict dates and report cap never silently produce a partial document',()=>{
 for(const date of ['2026-02-30','2026-13-01','yesterday'])assert.throws(()=>reportDate(date),/data válida/);
 assert.throws(()=>buildFinancialReport({kind:'recebimentos',today,from:'2026-12-03',to:'2026-12-04'}),/não contém/);
 assert.throws(()=>buildFinancialReport({kind:'contas_a_receber',today,from:'2026-12-03',to:'2026-11-04'}),/inicial/);
 assert.throws(()=>buildFinancialReport({kind:'inadimplencia',today,receivables:Array.from({length:20001},(_,i)=>receivable({id:`r${i}`}))}),/20.000/);
});
test('empty models are factual, paths are scoped and report follow-ups are recognized',()=>{
 for(const kind of Object.keys(REPORTS)){
   if(kind==='inadimplencia_cliente')continue;
   assert.match(buildFinancialReport({kind,today}).notes.join(' '),/Nenhum registro/);
 }
 const id='11111111-1111-4111-8111-111111111111',path=`${id}/${id}/${id}/report-recebimentos-all.pdf`;
 assert.equal(parseReportPath(path).kind,'recebimentos');assert.equal(parseReportPath('../'+path),null);assert.equal(parseReportPath(path.replace('recebimentos','unknown')),null);
 assert.equal(sanitizeReports([{path,title:'PDF',scope:'Obra',period:'Hoje',generatedAt:new Date().toISOString(),pages:2}]).length,1);
 assert.equal(isFinancialReportRequest('Faça um relatório dos inadimplentes'),true);
 assert.equal(isFinancialReportRequest('Gere isso em PDF',[{role:'user',content:'Quanto recebemos no Paradise mês a mês?'}]),true);
 assert.equal(isFinancialReportRequest('Quanto falta receber?'),false);
 assert.equal(isFinancialReportRequest('Não gerar PDF de recebimentos'),false);
 assert.equal(isFinancialReportRequest('Relatório do cronograma'),false);
});
