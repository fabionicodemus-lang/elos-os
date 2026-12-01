import test from 'node:test';
import assert from 'node:assert/strict';
import {extractFeasibilityOnce,feasibilityChecklist,isFeasibilityChecklistQuestion,isFeasibilityDocumentFollowup,FEASIBILITY_TOOL,FEASIBILITY_TIMEOUT_MS} from './feasibility-chat.mjs';
const study={study:{name:'Teste',commission_pct:0,construction_duration_months:48},reported:{vgv:1000},unit_types:[
 {name:'Tipo A',quantity:3,private_area_m2:70,sale_price_unit:700000,barter_units:0},
 {name:'Studio',quantity:2,private_area_m2:30,barter_units:0}
],construction_areas:[{name:'Garagem',area_m2:200,total_cost:500000},{name:'Cobertura',area_m2:100}],warnings:[]};
const response={status:'completed',output:[{type:'function_call',name:FEASIBILITY_TOOL,call_id:'one',arguments:JSON.stringify(study)}],usage:{input_tokens:10000,output_tokens:500,total_tokens:10500}};

test('checklist reads saved partial lines and respects zero and alternative prices',()=>{
 const text=feasibilityChecklist(study);
 assert.match(text,/2 tipologias e 2 áreas/);
 assert.match(text,/Studio: preço de venda/);assert.match(text,/Cobertura: custo total ou por m²/);
 assert.doesNotMatch(text,/Tipo A:/);assert.doesNotMatch(text,/Garagem:/);assert.doesNotMatch(text,/Comissão \(%\)/);
 assert.match(text,/Custo total declarado/);
});
test('follow-up intent handles the actual question without stealing unrelated financial tasks',()=>{
 assert.equal(isFeasibilityChecklistQuestion('me mostre nessa janela oq falta colocar do estudo'),true);
 assert.equal(isFeasibilityChecklistQuestion('quais campos faltam?',true),true);
 assert.equal(isFeasibilityChecklistQuestion('quanto falta pagar nessa obra?',true),false);
 assert.equal(isFeasibilityChecklistQuestion('importe e complete o estudo',true),false);
 assert.equal(FEASIBILITY_TIMEOUT_MS,210000);
});
test('valid extraction persists once, returns checklist and meters one call',async()=>{
 let calls=0,writes=0;
 const result=await extractFeasibilityOnce(async()=>{calls++;return response},async(name,args)=>{writes++;assert.equal(name,FEASIBILITY_TOOL);assert.deepEqual(args,study);return {acao_preparada:true}});
 assert.equal(calls,1);assert.equal(writes,1);assert.equal(result.usage.modelCalls,1);assert.equal(result.usage.totalTokens,10500);assert.match(result.text,/Estudo preparado/);assert.match(result.text,/Studio/);
});
test('re-import follow-ups require the saved document but normal checklist and finance queries do not',()=>{
 assert.equal(isFeasibilityDocumentFollowup('Leia e importe esse estudo com todos os dados dele',true),true);
 assert.equal(isFeasibilityDocumentFollowup('Leia as páginas 3 e 4 do PDF',true),true);
 assert.equal(isFeasibilityDocumentFollowup('importe e complete o estudo',true),true);
 assert.equal(isFeasibilityDocumentFollowup('me mostre nessa janela oq falta colocar do estudo',true),false);
 assert.equal(isFeasibilityDocumentFollowup('importe esse estudo',false),false);
 assert.equal(isFeasibilityDocumentFollowup('qual o saldo da obra?',true),false);
});
test('timeout, incomplete or malformed extraction never prepares a study',async()=>{
 let writes=0;const run=async()=>{writes++;return {acao_preparada:true}};
 for(const res of [{...response,status:'incomplete'},{...response,output:[{...response.output[0],arguments:'{'}]},{...response,output:[...response.output,...response.output]}]){
  await assert.rejects(extractFeasibilityOnce(async()=>res,run),err=>err.usage.modelCalls===1);
 }
 await assert.rejects(extractFeasibilityOnce(async()=>{throw Error('timeout')},run),err=>err.usage.modelCalls===1);
 assert.equal(writes,0);
});
test('enrichment is applied before review and persistence, empty extraction is rejected',async()=>{
 const empty={study:{name:'Estudo'},reported:{},unit_types:[],construction_areas:[]};
 const res={...response,output:[{...response.output[0],arguments:JSON.stringify(empty)}]};
 let saved;
 await assert.rejects(extractFeasibilityOnce(async()=>res,async()=>{throw Error('Should not write')}),/Nenhum dado econômico/);
 const prepared=await extractFeasibilityOnce(async()=>res,async(_name,args)=>{saved=args;return {acao_preparada:true}},args=>({...args,reported:{vgv:2000000}}));
 assert.equal(saved.reported.vgv,2000000);assert.match(prepared.text,/1\/6 totais/);
});
