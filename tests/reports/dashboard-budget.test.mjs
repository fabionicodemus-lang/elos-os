import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardBudget } from '../../lib/dashboard-budget.mjs';
import { buildDashboardSpec } from '../../lib/reports/builders/dashboard.mjs';

const source = {
  hasConstructionBudget: true,
  services: [{ id: 'work', development_cost_category: null }, { id: 'land', development_cost_category: 'land' }],
  budgetItems: [{ id: 'b1', service_id: 'work', total_direct_cost: 2000 }],
  developmentBudgets: [{ service_id: 'land', budget_amount: 1000 }],
};
const at = (summary, key) => summary.rows.find(row => row.key === key);

test('obra e demais custos usam orçamentos próprios e conciliam com o financeiro', () => {
  const summary = buildDashboardBudget({ ...source, payables: [
    { id:'p1',status:'paid',amount:600,paid_amount:660 },
    { id:'p2',status:'open',amount:500,adjusted_amount:550,paid_amount:100 },
    { id:'p3',status:'open',amount:90 },
  ], allocations: [
    { payable_id:'p1',service_id:'work',allocation_amount:600 },
    { payable_id:'p2',service_id:'land',allocation_amount:500 },
  ] });
  assert.equal(summary.total,3000); assert.equal(summary.paid,760); assert.equal(summary.committed,540); assert.equal(summary.remaining,1700);
  assert.deepEqual(at(summary,'construction'),{key:'construction',label:'Obra',budget:2000,paid:660,committed:0,balance:1340});
  assert.equal(at(summary,'other').paid,100); assert.equal(at(summary,'other').committed,450);
  assert.equal(at(summary,'unallocated').committed,90);
  assert.equal(summary.rows.reduce((sum,row)=>sum+row.paid,0),summary.paid);
  assert.equal(summary.rows.reduce((sum,row)=>sum+row.committed,0),summary.committed);
});

test('rateio misto, parcial e arredondamento preservam cada centavo', () => {
  const summary = buildDashboardBudget({...source,payables:[{id:'p',status:'open',amount:3,adjusted_amount:3.02,paid_amount:.02}],allocations:[
    {payable_id:'p',service_id:'work',allocation_amount:1},
    {payable_id:'p',service_id:'land',allocation_amount:1},
  ]});
  assert.deepEqual(summary.rows.map(r=>r.paid),[.01,.01,0]);
  assert.deepEqual(summary.rows.map(r=>r.committed),[1,1,1]);
});

test('cancelamento não apaga desembolso já pago e não cria compromisso', () => {
  const summary=buildDashboardBudget({...source,payables:[{id:'p',status:'cancelled',amount:500,paid_amount:80},{id:'q',status:'cancelled',amount:700}],allocations:[{payable_id:'p',service_id:'work',allocation_amount:500}]});
  assert.equal(summary.paid,80); assert.equal(summary.committed,0); assert.equal(at(summary,'construction').paid,80);
});

test('rateio inconsistente fica a classificar sem inflar valores', () => {
  const summary=buildDashboardBudget({...source,payables:[{id:'p',status:'paid',amount:100}],allocations:[{payable_id:'p',service_id:'work',allocation_amount:200}]});
  assert.equal(summary.paid,100); assert.equal(at(summary,'construction').paid,0); assert.equal(at(summary,'unallocated').paid,100);
  assert.ok(summary.warnings.some(w=>w.includes('rateio acima')));
});

test('serviço desconhecido fica a classificar; vínculo ao item do orçamento é respeitado',()=>{
  const summary=buildDashboardBudget({...source,payables:[{id:'p',status:'paid',amount:100},{id:'q',status:'paid',amount:200}],allocations:[{payable_id:'p',service_id:'unknown',allocation_amount:100},{payable_id:'q',budget_item_id:'b1',allocation_amount:200}]});
  assert.equal(at(summary,'construction').paid,200); assert.equal(at(summary,'unallocated').paid,100);
});

test('um centro de incorporação presente nas duas fontes não é somado duas vezes',()=>{
  const summary=buildDashboardBudget({...source,budgetItems:[...source.budgetItems,{id:'b2',service_id:'land',total_direct_cost:800}]});
  assert.equal(summary.total,3000); assert.equal(at(summary,'construction').budget,2000); assert.equal(at(summary,'other').budget,1000);
});

test('orçamento ausente é desconhecido, orçamento cadastrado zero é zero e excesso fica negativo',()=>{
  const missing=buildDashboardBudget({...source,developmentBudgets:[]});
  assert.equal(missing.total,null); assert.equal(at(missing,'other').budget,null); assert.equal(missing.remaining,null);
  const zero=buildDashboardBudget({...source,developmentBudgets:[{service_id:'land',budget_amount:0}],payables:[{id:'p',status:'paid',amount:2500}],allocations:[{payable_id:'p',service_id:'work',allocation_amount:2500}]});
  assert.equal(zero.total,2000); assert.equal(zero.remaining,-500); assert.equal(at(zero,'other').budget,0);
});

test('restrição de acesso não vira zero financeiro nem orçamento exibido',()=>{
  const noFinance=buildDashboardBudget({...source,canViewFinance:false});
  assert.equal(noFinance.total,3000); assert.equal(noFinance.paid,null); assert.equal(noFinance.remaining,null);
  const noBudget=buildDashboardBudget({...source,canViewBudget:false});
  assert.equal(noBudget.total,null); assert.equal(at(noBudget,'construction').budget,null);
});

test('PDF preserva os grupos, total, saldo negativo e ausências',()=>{
  const budget=buildDashboardBudget({...source,payables:[{id:'p',status:'paid',amount:3500}],allocations:[{payable_id:'p',service_id:'work',allocation_amount:3500}]});
  const spec=buildDashboardSpec({scopeLabel:'Teste',today:'2026-12-09',status:'ok',budget});
  const table=spec.blocks.find(b=>b.title==='Orçamento do empreendimento');
  assert.deepEqual(table.rows.map(r=>r.key),['construction','other','total']);
  assert.equal(table.rows.at(-1).cells.at(-1).tone,'neg');
});

// Exercise the actual server loader, including complete pagination and tenant scope.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const code=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{fileName:path,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const loadedModule={exports:{}};
  new Function('require','module','exports',code)(name=>name in mocks?mocks[name]:require(name),loadedModule,loadedModule.exports);
  return loadedModule.exports;
}
const pagination=load('../../lib/supabase-pagination.ts');
const {loadDashboardBudget}=load('../../app/dashboard/budget-data.ts',{'@/lib/supabase-pagination':pagination,'@/lib/dashboard-budget.mjs':{buildDashboardBudget}});
function client(failPage=false) {
  const calls=[];
  const data={
    engineering_budgets:[{id:'base',status:'approved',is_base:true}],
    engineering_services:source.services,
    development_cost_budgets:source.developmentBudgets,
    engineering_budget_items:source.budgetItems,
    payables:Array.from({length:1001},(_,i)=>({id:`p${i}`,status:'open',amount:1})),
    payable_cost_allocations:Array.from({length:1001},(_,i)=>({payable_id:`p${i}`,service_id:'work',allocation_amount:1})),
  };
  return {calls,supabase:{from(table){
    const call={table,filters:[],orders:[],from:0,to:Infinity}; calls.push(call);
    const q={
      select(){return q;}, eq(key,value){call.filters.push([key,value]);return q;},order(key){call.orders.push(key);return q;},limit(n){call.to=n-1;return q;},range(from,to){call.from=from;call.to=to;return q;},
      then(resolve){return Promise.resolve(failPage&&table==='payables'&&call.from>0?{data:null,error:{message:'page failed'}}:{data:(data[table]??[]).slice(call.from,call.to+1),error:null}).then(resolve);},
    };return q;
  }}};
}
const scope={companyId:'company',projectId:'project',canViewBudget:true,canViewFinance:true};
test('carregamento pagina todos os títulos/rateios e mantém empresa/empreendimento/base aprovados',async()=>{
  const {supabase,calls}=client(); const result=await loadDashboardBudget({supabase,...scope});
  assert.equal(result.unavailable,false); assert.equal(result.data.committed,1001); assert.equal(at(result.data,'construction').committed,1001);
  for(const call of calls){
    assert.ok(call.filters.some(([k,v])=>k==='company_id'&&v==='company'));
    if(call.table!=='engineering_services')assert.ok(call.filters.some(([k,v])=>k==='project_id'&&v==='project'));
    assert.ok(call.orders.includes('id'));
  }
  assert.ok(calls.find(c=>c.table==='engineering_budgets').filters.some(([k,v])=>k==='status'&&v==='approved'));
  assert.ok(calls.find(c=>c.table==='engineering_budget_items').filters.some(([k,v])=>k==='budget_id'&&v==='base'));
});

test('falha em uma página omite o resumo em vez de apresentar valores financeiros parciais',async t=>{
  t.mock.method(console,'error',()=>{});
  const {supabase}=client(true); const result=await loadDashboardBudget({supabase,...scope});
  assert.equal(result.data,null); assert.equal(result.unavailable,true);
});

test('sem obra selecionada não mistura orçamento de uma obra com financeiro da empresa',async()=>{
  const {supabase,calls}=client(); const result=await loadDashboardBudget({supabase,...scope,projectId:null});
  assert.equal(result.data,null); assert.equal(calls.length,0);
});

test('sem permissão financeira não consulta títulos nem rateios',async()=>{
  const {supabase,calls}=client(); const result=await loadDashboardBudget({supabase,...scope,canViewFinance:false});
  assert.equal(result.data.total,3000); assert.equal(result.data.paid,null);
  assert.ok(calls.every(c=>!['payables','payable_cost_allocations'].includes(c.table)));
});

test('sem permissão de orçamento não consulta orçamento de obra nem incorporação',async()=>{
  const {supabase,calls}=client(); const result=await loadDashboardBudget({supabase,...scope,canViewBudget:false});
  assert.equal(result.data.total,null); assert.equal(result.data.committed,1001);
  assert.ok(calls.every(c=>!['engineering_budgets','engineering_budget_items','development_cost_budgets'].includes(c.table)));
});

test('quadro exibe Obra, Demais custos, Total e financeiros desconhecidos como traço',()=>{
  const {BudgetSummary}=load('../../app/dashboard/dashboard-model-components.tsx',{'next/link':{default:'a',__esModule:true}});
  const html=renderToStaticMarkup(createElement(BudgetSummary,{summary:buildDashboardBudget({...source,canViewFinance:false}),projectSelected:true,unavailable:false,money:String}));
  assert.match(html,/Orçamento total/); assert.match(html,/Obra/); assert.match(html,/Demais custos/); assert.match(html,/Comprometido/); assert.match(html,/—/);
  assert.doesNotMatch(html,/Distribuição do orçamento total/);
});
