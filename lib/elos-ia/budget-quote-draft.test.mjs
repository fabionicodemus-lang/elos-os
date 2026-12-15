import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createRequire} from 'node:module';import ts from 'typescript';
import * as budget from './budget-draft.mjs';import * as utils from './action-utils.mjs';
const require=createRequire(import.meta.url);
function load(path,mocks={}){const code=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;const m={exports:{}};new Function('require','module','exports',code)(name=>mocks[name]??require(name),m,m.exports);return m.exports;}
const budgetTool=load('./budget-action-tool.ts',{'./budget-draft.mjs':budget,'./action-utils.mjs':utils});
const actionTools=load('./action-tools.ts',{'./material-request':{},'./budget-action-tool':budgetTool,'./sale-action-tool':{},'./feasibility-action-tool':{},'./action-utils.mjs':utils});
function fixture(rows={}){let inserted;const writes=[],filters=[];const context={companyId:'company',activeProjectId:'project',projects:[{id:'project',code:'FLOW',name:'Flow'}],attachmentNames:['Orcamento.xlsx'],turnId:'turn',userId:'user',persona:'engenharia',can:()=>true,supabase:{from:table=>{let q;q=new Proxy({},{get:(_,key)=>key==='then'?resolve=>Promise.resolve({data:rows[table]??[],error:null}).then(resolve):key==='insert'?data=>{writes.push(table);inserted=data;return q}:key==='single'?async()=>({data:{id:'proposal'},error:null}):key==='eq'?(...values)=>{filters.push([table,...values]);return q}:()=>q});return q;},rpc:async()=>({error:null})}};return {context,writes,filters,get inserted(){return inserted;}};}

test('budgets keep missing fields blank, preserve zero/decimals/hierarchy and flag conflicting totals',()=>{
 const d=budget.normalizeBudgetDraft({items:[{description:'Concreto',quantity:1.25,material_unit_cost:0,unit_price:100,document_total:125}],groups:[{code:'1',name:'Estrutura',parent_code:'1'}]});
 assert.equal(d.area_m2,null);assert.equal(d.items[0].labor_unit_cost,null);assert.equal(d.items[0].material_unit_cost,0);assert.equal(d.items[0].quantity,1.25);
 const issues=budget.budgetDraftIssues(d);assert.ok(issues.errors.some(s=>s.includes('hierarquia')));assert.equal(issues.warnings.length,2);
 assert.equal(budget.budgetItemUnitCost(budget.normalizeBudgetDraft({items:[{unit_price:42.123456}]}).items[0]),42.123456);
});
test('construction budget prepares only a proposal and preserves every row/group for native review',async()=>{
 const f=fixture();const result=await budgetTool.prepareBudget(f.context,{arquivo_origem:'Orcamento.xlsx',name:'Executivo',groups:[{code:'1',name:'Estrutura'}],items:[{description:'Concreto',unit:'m3',quantity:10.5,unit_price:550},{description:'Serviço sem quantidade',unit_price:0}]});
 assert.equal(result.acao_preparada,true);assert.deepEqual(f.writes,['ai_action_proposals']);assert.equal(f.inserted.payload.items.length,2);assert.equal(f.inserted.payload.groups.length,1);assert.equal(f.inserted.payload.items[1].quantity,null);assert.equal(f.inserted.action_type,'engineering_budget_create');assert.ok(result.avisos.length);
 await assert.rejects(budgetTool.prepareBudget(f.context,{arquivo_origem:'Outro.xlsx',items:[{}]}),/origem/);
});
test('unknown quotation/supplier/items still open a complete proposal; no dates, quantities or technical approval are invented',async()=>{
 const f=fixture();const result=await actionTools.runElosIaActionTool(f.context,['preparar_cotacao_fornecedor'],'preparar_cotacao_fornecedor',{fornecedor:'Loja Nova',itens:[{item:'Areia',quantidade:10,preco_unitario:120},{item:'Cimento',quantidade:null,preco_unitario:null}],frete_total:50});
 assert.equal(result.acao_preparada,true);assert.deepEqual(f.writes,['ai_action_proposals']);assert.equal(f.inserted.payload.quotationId,null);assert.equal(f.inserted.payload.supplierId,null);assert.equal(f.inserted.payload.proposalDate,null);assert.equal(f.inserted.payload.items.length,2);assert.equal(f.inserted.payload.items[1].quantity_offered,null);assert.equal(f.inserted.payload.items[1].unit_price,null);assert.equal(f.inserted.payload.items[0].meets_specification,false);assert.equal(f.inserted.payload.items.reduce((sum,r)=>sum+r.freight_amount,0),50);
});
test('matched supplier quote retains source quantity above requested instead of silently clamping or discarding it',async()=>{
 const f=fixture({procurement_material_quotations:[{id:'q',quotation_number:'COT1',title:'Materiais'}],procurement_material_quotation_suppliers:[{supplier_id:'s',supplier_name:'Loja'}],procurement_material_quotation_items:[{id:'i',input_code:'A',input_name:'Areia',quantity_to_quote:10}]});
 const result=await actionTools.runElosIaActionTool(f.context,['preparar_cotacao_fornecedor'],'preparar_cotacao_fornecedor',{fornecedor:'Loja',itens:[{item:'Areia',quantidade:15,preco_unitario:100}]});assert.equal(result.acao_preparada,true);assert.equal(f.inserted.payload.items[0].quantity_offered,15);assert.equal(f.inserted.payload.items[0].quotation_item_id,'i');
 for(const table of ['procurement_material_quotation_suppliers','procurement_material_quotation_items'])assert.ok(f.filters.some(v=>v[0]===table&&v[1]==='company_id'&&v[2]==='company'));
});
test('preparation enforces current permissions before doing any write',async()=>{
 const f=fixture();f.context.can=()=>false;const result=await actionTools.runElosIaActionTool(f.context,['preparar_orcamento_obra'],'preparar_orcamento_obra',{items:[{}]});assert.match(result.erro,/permissão/);assert.equal(f.writes.length,0);
});
test('native budget and supplier forms render extracted values as editable fields without saving on open',()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');let saves=0;const action=async()=>{saves++;return {error:null};};
 const {BudgetForm}=load('../../app/engenharia/orcamentos/nova/budget-form.tsx',{'@/lib/elos-ia/budget-draft.mjs':budget,'./actions':{saveNativeBudget:action}});
 const initial=budget.normalizeBudgetDraft({code:'ORC-FLOW',name:'Executivo',version:'R01',items:[{description:'Concreto bombeado',unit:'m3',quantity:10.5,unit_price:550}]});
 const html=renderToStaticMarkup(React.createElement(BudgetForm,{initial,projectId:'project',requestId:'request',proposalId:'proposal'}));assert.match(html,/value="Concreto bombeado"/);assert.match(html,/value="10.5"/);assert.match(html,/value="550"/);assert.match(html,/Salvar revisão em rascunho/);
 const {SupplierOfferForm}=load('../../app/suprimentos/orcamentos-materiais/quotation-client.tsx',{'./actions':{saveNativeSupplierOffer:action,saveMaterialSupplierOffer:action,saveMaterialQuotation:action,approveMaterialQuotation:action}});
 const offerHtml=renderToStaticMarkup(React.createElement(SupplierOfferForm,{quotationId:'',supplier:{supplier_id:'',supplier_name:'Loja'},items:[],native:{id:'proposal',payload:{supplierName:'Loja',proposalNumber:'PROP-12',paymentTerms:'30 dias',items:[{item_name:'Areia',quantity_offered:15,unit_price:123.45,meets_specification:false}]},quotations:[],invites:[],quotationItems:[],offers:[]}}));assert.match(offerHtml,/value="PROP-12"/);assert.match(offerHtml,/value="30 dias"/);assert.match(offerHtml,/value="123.45"/);assert.match(offerHtml,/name="proposal_date"[^>]*value=""/);assert.equal(saves,0);
});

test('budget documents are not hijacked by an earlier feasibility discussion',async()=>{
 const {isFeasibilityImportRequest}=await import('./feasibility-import.mjs');
 for(const question of ['importe o orçamento de obra','importar orçamento de materiais','cadastrar orçamento analítico','preencher cotação'])assert.equal(isFeasibilityImportRequest(question,['orcamento.xlsx'],'estudo de viabilidade',true),false,question);
 assert.equal(isFeasibilityImportRequest('importe essa planilha',['orcamento_de_obra.xlsx'],'estudo de viabilidade',true),false);
 assert.equal(isFeasibilityImportRequest('importe o estudo de viabilidade',['orcamento.xlsx'],'',false),true);
});
