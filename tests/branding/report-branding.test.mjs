import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import {renderToStaticMarkup} from 'react-dom/server';
import * as logos from '../../lib/branding/logo.mjs';

const require=createRequire(import.meta.url);
const loaded={exports:{}};
const source=readFileSync(new URL('../../components/report-branding.tsx',import.meta.url),'utf8');
vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:loaded.exports,require:name=>name==='@/lib/branding/logo.mjs'?logos:require(name)});
const logo='iVBORw0KGgoAAAA';
function fixture({companyLogo=logo,projectLogo=logo}={}){
 const calls=[];
 return {calls,supabase:{from(table){const record={table,filters:{}};calls.push(record);const q={select:()=>q,eq:(key,value)=>{record.filters[key]=value;return q;},maybeSingle:async()=>({data:table==='companies'?{name:'Construtora A',report_logo_png:companyLogo}:{name:'Obra B',report_logo_png:projectLogo},error:null})};return q;}}};
}
test('report uses logos scoped to its real company and project, not selected fallback',async()=>{
 const f=fixture();const html=renderToStaticMarkup(await loaded.exports.ReportBranding({supabase:f.supabase,companyId:'company-a',companyName:'Construtora',projectId:'project-b'}));
 assert.match(html,/Logo Construtora A/);assert.match(html,/Logo Obra B/);assert.match(html,/report-branding-print/);assert.deepEqual(f.calls.map(c=>c.filters),[{id:'company-a'},{company_id:'company-a',id:'project-b'}]);
});
test('consolidated company report never queries a project; empty logos produce no blank band',async()=>{
 const f=fixture();const html=renderToStaticMarkup(await loaded.exports.ReportBranding({supabase:f.supabase,companyId:'company-a',companyName:'Construtora',projectId:null}));assert.match(html,/Logo Construtora A/);assert.doesNotMatch(html,/Logo Obra B/);assert.equal(f.calls.length,1);
 const empty=fixture({companyLogo:null,projectLogo:null});assert.equal(await loaded.exports.ReportBranding({supabase:empty.supabase,companyId:'company-a',companyName:'Construtora',projectId:'project-b'}),null);
});
