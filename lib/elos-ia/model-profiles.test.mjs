import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as costs from './usage-cost.mjs';
import * as routing from './model-routing.mjs';
function config(env){
 const exports={};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('./config.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:name=>name==='./model-routing.mjs'?routing:costs,process:{env}});
 return exports.getElosIaConfig;
}
test('document model is opt-in and does not change normal questions',()=>{
 const get=config({ELOS_IA_DOCUMENT_MODEL:'gpt-6.2-sol',ELOS_IA_DOCUMENT_REASONING_EFFORT:'medium',ELOS_IA_INPUT_USD_PER_1M:'.1'});
 assert.equal(get().model,'gpt-6-luna');
 const doc=get({hasAttachments:true});assert.equal(doc.model,'gpt-6.2-sol');assert.equal(doc.reasoningEffort,'medium');assert.equal(doc.rates.input,2);assert.equal(doc.rates.output,10);
 assert.equal(config({})({hasAttachments:true}).model,'gpt-6-luna');
});
test('automatic routing uses the agreed models, including correct tariffs',()=>{
 const exports={};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('./config.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:name=>name==='./model-routing.mjs'?routing:costs,process:{env:{ELOS_IA_MODEL:'gpt-6-luna',ELOS_IA_INPUT_USD_PER_1M:'0.01'}}});
 const get=exports.getRoutedElosIaConfig;
 for(const [question,attachment,expected,price] of [
  ['Quais parcelas estão vencidas?',false,'gpt-6-luna',.1],
  ['Quantos contratos estão ativos?',false,'gpt-6-luna',.1],
  ['Lance esse estudo de viabilidade',true,'gpt-6.1-terra',1],
  ['Compare o custo previsto com o realizado',false,'gpt-6.2-sol',2],
  ['Audite as divergências do estudo',false,'gpt-6.2-astra',8],
  ['Confira as divergências do estudo',false,'gpt-6.2-astra',8],
  ['Quanto vou lucrar neste empreendimento?',false,'gpt-6.2-sol',2],
  ['Faça uma revisão independente deste PDF',true,'gpt-6.2-astra',8],
 ]) {
  const cfg=get(routing.selectModelProfile(question,attachment));
  assert.equal(cfg.model,expected);assert.equal(cfg.rates.input,price);
 }
 assert.equal(routing.selectModelProfile('E o próximo mês?',false,[{role:'user',content:'Analise meu caixa'}]),'analysis');
});
test('document tariff override is explicit, never inherited from cheaper base model',()=>{
 const get=config({ELOS_IA_DOCUMENT_MODEL:'gpt-6.2-astra',ELOS_IA_DOCUMENT_INPUT_USD_PER_1M:'8',ELOS_IA_INPUT_USD_PER_1M:'.01'});
 assert.equal(get({hasAttachments:true}).rates.input,8);assert.equal(get().rates.input,.01);
});
