import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as costs from './usage-cost.mjs';
function config(env){
 const exports={};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('./config.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:()=>costs,process:{env}});
 return exports.getElosIaConfig;
}
test('document model is opt-in and does not change normal questions',()=>{
 const get=config({ELOS_IA_DOCUMENT_MODEL:'gpt-6.2-sol',ELOS_IA_DOCUMENT_REASONING_EFFORT:'medium',ELOS_IA_INPUT_USD_PER_1M:'.1'});
 assert.equal(get().model,'gpt-6-luna');
 const doc=get({hasAttachments:true});assert.equal(doc.model,'gpt-6.2-sol');assert.equal(doc.reasoningEffort,'medium');assert.equal(doc.rates.input,2);assert.equal(doc.rates.output,10);
 assert.equal(config({})({hasAttachments:true}).model,'gpt-6-luna');
});
test('document tariff override is explicit, never inherited from cheaper base model',()=>{
 const get=config({ELOS_IA_DOCUMENT_MODEL:'gpt-6.2-astra',ELOS_IA_DOCUMENT_INPUT_USD_PER_1M:'8',ELOS_IA_INPUT_USD_PER_1M:'.01'});
 assert.equal(get({hasAttachments:true}).rates.input,8);assert.equal(get().rates.input,.01);
});
