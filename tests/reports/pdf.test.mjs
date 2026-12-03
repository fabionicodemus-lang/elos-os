import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {renderFinancialPdf} from '../../lib/reports/pdf.mjs';
import {buildFinancialReport} from '../../lib/reports/financial.mjs';
import {REPORTS} from '../../lib/reports/catalog.mjs';
const branding={companyName:'Construtora de testes',scope:'Obra de testes',generatedAt:'2026-12-02T23:00:00.000Z',companyLogo:null,projectLogo:null};
const row={id:'r1',projectName:'Obra teste',clientId:'c',client:'João Ação',supplierId:'s',supplier:'Serviços',unit:'101',category:'monthly',dueDate:'2026-10-01',amount:100,adjustedAmount:120,paidAmount:20,status:'open',paymentEvents:[{event_id:'e1',title_id:'r1',title_kind:'receivable',occurred_on:'2026-10-02',amount:20,kind:'payment'}]};
test('all seven templates produce actual multi-page PDFs with localized metadata',async()=>{
 for(const kind of Object.keys(REPORTS)){
   const report=buildFinancialReport({kind,today:'2026-12-02',receivables:[row],payables:[row],party:kind==='inadimplencia_cliente'?'c':null,from:'2026-01-01',to:'2026-12-31'});
   const result=await renderFinancialPdf(report,branding),pdf=await PDFDocument.load(result.bytes);
   assert.equal(Buffer.from(result.bytes).subarray(0,5).toString(),'%PDF-');assert.equal(pdf.getPageCount(),result.pages);assert.ok(result.pages>=2);assert.match(pdf.getTitle(),new RegExp(REPORTS[kind].title));
   assert.equal(pdf.getPage(0).getWidth()>pdf.getPage(0).getHeight(),kind==='fluxo_de_caixa');
 }
});
test('tables paginate long names and hundreds of rows without removing data',async()=>{
 const rows=Array.from({length:300},(_,i)=>({...row,id:`r${i}`,clientId:`c${i}`,client:i===0?'Nome muito longo '.repeat(160):`Cliente ${i}`}));
 const report=buildFinancialReport({kind:'inadimplencia',today:'2026-12-02',receivables:rows});
 const result=await renderFinancialPdf(report,branding);assert.ok(result.pages>15);assert.equal(report.sections.at(-1).rows.length,300);
});
