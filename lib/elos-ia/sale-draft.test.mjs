import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import * as sale from './sale-draft.mjs';import * as utils from './action-utils.mjs';
const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('./sale-action-tool.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:name=>name==='./sale-draft.mjs'?sale:name==='./action-utils.mjs'?utils:{fetchAllRows:async load=>load(0,999)},Error});
test('sale facts preserve absent values, dates, correction and every buyer/unit/installment',()=>{
 const d=sale.normalizeSaleDraft({sale_date:'2026-02-30',total_amount:1000,buyers:[{name:'A',ownership_percent:0},{name:'B'}],units:[{code:'101'},{code:'102'}],installments:[{amount:0,due_date:'2026-12-10'},{amount:1000}],adjustment:{reason:'CUB-SC'} });
 assert.equal(d.sale_date,'');assert.equal(d.commission_pct,null);assert.equal(d.buyers[0].ownership_percent,0);assert.equal(d.buyers[1].ownership_percent,null);assert.equal(d.adjustment.mode,'');assert.equal(d.installments[0].amount,0);assert.equal(d.installments[1].due_date,'');assert.equal(d.units.length,2);
 assert.equal(sale.exactUniqueFact('101',[{id:'a',code:'101'},{id:'b',code:'101'}],['code']),'');assert.equal(sale.exactUniqueFact('10',[{id:'a',code:'101'}],['code']),'');
});
test('contract preparation writes only a review proposal, resolves unique tenant facts, and opens native sale',async()=>{
 let inserted;const touched=[];
 const rows={clients:[{id:'client',name:'Comprador',tax_id:'123.456.789-01'}],units:[{id:'unit',code:'101'}],correction_indices:[{id:'cub',name:'CUB-SC'}]};
 const context={companyId:'company',activeProjectId:'project',projects:[{id:'project',name:'Flow',code:'FLOW'}],turnId:'turn',persona:'diretoria',userId:'user',attachmentNames:['Contrato.pdf'],supabase:{from:table=>{let q;q=new Proxy({},{get:(_,k)=>k==='then'?resolve=>Promise.resolve({data:rows[table]??[],error:null}).then(resolve):k==='insert'?data=>{touched.push(table);inserted=data;return q}:k==='single'?async()=>({data:{id:'proposal'},error:null}):()=>q});return q;},rpc:async()=>({error:null})}};
 const result=await exports.prepareSale(context,{buyers:[{name:'Comprador',tax_id:'12345678901'}],units:[{code:'101'}],installments:[{description:'Entrada',amount:1000,due_date:'2026-12-10'}],adjustment:{mode:'phased',pre_index:'CUB-SC'}});
 assert.deepEqual(touched,['ai_action_proposals']);assert.equal(inserted.payload.buyers[0].client_id,'client');assert.equal(inserted.payload.units[0].unit_id,'unit');assert.equal(inserted.payload.adjustment.pre_index_id,'cub');assert.equal(inserted.payload.total_amount,null);assert.equal(result.pagina_revisao,'/comercial/vendas/nova?proposta_ia=proposal');
 await assert.rejects(exports.prepareSale(context,{arquivo_origem:'outra.pdf'}),/não pertence/);
});

test('explicit installment series expand monthly dates without shifting later due days',()=>{
 const rows=sale.expandInstallmentSeries({description:'Mensal',count:3,interval_months:1,first_due_date:'2027-01-31',amount:1000,category:'monthly'});
 assert.deepEqual(rows.map(r=>r.due_date),['2027-01-31','2027-02-28','2027-03-31']);assert.equal(rows.reduce((n,r)=>n+r.amount,0),3000);assert.throws(()=>sale.expandInstallmentSeries({count:3,amount:1000}),/incompleta/);
});
