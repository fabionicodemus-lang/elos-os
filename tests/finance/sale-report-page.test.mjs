import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as balances from '../../lib/finance/title-balances.mjs';
import * as report from '../../lib/finance/sale-report.mjs';
import * as correctionLabels from '../../lib/finance/correction-labels.mjs';
import * as printPlan from '../../lib/finance/sale-print-plan.mjs';

const require=createRequire(import.meta.url);
const id='sale-fixture',project='project-fixture',company='company-fixture';
const source=readFileSync(new URL('../../app/comercial/vendas/[saleId]/page.tsx',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const printSource=readFileSync(new URL('../../app/comercial/vendas/[saleId]/sale-print-document.tsx',import.meta.url),'utf8');
const printModule={exports:{}};
vm.runInNewContext(ts.transpileModule(printSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:printModule.exports,module:printModule,require:name=>name==='@/lib/finance/sale-print-plan.mjs'?printPlan:require(name),Intl,Number,Math,Set});
const h=React.createElement;
const sale={id,project_id:project,client_id:'client',unit_id:'unit',number:'001',contract_number:'C-001',sale_date:'2025-09-10',total_amount:300,commission_pct:5,commission_amount:15,status:'active',notes:'Observação fictícia',clients:{id:'client',name:'Cliente teste',tax_id:'000'},units:{id:'unit',code:'101',status:'sold'},projects:{id:project,name:'Obra teste',code:'TEST'}};
const parcels=[{id:'p1',category:'entry',description:'Sinal',sequence_number:1,sequence_total:1,due_date:'2025-10-01',amount:100,adjusted_amount:100,status:'paid',paid_amount:100,paid_at:'2025-10-01',correction_amount:0},{id:'p2',category:'monthly',description:'Mensais',sequence_number:1,sequence_total:2,due_date:'2025-11-01',amount:100,adjusted_amount:120,status:'open',paid_amount:30,correction_amount:20,adjustment_index:'CUB-SC'},{id:'p3',category:'monthly',description:'Mensais',sequence_number:2,sequence_total:2,due_date:'2099-12-01',amount:100,adjusted_amount:120,status:'open',paid_amount:null,correction_amount:20,adjustment_index:'CUB-SC'}];

export async function renderPage({modo,origem,canEdit=true,canManage=true,canView=true,activeProject=project,rows=parcels,indexLabels=[],indexError=null}={}){
 const calls=[];const loaded={exports:{}};
 const data={sales:[sale],clients:[sale.clients],units:[sale.units],receivables:rows,correction_indices:[],finance_bank_accounts:[],commercial_sale_units:[],contract_adjustment_versions:[]};
 const supabase={from(table){
  const call={table,filters:{}};calls.push(call);
  const query={select:()=>query,eq:(k,v)=>{call.filters[k]=v;return query;},neq:()=>query,order:()=>query,limit:()=>query,maybeSingle:async()=>({data:data[table]?.[0]??null,error:null}),range:async()=>({data:data[table]??[],error:null}),then:resolve=>Promise.resolve({data:data[table]??[],error:null}).then(resolve)};return query;
 },rpc:async(_name,args)=>_name==='finance_receivable_correction_labels'?({data:indexLabels,error:indexError}):({data:args.target_permission==='sales.manage'?canEdit:args.target_permission==='receivables.manage'?canManage:args.target_permission==='receivables.view'?canView:{total_count:3},error:null})};
 const mock={
  '@/lib/finance/title-balances.mjs':balances,'@/lib/finance/sale-report.mjs':report,
  '@/lib/finance/correction-labels.mjs':correctionLabels,
  '@/lib/finance/sale-print-plan.mjs':printPlan,'./sale-print-document':printModule.exports,
  '@/lib/branding/logo.mjs':{logoDataUrl:value=>value?`data:image/png;base64,${value}`:null},
  '@/lib/finance/payment-history':{loadCompleteFinanceRows:q=>q.range(0,999)},
  'next/link':{default:({href,children,...props})=>h('a',{...props,href,prefetch:undefined},children)},
  'next/navigation':{notFound:()=>{throw Error('not found');}},
  '@/components/app-shell':{AppShell:({actions,children})=>h('div',{className:'elos-app-shell'},h('aside',{className:'elos-sidebar'},'Navegação'),h('main',{className:'elos-main'},h('div',{className:'elos-module-content'},h('header',{className:'elos-page-top'},actions),children)))},
  '@/components/report-branding':{ReportBranding:({projectId})=>h('div',{'data-branding-project':projectId})},
  '@/lib/workspace':{requireCompanyPermission:async permission=>{assert.equal(permission,'sales.view');return {supabase,company:{name:'Construtora teste'},companyId:company,roleKey:'financial',projectId:activeProject};}},
  '@/components/contract-adjustment-form':{ContractAdjustmentForm:()=>h('form',null,'Regra contratual')},
  '@/components/eobra-sale-details':{EobraSaleDetails:()=>null},
  '../actions':{updateSale:()=>{}},'./print-button':{SalePrintButton:({disabled})=>h('button',{disabled},'Imprimir relatório / PDF')},
  '@/app/comercial/planos-de-pagamento/actions':{cancelReceivable:()=>{},createReceivableSeries:()=>{},markReceivablePaid:()=>{}}
 };
 vm.runInNewContext(compiled,{exports:loaded.exports,module:loaded,require:name=>mock[name]??require(name),Intl,Date,Map,Number,Boolean,Error,URLSearchParams});
 const jsx=await loaded.exports.default({params:Promise.resolve({saleId:id}),searchParams:Promise.resolve({modo,origem})});
 return {html:renderToStaticMarkup(jsx),calls};
}

test('default sale page is a printable read-only mirror and keeps receivable scope',async()=>{
 const {html,calls}=await renderPage({origem:'receber'});
 assert.match(html,/Espelho da venda 001/);assert.match(html,/Imprimir relatório \/ PDF/);assert.match(html,/Editar venda/);assert.match(html,/Voltar a Contas a Receber/);
 assert.match(html,/Total recebido/);assert.match(html,/Parcial · vencida/);assert.match(html,/CUB-SC/);assert.doesNotMatch(html,/<form/);assert.match(html,/data-branding-project="project-fixture"/);
 assert.deepEqual(calls.find(c=>c.table==='receivables').filters,{company_id:company,project_id:project,sale_id:id});
 assert.ok(!calls.some(c=>c.table==='clients'||c.table==='finance_bank_accounts'));
});
test('edit mode is explicit and respects project and permission boundaries',async()=>{
 const edit=await renderPage({modo:'editar'});assert.match(edit.html,/Salvar alterações da venda/);assert.match(edit.html,/Adicionar parcelas à venda/);assert.doesNotMatch(edit.html,/Imprimir relatório/);
 const readonly=await renderPage({modo:'editar',canEdit:false,canManage:false});assert.match(readonly.html,/somente para consulta/);assert.doesNotMatch(readonly.html,/Salvar alterações da venda/);
 const other=await renderPage({modo:'editar',activeProject:'other'});assert.match(other.html,/Selecione o empreendimento/);assert.doesNotMatch(other.html,/<form/);assert.match(other.html,/\/api\/workspace\/select\?company_id=company-fixture&amp;project_id=project-fixture/);
});
test('without financial permission the report never displays misleading zero balances or queries titles',async()=>{
 const result=await renderPage({canEdit:false,canManage:false,canView:false});assert.match(result.html,/não possui acesso às informações financeiras/);assert.doesNotMatch(result.html,/Total recebido/);assert.match(result.html,/<button disabled=""/);assert.ok(!result.calls.some(c=>c.table==='receivables'));
});
test('long installment plans retain every row for printing',async()=>{
 const rows=Array.from({length:120},(_,i)=>({...parcels[1],id:`long-${i}`,description:`Parcela-teste-${i+1}`,sequence_number:i+1,sequence_total:120}));
 const {html}=await renderPage({rows});assert.match(html,/120\/120/);assert.equal((html.match(/Parcela-teste-/g)??[]).length,120);
});


test('paid imported installments retain their historical index in the printed mirror',async()=>{
 const rows=[{...parcels[0],source_system:'eobra_snapshot',adjustment_index:null,amount:2000,adjusted_amount:2005.69,paid_amount:2005.69,correction_amount:5.69}];
 const {html}=await renderPage({rows,indexLabels:[{receivable_id:'p1',index_label:'CUB-SC'}]});
 assert.match(html,/CUB-SC/);assert.doesNotMatch(html,/Sem correção/);assert.match(html,/2\.005,69/);assert.match(html,/Quitada/);
 const failed=await renderPage({rows,indexError:{message:'unavailable'}});
 assert.match(failed.html,/Índice não informado/);assert.match(failed.html,/Não foi possível conferir os índices históricos/);assert.match(failed.html,/<button disabled=""/);
});

test('printing uses the A4 client document with plan by type, statement by year and internal commission hidden by default',async()=>{
 const {html}=await renderPage();
 assert.match(html,/class="sale-print-doc"/);
 assert.match(html,/@page sale-print\{@bottom-left\{content:"Construtora teste · Obra teste · Espelho da venda 001 · Emitido em/);
 assert.match(html,/Página " counter\(page\) " de " counter\(pages\)/);
 assert.match(html,/Condição de pagamento/);assert.match(html,/Extrato de parcelas/);
 assert.match(html,/<td class="b">Entrada<\/td>/);assert.match(html,/<td class="b">Mensais<\/td>/);
 assert.match(html,/class="sp-year"><td colSpan="9"><b>2025<\/b>|class="sp-year"><td colspan="9"><b>2025<\/b>/);
 assert.match(html,/class="w2 sale-print-commission"><dt>Comissão<\/dt><dd>5% · R\$\s15,00<\/dd>/);
 assert.match(html,/Parcial · em atraso/);assert.match(html,/Paga/);assert.match(html,/A vencer/);
});
test('print document is omitted when the profile cannot see financial data',async()=>{
 const {html}=await renderPage({canEdit:false,canManage:false,canView:false});
 assert.doesNotMatch(html,/sale-print-doc/);
});
