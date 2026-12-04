import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import * as catalog from '../../lib/reports/catalog.mjs';
import * as financial from '../../lib/reports/financial.mjs';
import * as renderer from '../../lib/reports/pdf.mjs';
import * as logo from '../../lib/branding/logo.mjs';
import * as format from '../../lib/reports/format.mjs';
const require=createRequire(import.meta.url);
const company='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222',project='33333333-3333-4333-8333-333333333333';
function load(path,mocks){
 const source=readFileSync(new URL(path,import.meta.url),'utf8');
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const loaded={exports:{}};vm.runInNewContext(js,{exports:loaded.exports,module:loaded,require:n=>mocks[n]??require(n),crypto:globalThis.crypto,Date,Promise,Map,Set,Response,URLSearchParams,Uint8Array,console});return loaded.exports;
}
function setup({allowed=true,uploadError=false,dbError=false}={}){
 const calls=[],files=new Map();
 const context={companyId:company,userId:user,companyName:'Empresa',activeProjectId:project,projects:[{id:project,name:'Obra'}],today:'2026-12-02',can:()=>allowed,cache:new Map(),supabase:{
  from(table){const filters={};const q={select:()=>q,eq:(k,v)=>{filters[k]=v;return q;},single:async()=>{calls.push({table,filters});return {data:{name:table==='companies'?'Empresa':'Obra',report_logo_png:null},error:dbError?{message:'failed'}:null};}};return q;},
  storage:{from(bucket){assert.equal(bucket,catalog.REPORT_BUCKET);return {upload:async(path,bytes)=>{calls.push({upload:path});if(!uploadError)files.set(path,bytes);return {error:uploadError?{message:'failed'}:null};}};}}
 }};
 const mockTools={resolveProject:()=>({project:{id:project,name:'Obra'},label:'Obra'}),loadPayables:async()=>[],loadReceivables:async()=>[],loadForecast:async()=>null};
 const mod=load('../../lib/elos-ia/report-tool.ts',{'@/lib/reports/catalog.mjs':catalog,'@/lib/reports/financial.mjs':financial,'@/lib/reports/pdf.mjs':renderer,'@/lib/branding/logo.mjs':logo,'./tools':mockTools});
 return {context,calls,files,mod};
}
const args={tipo:'recebimentos',obra:null,pessoa:null,de:null,ate:null};
test('generation authorizes before reads, uses tenant branding and saves real scoped PDF once',async()=>{
 const denied=setup({allowed:false});await assert.rejects(denied.mod.generateFinancialReport(denied.context,args,[]),/permissão/);assert.equal(denied.calls.length,0);
 const f=setup(),cards=[];
 const [a,b]=await Promise.all([f.mod.generateFinancialReport(f.context,args,cards),f.mod.generateFinancialReport(f.context,args,cards)]);
 assert.equal(a.pdf_gerado,true);assert.equal(b.pdf_gerado,true);assert.equal(cards.length,1);assert.equal(f.files.size,1);
 assert.equal(catalog.parseReportPath(cards[0].path).companyId,company);assert.equal(catalog.parseReportPath(cards[0].path).projectId,project);
 assert.equal(Buffer.from(f.files.get(cards[0].path)).subarray(0,5).toString(),'%PDF-');
 assert.deepEqual(f.calls.find(c=>c.table==='projects').filters,{company_id:company,id:project});
});
test('failed storage or branding never emits a successful PDF card',async()=>{
 for(const options of [{uploadError:true},{dbError:true}]){const f=setup(options),cards=[];await assert.rejects(f.mod.generateFinancialReport(f.context,args,cards),/Não foi possível/);assert.equal(cards.length,0);assert.equal(f.context.cache.size,0);}
});
test('download rechecks login, company, owner, financial permissions and actual project',async()=>{
 const path=`${company}/${user}/44444444-4444-4444-8444-444444444444/report-recebimentos-${project}.pdf`;
 for(const scenario of ['ok','logout','company','owner','permission','project','missing','traversal']){
  let downloaded=false;
  const access={allowed:true,can:()=>scenario!=='permission',workspace:{companyId:scenario==='company'?project:company,userId:scenario==='owner'?project:user,supabase:{from(){const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:scenario==='project'?null:{id:project,name:'Obra Ação'},error:null})};return q;},storage:{from:()=>({download:async()=>{downloaded=true;return {data:scenario==='missing'?null:new Blob(['%PDF-1.7']),error:scenario==='missing'?{}:null};}})}}}};
  const route=load('../../app/api/elos-ia/reports/route.ts',{'next/server':{NextResponse:{json:(body,init)=>new Response(JSON.stringify(body),init)}},'@/lib/supabase/server':{createClient:async()=>({auth:{getClaims:async()=>({data:{claims:{sub:scenario==='logout'?null:user}},error:null})}})},'@/lib/elos-ia/server':{resolveElosIaAccess:async()=>access},'@/lib/reports/catalog.mjs':catalog,'@/lib/reports/format.mjs':format});
  const response=await route.GET({nextUrl:new URL('https://elos.test/api/elos-ia/reports?'+new URLSearchParams({path:scenario==='traversal'?'../'+path:path,download:'1'}))});
  assert.equal(response.status,scenario==='ok'?200:scenario==='logout'?401:scenario==='traversal'?400:scenario==='missing'?404:403,scenario);
  assert.equal(downloaded,['ok','missing'].includes(scenario));assert.match(response.headers.get('cache-control'),/no-store/);
  if(scenario==='ok'){assert.equal(response.headers.get('content-type'),'application/pdf');assert.match(response.headers.get('content-disposition'),/attachment/);assert.match(response.headers.get('content-disposition'),/filename="Relatorio de recebimentos - Obra Acao - \d{4}-\d{2}-\d{2}\.pdf"; filename\*=UTF-8''Relat%C3%B3rio%20de%20recebimentos%20-%20Obra%20A%C3%A7%C3%A3o/);}
 }
});
