import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import * as imports from './feasibility-import.mjs';
import * as chat from './feasibility-chat.mjs';
import * as workbook from './feasibility-workbook.mjs';
import * as structured from './feasibility-structured-workbook.mjs';
import * as loop from './agent-loop.mjs';
import * as utils from './action-utils.mjs';
import {structuredWorkbook,workbookBytes} from '../../tests/fixtures/structured-feasibility.mjs';

function load(file,dependencies={},globals={}){
 const exports={};
 const source=ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(source,{exports,require:name=>{
  if(dependencies[name])return dependencies[name];
  // Unused tool families expose empty schemas and never claim this action.
  return new Proxy({},{get:(_,key)=>key.startsWith('is')?()=>false:key.endsWith('Label')?()=>key:()=>[]});
 },Error,Date,Intl,Map,Set,Uint8Array,crypto:{randomUUID},console:{error:()=>{}},...globals});
 return exports;
}
const provider=load('./openai.ts');
const preparation=load('./feasibility-action-tool.ts',{'./feasibility-import.mjs':imports,'./action-utils.mjs':utils});

function harness({apiKey='test',quotaAllowed=true,permission=true,book=structuredWorkbook(),files=['Viabilidade.xlsx'],role='admin',workspaceId='one'}={}){
 const projects=[{id:'one',name:'Projeto Teste',code:'TST'}],proposals=[],calls=[],metering=[],queries=[];
 const bytes=workbookBytes(book);
 const supabase={
  storage:{from:()=>({download:async()=>({data:new Blob([bytes]),error:null})})},
  rpc:async()=>({error:null}),
  from:table=>{
   let inserted=null;const filters=[];queries.push({table,filters});
   const data=()=>table==='projects'?projects:table==='profiles'?{full_name:'Tester'}:table==='role_permissions'?[{permission_key:'ai.assistant.use'}]:proposals;
   let query;query=new Proxy({},{get:(_,key)=>{
    if(key==='then')return resolve=>Promise.resolve({data:data(),error:null}).then(resolve);
    if(key==='insert')return row=>{inserted={status:'pending_review',...row,id:'proposal'};return query};
    if(key==='single')return async()=>{proposals.push(inserted);return {data:{id:'proposal'},error:null}};
    if(key==='maybeSingle')return async()=>({data:data(),error:null});
    if(key==='eq')return (...args)=>{filters.push(args);return query};
    return ()=>query;
   }});return query;
  },
 };
 const workspace={supabase,companyId:'company',projectId:workspaceId,userId:'user',email:'test@example.com',company:{name:'Empresa teste'},roleKey:role,role:{id:'role',name:'Teste'}};
 const server=load('./server.ts',{
  './feasibility-import.mjs':imports,'./feasibility-chat.mjs':chat,'./feasibility-workbook.mjs':workbook,'./feasibility-structured-workbook.mjs':structured,'./agent-loop.mjs':loop,
  '@/lib/workspace':{resolveActiveWorkspace:async()=>workspace},
  './config':{getRoutedElosIaConfig:()=>({apiKey,maxQuestionChars:10000,model:'test',maxRounds:1,turnTokenBudget:5000})},
  './model-routing.mjs':{selectModelProfile:()=> 'import'},
  './openai':{...provider,createOpenAiResponse:async()=>{calls.push('model');throw new provider.OpenAiRequestError('credit exhausted',429,'credit_balance_exhausted')}},
  './personas':{getElosIaPersona:()=>({key:'diretoria',tools:[]}),buildElosIaInstructions:()=>''},
  './usage':{loadElosIaUsage:async()=>({}),checkElosIaQuota:()=>({allowed:quotaAllowed,message:'Limite de tokens atingido'}),quotaView:()=>({}),estimateElosIaUsageCost:()=>0,recordElosIaUsage:async value=>{metering.push(value)}},
  './attachments':{parseElosIaAttachments:()=>files,registerElosIaAttachments:async()=>files.map((fileName,i)=>({id:String(i),fileName,path:fileName})),elosIaAttachmentContent:()=>[],ELOS_IA_ATTACHMENT_BUCKET:'documents'},
  './action-tools':{elosIaActionToolsForPersona:()=>permission?[chat.FEASIBILITY_TOOL]:[],elosIaActionToolSchemas:()=>[{name:chat.FEASIBILITY_TOOL}],isElosIaActionTool:name=>name===chat.FEASIBILITY_TOOL,elosIaActionToolLabel:()=> 'Estudo',runElosIaActionTool:async(context,allowed,name,args)=>{
   assert.ok(allowed.includes(name));assert.equal(context.can('commercial.incorporation.manage'),true);
   return preparation.prepareFeasibility(context,args);
  }},
  './visuals.mjs':{buildElosIaVisuals:()=>[]},
 });
 return {run:question=>server.answerElosIaQuestion({persona:'diretoria',question:question??'Importar esse estudo de viabilidade para usarmos no Projeto Teste',history:[],attachments:files}),proposals,calls,metering,queries};
}
test('server imports the structured workbook without an API key or token quota and returns the native review card',async()=>{
 const h=harness({apiKey:'',quotaAllowed:false});const response=await h.run();
 assert.equal(response.ok,true);assert.equal(response.actions.length,1);assert.equal(h.calls.length,0);
 assert.equal(h.proposals.length,1);const proposal=h.proposals[0];
 assert.equal(proposal.status,'pending_review');assert.equal(proposal.company_id,'company');assert.equal(proposal.project_id,'one');
 assert.equal(proposal.payload.unit_types.length,62);assert.equal(proposal.payload.reported.margin_pct,25);
 assert.equal(h.metering[0].usage.totalTokens,0);assert.equal(h.metering[0].usage.modelCalls,0);
 assert.ok(h.queries.every(q=>!['commercial_feasibility_studies','sales','receivables'].includes(q.table)));
 assert.ok(h.queries.filter(q=>q.table==='projects'||q.table==='ai_action_proposals').every(q=>q.filters.some(([key,value])=>key==='company_id'&&value==='company')||q.filters.length===0));
});
test('structured import still requires commercial permission and an available action for the persona',async()=>{
 for(const options of [{permission:false},{role:'member'}]){
  const h=harness(options);const response=await h.run();assert.equal(response.status,403);assert.equal(h.calls.length,0);assert.equal(h.proposals.length,0);
 }
});
test('extra instructions and mixed attachments require interpretation; credit errors remain visible',async()=>{
 for(const options of [{files:['Viabilidade.pdf']},{files:['Viabilidade.xlsx','Complemento.pdf']},{},]){
  const h=harness(options);const response=await h.run(options.files?undefined:'Importe o estudo usando comissão de 7%');
  assert.equal(response.ok,false);assert.match(response.error,/saldo de créditos/);assert.doesNotMatch(response.error,/arquivo pode ser reenviado/);
  assert.equal(h.calls.length,1);assert.equal(h.proposals.length,0);
 }
});
test('ambiguous scenarios do not use direct import and malformed templates never create partial proposals',async()=>{
 const scenarios=structuredWorkbook();scenarios.Sheets.memoria_auxiliar.A1.v='Cenário alternativo';
 const h=harness({book:scenarios});assert.equal((await h.run()).ok,false);assert.equal(h.calls.length,1);assert.equal(h.proposals.length,0);
 const invalid=structuredWorkbook();invalid.Sheets.study.C3.v=101;
 const bad=harness({book:invalid});const response=await bad.run();assert.equal(response.status,422);assert.match(response.error,/Percentual inválido/);assert.equal(bad.calls.length,0);assert.equal(bad.proposals.length,0);
});
test('unstructured documents retain the API configuration and local quota gates',async()=>{
 for(const options of [{apiKey:'',status:503},{quotaAllowed:false,status:429}]){
  const h=harness({...options,files:['Viabilidade.pdf']});assert.equal((await h.run()).status,options.status);assert.equal(h.calls.length,0);assert.equal(h.proposals.length,0);
 }
});
test('provider distinguishes exhausted credits, rate limits and invalid keys in document errors',async()=>{
 const response={ok:false,status:429,json:async()=>({error:{message:'No credits',code:'credit_balance_exhausted'}})};
 const api=load('./openai.ts',{}, {fetch:async()=>response,AbortSignal});
 let caught;try{await api.createOpenAiResponse({config:{apiKey:'test'},instructions:'',input:[],tools:[],toolChoice:'auto'})}catch(error){caught=error}
 assert.equal(caught.code,'credit_balance_exhausted');assert.match(api.friendlyOpenAiError(caught,true),/saldo de créditos/);
 assert.match(provider.friendlyOpenAiError(new provider.OpenAiRequestError('',429,'rate_limit_exceeded'),true),/limitando as chamadas/);
 assert.match(provider.friendlyOpenAiError(new provider.OpenAiRequestError('',401,null),true),/chave.*inválida/);
});
