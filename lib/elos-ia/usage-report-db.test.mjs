import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const migration=name=>readFileSync(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('private usage report aggregates costs and prevents tenant access or fabricated logs',async()=>{
 const db=new PGlite(),a=id(1),b=id(2),u=id(3);
 try {
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
   create function public.is_platform_admin() returns boolean language sql stable as $$select current_setting('test.platform',true)='yes'$$;
   create table companies(id uuid primary key,name text);
   create table ai_usage_log(company_id uuid,created_by uuid,model text,status text,input_tokens int,cached_input_tokens int,output_tokens int,total_tokens int,model_calls int,created_at timestamptz);
   grant select,insert on ai_usage_log to authenticated;
   create function ai_usage_totals(uuid) returns int language sql as $$select 1$$;
   grant usage on schema auth to authenticated;
   insert into companies values('${a}','AR teste'),('${b}','Bossa teste');
   select set_config('test.uid','${u}',false),set_config('test.platform','yes',false);`);
  await db.exec(migration('20261130170000_ai_usage_reporting.sql'));
  await db.exec(`insert into ai_usage_log values
   ('${a}','${u}','gpt-6.1-terra','ok',50000,0,5000,55000,2,now(),null),
   ('${a}','${u}','gpt-6-luna','error',10000,0,1000,11000,1,now(),0.0015),
   ('${b}','${u}','gpt-6.2-sol','ok',50000,0,5000,55000,1,now(),0.15),
   ('${a}','${u}','gpt-6.2-astra','ok',50000,0,5000,55000,1,now()-interval '2 months',0.6);`);
  const report=async()=>(await db.query("select ai_usage_company_report(date_trunc('month',now() at time zone 'America/Sao_Paulo')::date) v")).rows[0].v;
  await db.exec('set role authenticated');
  const r=await report();assert.equal(r.count,2);assert.equal(r.totals.requests,3);assert.equal(r.totals.tokens,121000);assert.equal(r.totals.usd,.2265);
  const ar=r.companies.find(c=>c.id===a);assert.equal(ar.requests,2);assert.equal(ar.usd,.0765);assert.equal(ar.failures,1);assert.equal(ar.reconstructed,1);
  await db.exec("select set_config('test.platform','no',false)");
  await assert.rejects(report(),/Sem acesso/);
  await assert.rejects(db.query("select ai_usage_company_report(date_trunc('month',now() at time zone 'America/Sao_Paulo')::date,$1)",[a]),/Sem acesso/);
  await assert.rejects(db.query('select * from ai_usage_totals_with_cost($1,$2)',[a,u]),/permission denied/);
  await db.exec('reset role;set role service_role');
  const q=(await db.query('select * from ai_usage_totals_with_cost($1,$2)',[a,u])).rows[0];
  assert.equal(Number(q.company_cost_usd_month),.0765);assert.equal(Number(q.company_tokens_month),66000);
  await db.exec('reset role');await db.exec(migration('20261130170100_ai_usage_private.sql'));await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from ai_usage_log'),/permission denied/);
  await assert.rejects(db.query('select ai_usage_totals($1)',[a]),/permission denied/);
  await assert.rejects(db.query("insert into ai_usage_log(company_id) values($1)",[a]),/permission denied/);
  await db.exec("select set_config('test.platform','yes',false)");assert.equal((await report()).totals.requests,3);
 } finally {await db.close()}
});
