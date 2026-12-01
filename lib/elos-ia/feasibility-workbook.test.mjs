import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import {readFeasibilityWorkbook,enrichFeasibilityFromWorkbook} from './feasibility-workbook.mjs';
import {isFeasibilityImportRequest,isFeasibilitySpreadsheetImportCandidate,resolveFeasibilityImport} from './feasibility-import.mjs';
import {elosIaAttachmentContent} from './attachments.ts';

const bytes=book=>new Uint8Array(XLSX.write(book,{type:'array',bookType:'xlsx'}));
function workbook(){
 const book=XLSX.utils.book_new();
 const summary=XLSX.utils.aoa_to_sheet([['VGV',18000000],['Lucro',3500000],['Comissão',0.05],['Marketing',0],['Custo total',14500000]]);
 summary.B3.z='0%';summary.B5.f='B1-B2';summary.A1005={t:'s',v:'IPTU'};summary.B1005={t:'n',v:12345};summary['!ref']='A1:B1005';
 XLSX.utils.book_append_sheet(book,summary,'Resumo');
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Tipologia','Unidades','Área por unidade','Preço por unidade'],['Tipo A',40,75,450000]]),'Unidades');
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['CUB-base',3000],['Projetos (R$/m²)',65]]),'Premissas');
 XLSX.utils.book_set_sheet_visibility(book,'Premissas',XLSX.utils.consts.SHEET_HIDDEN);
 return book;
}
test('complete spreadsheet reading includes late rows, hidden sheets, raw/formatted values, formula and cell sources',()=>{
 const parsed=readFeasibilityWorkbook(bytes(workbook()),'Estudo.xlsx');
 assert.equal(parsed.looksLikeStudy,true);assert.equal(parsed.sheets.length,3);assert.equal(parsed.sheets[2].hidden,true);assert.equal(parsed.tooLarge,false);
 assert.match(parsed.text,/A1005="IPTU"/);assert.match(parsed.text,/B1005=12345/);
 assert.match(parsed.text,/B3=0\.05 \[exibido="5%"\]/);assert.match(parsed.text,/B5=14500000.*formula="B1-B2"/);
 assert.match(parsed.text,/ABA "Premissas" \(oculta\)/);assert.match(parsed.text,/Tipo A/);
 const result=resolveFeasibilityImport(enrichFeasibilityFromWorkbook({study:{},reported:{},unit_types:[],construction_areas:[]},parsed));
 assert.equal(result.study.commission_pct,5);assert.equal(result.study.marketing_amount,0);assert.equal(result.study.iptu_amount,12345);
 assert.equal(result.reported.vgv,18000000);assert.equal(result.reported.total_cost,14500000);assert.equal(result.reported.profit,3500000);
 assert.equal(result.study.design_cost_m2,null); // hidden helper data requires model interpretation
 assert.ok(result.observations.some(row=>row.source==='Resumo!A1005:B1005'));
});
test('generic import is recognized from workbook content or page context without stealing other spreadsheet workflows',()=>{
 assert.equal(isFeasibilitySpreadsheetImportCandidate('Quero que importe',['Projeto.xlsx']),true);
 assert.equal(isFeasibilityImportRequest('Quero que importe',['Projeto.xlsx'],'',true),true);
 assert.equal(isFeasibilityImportRequest('Importe',['Projeto.xlsx'],'Tela: Viabilidade'),true);
 assert.equal(isFeasibilityImportRequest('Importe',['Viabilidade_Flow.xlsx']),true);
 assert.equal(isFeasibilityImportRequest('Importe o estudo',['Estudo.xlsx']),true);
 assert.equal(isFeasibilityImportRequest('Importe os boletos',['Projeto.xlsx'],'',true),false);
 assert.equal(isFeasibilityImportRequest('Quanto lucro tenho?',['Viabilidade.xlsx'],'',true),false);
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Produto','Quantidade','Preço'],['Tijolo',20,1]]),'Insumos');
 assert.equal(readFeasibilityWorkbook(bytes(book),'Insumos.xlsx').looksLikeStudy,false);
});
test('never guesses between multiple scenarios, replaces existing model values or treats a percent fraction as points without evidence',()=>{
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['VGV',1000000],['Comissão',0.04],['Marketing',10000]]),'Resumo');
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['VGV',2000000]]),'Cenário B');
 const parsed=readFeasibilityWorkbook(bytes(book),'Estudo.xlsx');
 const data=enrichFeasibilityFromWorkbook({study:{marketing_amount:12000},reported:{},warnings:[],observations:[]},parsed);
 assert.equal(data.reported.vgv,undefined);assert.equal(data.study.commission_pct,undefined);assert.equal(data.study.marketing_amount,12000);
 assert.ok(data.warnings.some(w=>w.includes('Valores distintos')));assert.ok(data.warnings.some(w=>w.includes('extração 12000')));
});
test('a workbook too large to analyze in full cannot emit a silently truncated preview',()=>{
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(Array.from({length:3000},(_,i)=>[i,'descrição detalhada '.repeat(5)])),'Registros');
 const result=readFeasibilityWorkbook(bytes(book),'Grande.xlsx');assert.equal(result.tooLarge,true);assert.equal(result.text,'');assert.equal(result.cellCount,6000);
});
test('an Excel formula without a cached result is unknown; a genuine cached zero is preserved',async()=>{
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Resumo');
 sheet.getCell('A1').value='VGV';sheet.getCell('B1').value={formula:'1+1'};
 sheet.getCell('A2').value='Marketing';sheet.getCell('B2').value={formula:'0',result:0};
 const parsed=readFeasibilityWorkbook(new Uint8Array(await book.xlsx.writeBuffer()),'Estudo.xlsx');
 assert.equal(parsed.missingFormulas,1);assert.match(parsed.text,/B1=null.*sem resultado salvo/);assert.match(parsed.text,/B2=0/);
 const result=enrichFeasibilityFromWorkbook({study:{},reported:{}},parsed);
 assert.equal(result.reported.vgv,undefined);assert.equal(result.study.marketing_amount,0);
});
test('Brazilian CSV amounts and legacy Excel files preserve monetary values and explicit percentages',()=>{
 const csv=new TextEncoder().encode('VGV;R$ 1.234.567,89\nLucro;R$ 123.456,78\nComissão;5%\n');
 const parsed=readFeasibilityWorkbook(csv,'Viabilidade.csv');
 const result=enrichFeasibilityFromWorkbook({study:{},reported:{}},parsed);
 assert.equal(result.reported.vgv,1234567.89);assert.equal(result.reported.profit,123456.78);assert.equal(result.study.commission_pct,5);
 const xls=new Uint8Array(XLSX.write(workbook(),{type:'array',bookType:'biff8'}));
 const legacy=readFeasibilityWorkbook(xls,'Viabilidade.xls');assert.equal(legacy.sheets.length,3);assert.match(legacy.text,/A1005="IPTU"/);
});
test('spreadsheet transcription replaces API file preview, preserving ordinary attachments',()=>{
 const files=[{id:'excel',fileName:'Estudo.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',signedUrl:'https://example.com/estudo'},{id:'pdf',fileName:'Memorial.pdf',mimeType:'application/pdf',signedUrl:'https://example.com/pdf'}];
 const content=elosIaAttachmentContent('Importe',files,new Map([['excel','ABA Resumo: A1=VGV']]));
 assert.equal(content[1].type,'input_text');assert.equal(content[1].text,'ABA Resumo: A1=VGV');assert.equal(content[2].type,'input_file');assert.equal(content[2].file_url,files[1].signedUrl);
});
