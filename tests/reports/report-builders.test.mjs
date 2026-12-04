import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PDFDocument} from 'pdf-lib';
import {reportFileName, formatTaxId, money} from '../../lib/reports/format.mjs';
import {reportHref, isPrintMode} from '../../lib/reports/print-url.mjs';
import {buildLedgerSpec} from '../../lib/reports/builders/ledger.mjs';
import {buildCashflowSpec} from '../../lib/reports/builders/cashflow.mjs';
import {buildDelinquencySpec} from '../../lib/reports/builders/delinquency.mjs';
import {buildRealizedSpec} from '../../lib/reports/builders/realized.mjs';
import {renderReportPdf} from '../../lib/reports/pdf.mjs';
import {loadTsx} from '../helpers/tsx.mjs';

const {ReportDocument}=loadTsx('components/report/report-document.tsx');
const branding={companyName:'Construtora Teste',projectName:'Obra Ação',companyLogo:null,projectLogo:null,issuedOn:'2026-12-04'};
const render=spec=>renderToStaticMarkup(React.createElement(ReportDocument,{spec,branding}));
const tables=spec=>spec.blocks.filter(b=>b.type==='table');

test('file names are valid on every OS and keep the report name, scope and date',()=>{
  assert.equal(reportFileName('Fluxo de caixa','Obra 1/2: "A"',null,'2026-12-04'),'Fluxo de caixa - Obra 1 2 A - 2026-12-04');
  assert.equal(reportFileName(),'Relatório');
  assert.ok(reportFileName('x'.repeat(400)).length<=150);
  assert.equal(formatTaxId('61581380968'),'615.813.809-68');
});

test('print links keep the screen filters and toggle print mode',()=>{
  assert.equal(reportHref('/financeiro/contas-a-receber',{q:'Ana',status:'',sale:'s1',imprimir:'1',visualizar:'1'}),'/financeiro/contas-a-receber?q=Ana&sale=s1&imprimir=1');
  assert.equal(reportHref('/x',{period:'all'},false),'/x?period=all');
  assert.equal(isPrintMode({imprimir:'1'}),true);assert.equal(isPrintMode({}),false);
});

test('ledger groups every title by party, totals match and overdue is flagged',()=>{
  const row=(id,party,due,updated,paid,status='open')=>({id,partyId:party,party,reference:`Unid. ${id}`,dueDate:due,original:updated,updated,paid,remaining:status==='open'?updated-paid:0,status});
  const rows=[row('1','Ana','2026-11-01',100,0),row('2','Ana','2026-12-20',100,0),row('3','Bruno','2026-10-01',300,300,'paid'),row('4','Bruno','2027-03-01',50,10),row('5','Caio','2026-01-01',80,0,'cancelled')];
  const spec=buildLedgerSpec({direction:'in',rows,today:'2026-12-04',scopeLabel:'Obra',filtersLabel:''});
  assert.equal(spec.fileName,'Contas a receber - Obra - 2026-12-04');
  const kpis=spec.blocks[0].items;assert.equal(kpis[0].value,money(550));assert.equal(kpis[1].value,money(310));assert.equal(kpis[2].value,money(100));assert.equal(kpis[3].value,money(240));
  const [byParty,detail]=tables(spec);
  assert.deepEqual(byParty.rows.map(r=>r.cells[0].text),['Ana','Bruno','Caio']);
  assert.equal(byParty.rows[0].tone,'late');
  assert.equal(detail.rows.filter(r=>!('group' in r)).length,5);
  assert.equal(detail.rows.find(r=>r.key==='5').tone,'muted');
  assert.match(render(spec),/Saldo por cliente/);
});

test('cash flow is landscape, charts every period and marks the largest cash need',()=>{
  const buckets=[['2026-11',100,0,300,0,0],['2026-12',0,50,0,200,100]].map(([key,received,receivable,realized,payable,eng],i)=>({key,label:key,received,receivable,realized,payable,engineeringProjected:eng,periodBalance:received+receivable-realized-payable,accumulatedBalance:0,accumulatedCompleteBalance:i?-450:-200}));
  const spec=buildCashflowSpec({scopeLabel:'Obra',periodLabel:'Dez',groupingLabel:'Visão mensal',today:'2026-12-04',entriesCount:4,filtersLabel:'',buckets,totals:{received:100,toReceive:50,realizedOut:300,toPay:200,engineeringProjected:100,currentBalance:-200,projectedBalance:-350,completeProjectedBalance:-450}});
  assert.equal(spec.orientation,'landscape');
  assert.equal(spec.blocks.find(b=>b.type==='columns').labels.length,2);
  assert.equal(tables(spec)[0].rows[1].tone,'late');
  assert.match(spec.blocks.at(-1).items.join(' '),/Maior necessidade de caixa: 2026-12/);
  const html=render(spec);assert.match(html,/class="rp-doc rp-landscape"/);assert.match(html,/<svg class="rp-svg"/);
});

test('delinquency lists every debtor with only overdue installments, or one client in full',()=>{
  const overview={as_of_date:'2026-12-04',open_amount:'1000',open_installments:5,overdue_amount:'300',overdue_installments:2,debtor_count:1,aging_1_30:'100',aging_31_60:'200',aging_61_90:0,aging_91_plus:0,debtors:[{client_id:'c1',client_name:'Ana',tax_id:'61581380968',projects:'Obra',overdue_amount:'300',open_amount:'1000',overdue_installments:2,open_installments:5,oldest_due_date:'2026-10-01',max_days_overdue:64}]};
  const item=(id,overdue)=>({id,project_name:'Obra',project_code:null,unit_code:'101',sale_number:'7',category:'monthly',description:'',sequence_number:1,sequence_total:10,due_date:'2026-10-01',adjusted_amount:'150',paid_amount:'0',balance:'150',is_overdue:overdue,days_overdue:overdue?64:0});
  const map=new Map([['c1',{client_id:'c1',client_name:'Ana',open_amount:'1000',overdue_amount:'300',open_installments:5,overdue_installments:2,installments:[item('a',true),item('b',true),item('c',false)]}]]);
  const all=buildDelinquencySpec({scopeLabel:'Obra',today:'2026-12-04',overview,installmentsByClient:map});
  assert.equal(tables(all).at(-1).rows.filter(r=>!('group' in r)).length,2);
  const one=buildDelinquencySpec({scopeLabel:'Obra',today:'2026-12-04',overview,installmentsByClient:map,client:'c1'});
  assert.equal(one.title,'Inadimplência do cliente');assert.equal(one.fileName,'Inadimplência do cliente - Ana - Obra - 2026-12-04');
  assert.equal(tables(one).at(-1).rows.length,3);
});

test('realized report lists receipts, payments and reversals by month',()=>{
  const spec=buildRealizedSpec({scopeLabel:'Obra',periodLabel:'Tudo',today:'2026-12-04',groupingLabel:'Visão mensal',
    totals:{revenueRealized:90,revenueForecast:0,expenseRealized:40,expenseForecast:0,realizedResult:50,projectedResult:50,overdueTotal:0,delinquencyRate:0},
    buckets:[{key:'2026-11',label:'11/26',revenueRealized:90,revenueForecast:0,expenseRealized:40,expenseForecast:0,balance:50,accumulated:50}],
    movements:[{id:'1',date:'2026-11-02',direction:'in',party:'Ana',reference:'Unid. 1',amount:100},{id:'2',date:'2026-11-03',direction:'in',party:'Ana',reference:'Unid. 1',amount:-10},{id:'3',date:'2026-11-05',direction:'out',party:'Forn',reference:'NF',amount:40}],
    aging:[],topClients:[],topSuppliers:[],categories:[]});
  const detail=tables(spec).at(-1);
  assert.equal(detail.rows.filter(r=>!('group' in r)).length,3);
  assert.equal(detail.rows.find(r=>r.key==='2').tone,'hl');
});

test('the same spec renders as a real PDF for the Elos IA, with page numbers and landscape when asked',async()=>{
  const rows=Array.from({length:180},(_,i)=>({id:String(i),partyId:`p${i%9}`,party:`Cliente ${i%9}`,reference:`Unid. ${i}`,dueDate:'2026-12-01',original:10,updated:10,paid:0,remaining:10,status:'open'}));
  const spec=buildLedgerSpec({direction:'in',rows,today:'2026-12-04',scopeLabel:'Obra',filtersLabel:''});
  const out=await renderReportPdf(spec,branding);const pdf=await PDFDocument.load(out.bytes);
  assert.equal(pdf.getPageCount(),out.pages);assert.ok(out.pages>=3);assert.equal(pdf.getTitle(),spec.fileName);
  assert.ok(pdf.getPage(0).getHeight()>pdf.getPage(0).getWidth());
  const cash=await renderReportPdf({...spec,orientation:'landscape'},branding);
  assert.ok((await PDFDocument.load(cash.bytes)).getPage(0).getWidth()>(await PDFDocument.load(cash.bytes)).getPage(0).getHeight());
});
