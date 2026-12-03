import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const read = p => readFileSync(new URL('../../supabase/migrations/' + p, import.meta.url), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('study deletion preserves history and protects approved bases and tenant boundaries', async t => {
 const db = new PGlite();
 const [uid,company,other,project,otherProject] = [1,2,3,4,5].map(id);
 try {
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;
 create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table companies(id uuid primary key);create table legal_entities(id uuid primary key,company_id uuid,unique(company_id,id));
 create table projects(id uuid primary key,company_id uuid,name text);create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key,bucket_id text,name text);alter table storage.objects enable row level security;
 create function has_company_permission(c uuid,p text) returns boolean language sql stable as $$select auth.uid() is not null and c=nullif(current_setting('test.company',true),'')::uuid and coalesce(current_setting('test.deny',true),'')<>p$$;
 grant usage on schema public,auth,storage to authenticated;
 insert into auth.users values('${uid}');insert into companies values('${company}'),('${other}');insert into projects values('${project}','${company}','Flow teste'),('${otherProject}','${other}','Outra obra');
 select set_config('test.uid','${uid}',false),set_config('test.company','${company}',false);`);
 for(const f of ['20261014062000_commercial_feasibility_studies.sql','20261014062100_commercial_feasibility_integrity.sql','20261014194000_feasibility_managed_assumptions.sql','20261014195500_feasibility_managed_assumptions_integrity.sql','20261014203000_feasibility_cub_baseline.sql','20261014100000_elos_ia_safe_write.sql','20261127201837_ai_feasibility_review.sql'])await db.exec(read(f));

 await db.exec(read('20261130150000_ai_feasibility_partial_rows.sql'));
 await db.exec(`create table development_cost_budgets(id uuid primary key default gen_random_uuid(),company_id uuid,source_study_id uuid references commercial_feasibility_studies(id));`);
 await db.exec(read('20261203202704_feasibility_study_deletion.sql'));
 // The deployment may be safely retried.
 await db.exec(read('20261203202704_feasibility_study_deletion.sql'));
 await db.exec('set role authenticated');
 const q = (s,p=[]) => db.query(s,p);
 const val = async(s,p=[]) => (await q(s,p)).rows[0]?.v;
 const create = () => val("insert into commercial_feasibility_studies(company_id,name,created_by) values($1,'Estudo teste',$2) returning id v",[company,uid]);
 const remove = (study,c=company) => q('select commercial_delete_feasibility_study($1,$2)',[c,study]);
 const visible = study => val('select count(*)::integer v from commercial_feasibility_studies where id=$1',[study]);
 let removed;
 await t.test('draft with saved preview metrics disappears and cannot be edited or approved', async () => {
  removed=await create();
  await q("update commercial_feasibility_studies set approved_metrics='{}',approved_cashflow='[]' where id=$1",[removed]);
  await q("insert into commercial_feasibility_unit_types(company_id,study_id,name,quantity,private_area_m2,sale_price_m2,barter_units) values($1,$2,'Tipo',2,50,10000,0)",[company,removed]);
  await remove(removed);assert.equal(await visible(removed),0);
  await remove(removed); // repeated confirmation is idempotent
  assert.equal((await q("update commercial_feasibility_studies set name='Ataque' where id=$1 returning id",[removed])).rows.length,0);
  await assert.rejects(q('select commercial_convert_feasibility_study($1)',[removed]),/não encontrado/);
  await assert.rejects(q("insert into commercial_feasibility_unit_types(company_id,study_id,name,quantity,private_area_m2,sale_price_m2,barter_units) values($1,$2,'Tipo',2,50,10000,0)",[company,removed]),/excluído|imutáveis/);
  await db.exec('reset role');
  assert.equal(await val('select deleted_by v from commercial_feasibility_studies where id=$1',[removed]),uid);
  assert.equal(await val('select count(*)::integer v from commercial_feasibility_unit_types where study_id=$1',[removed]),1);
  assert.equal(await val('select count(*)::integer v from commercial_feasibility_sales_velocities where study_id=$1',[removed]),1);
  await assert.rejects(q('update commercial_feasibility_studies set deleted_at=null,deleted_by=null where id=$1',[removed]),/excluído/);
  await db.exec('set role authenticated');
 });
 await t.test('deleted codes can be reused while live duplicates remain blocked',async()=>{
  const s=await create();await q("update commercial_feasibility_studies set code='PAR' where id=$1",[s]);
  const duplicate=await create();await assert.rejects(q("update commercial_feasibility_studies set code='par' where id=$1",[duplicate]),/unique constraint/);
  await remove(s);await q("update commercial_feasibility_studies set code='par' where id=$1",[duplicate]);assert.equal(await visible(duplicate),1);
 });
 await t.test('rejected, unapproved study can also be deleted',async()=>{
  const s=await create();await q("update commercial_feasibility_studies set status='rejected' where id=$1",[s]);await remove(s);assert.equal(await visible(s),0);
 });
 await t.test('approval metadata and project linkage each block deletion', async()=>{
  for(const [field,value] of [['approved_at','2026-12-03'],['approved_by',uid],['converted_project_id',project]]){
   const s=await create();await q(`update commercial_feasibility_studies set ${field}=$1 where id=$2`,[value,s]);
   await assert.rejects(remove(s),/aprovado|base/);assert.equal(await visible(s),1);
  }
 });
 await t.test('referenced bases cannot be deleted even when status is stale',async()=>{
  const s=await create();await q("insert into commercial_development_profiles(company_id,project_id,baseline_study_id,baseline_metrics,baseline_cashflow,approved_at) values($1,$2,$3,'{}','[]',now())",[company,project,s]);
  await assert.rejects(remove(s),/base/);assert.equal(await visible(s),1);
  const b=await create();await db.exec('reset role');await q('insert into development_cost_budgets(company_id,source_study_id) values($1,$2)',[company,b]);await db.exec('set role authenticated');
  await assert.rejects(remove(b),/base/);assert.equal(await visible(b),1);
  await assert.rejects(q("insert into commercial_development_profiles(company_id,project_id,baseline_study_id,baseline_metrics,baseline_cashflow,approved_at) values($1,$2,$3,'{}','[]',now())",[company,otherProject,removed]),/excluído/);
 });
 await t.test('tenant, permission, anonymous and direct-write bypasses are refused',async()=>{
  const s=await create();await assert.rejects(remove(s,other),/permissão/);
  await q("select set_config('test.company',$1,false)",[other]);await assert.rejects(remove(s,other),/não encontrado/);await q("select set_config('test.company',$1,false)",[company]);
  await q("select set_config('test.deny','commercial.incorporation.manage',false)");await assert.rejects(remove(s),/permissão/);await q("select set_config('test.deny','',false)");
  await assert.rejects(q('update commercial_feasibility_studies set deleted_at=now(),deleted_by=$1 where id=$2',[uid,s]),/row-level security/);
  await assert.rejects(q('delete from commercial_feasibility_studies where id=$1',[s]),/permission denied/);
  await db.exec('reset role;set role anon');await assert.rejects(remove(s),/permission denied/);await db.exec('reset role;set role authenticated');assert.equal(await visible(s),1);
 });
 await t.test('imported study deletion retains document and revision history and cannot be revised/recreated',async()=>{
  const data={study:{name:'Importado',land_cash_amount:100000},unit_types:[{name:'Tipo',quantity:2,private_area_m2:50,sale_price_m2:10000,barter_units:0}],construction_areas:[{name:'Lazer',area_m2:100,cost_m2:2000}]};
  const p=await val("insert into ai_action_proposals(company_id,project_id,turn_id,persona,action_type,required_permission,title,payload,preview,created_by) values($1,$2,gen_random_uuid(),'diretoria','commercial_feasibility_import','spoof','Teste',$3,'{}',$4) returning id v",[company,project,data,uid]);
  const imported=await val('select ai_confirm_feasibility_import($1,$2,$3) v',[company,p,data]);
  await q('select ai_revise_feasibility_import($1,$2,1,$3)',[company,imported.study_id,data]);
  await remove(imported.study_id);assert.equal(await visible(imported.study_id),0);
  assert.equal(await val('select count(*)::integer v from commercial_feasibility_imports where study_id=$1',[imported.study_id]),1);
  assert.equal(await val('select count(*)::integer v from commercial_feasibility_import_revisions where study_id=$1',[imported.study_id]),1);
  await assert.rejects(q('select ai_revise_feasibility_import($1,$2,2,$3)',[company,imported.study_id,data]),/excluído|alterações posteriores/);
  const repeated=await val('select ai_confirm_feasibility_import($1,$2,$3) v',[company,p,data]);assert.equal(repeated.status,'deleted');assert.equal(repeated.href,undefined);assert.equal(await visible(imported.study_id),0);
 });
 } finally { await db.close(); }
});
