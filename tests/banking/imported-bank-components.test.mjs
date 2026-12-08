import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('imported bank composition preserves cash and credits with tenant and amount guards',async t=>{
 const db=new PGlite();
 try {
 await db.exec(`create role authenticated;create role anon;create role service_role;create schema auth;create schema finance_private;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select null::uuid$$;
 create function is_company_member(uuid) returns boolean language sql as $$select $1=nullif(current_setting('test.company',true),'')::uuid$$;
 create function has_company_permission(uuid,text) returns boolean language sql as $$select is_company_member($1)$$;
 create table companies(id uuid primary key);
 create table projects(id uuid primary key,company_id uuid);
 create table receivables(id uuid primary key,company_id uuid,project_id uuid,source_id text);
 create table payables(like receivables including all);
 create table finance_bank_transactions(id uuid primary key,company_id uuid,project_id uuid,bank_account_id uuid,amount numeric,direction text,transaction_date date,status text,source_system text,source_id text,receivable_id uuid,payable_id uuid,notes text);
 create table eobra_source_events(id uuid primary key,company_id uuid,project_id uuid,entity text,kind text,posting_policy text,receivable_id uuid,payable_id uuid,bank_transaction_id uuid,source_host text,source_id text,amount numeric);
 create table finance_imported_credit_balances(id uuid primary key,company_id uuid,project_id uuid,source_host text,source_id text,source_installment_id text,direction text,original_amount numeric,balance_amount numeric);
 create table audit_log(event text);
 create function security_audit_row_change() returns trigger language plpgsql as $$begin insert into audit_log values(tg_op);return new;end;$$;
 insert into companies values('${id(1)}'),('${id(2)}');
 insert into projects values('${id(3)}','${id(1)}'),('${id(4)}','${id(2)}');
 insert into receivables values('${id(5)}','${id(1)}','${id(3)}','example.eobra.com.br|receivable|P1');
 insert into finance_bank_transactions values('${id(6)}','${id(1)}',null,'${id(7)}',100,'credit','2026-01-02','posted','eobra_bank_statement','example.eobra.com.br|B1',null,null,'original');
 insert into eobra_source_events values('${id(8)}','${id(1)}','${id(3)}','settlement','payment','historical_source_only','${id(5)}',null,null,'example.eobra.com.br','E1',90);
 insert into finance_imported_credit_balances values('${id(9)}','${id(1)}','${id(3)}','example.eobra.com.br','C1','P1','receivable',10,10);
 select set_config('test.company','${id(1)}',false);grant usage on schema public to authenticated,anon;`);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261208150000_imported_bank_components.sql',import.meta.url),'utf8'));
 const insert=async({event=id(8),credit=null,amount=90,company=id(1),project=id(3),kind='receivable',bank=id(6),source=event?'E1':'C1'}={})=>db.query('insert into finance_imported_bank_components(company_id,project_id,bank_transaction_id,source_event_id,credit_balance_id,title_kind,amount,evidence) values($1,$2,$3,$4,$5,$6,$7,$8)',[company,project,bank,event,credit,kind,amount,{bank_source_id:'example.eobra.com.br|B1',target_source_id:source,proof:'synthetic'}]);
 async function isolated(name,fn){await t.test(name,async()=>{await db.exec('begin');try{await fn();}finally{await db.exec('rollback;reset role');}});}
 await isolated('net settlement plus existing credit closes the gross movement without mutating either',async()=>{
  const cash=(await db.query('select * from finance_bank_transactions')).rows;
  const credits=(await db.query('select * from finance_imported_credit_balances')).rows;
  await insert();await insert({event:null,credit:id(9),amount:10});
  assert.equal((await db.query('select sum(amount) total from finance_imported_bank_components')).rows[0].total,'100.00');
  assert.deepEqual((await db.query('select * from finance_bank_transactions')).rows,cash);
  assert.deepEqual((await db.query('select * from finance_imported_credit_balances')).rows,credits);
  assert.equal((await db.query('select count(*)::int n from audit_log')).rows[0].n,2);
 });
 for(const [name,args] of [['foreign company',{company:id(2)}],['foreign project',{project:id(4)}],['wrong direction',{kind:'payable'}],['wrong source proof',{source:'E2'}],['excess settlement',{amount:91}],['excess credit',{event:null,credit:id(9),amount:11}],['zero amount',{amount:0}],['missing target',{event:null,credit:null}],['two targets',{credit:id(9)}]]){
  await isolated(name,async()=>{await assert.rejects(insert(args));});
 }
 await isolated('sum of distinct components cannot exceed the bank amount',async()=>{
  await db.exec(`update finance_bank_transactions set amount=95`);await insert();await assert.rejects(insert({event:null,credit:id(9),amount:10}),/excede o movimento/);
 });
 await isolated('one event cannot be allocated twice across movements',async()=>{
  await insert();await db.exec(`insert into finance_bank_transactions select '${id(10)}',company_id,project_id,bank_account_id,amount,direction,transaction_date,status,source_system,source_id,receivable_id,payable_id,notes from finance_bank_transactions`);
  await assert.rejects(insert({bank:id(10),amount:1}),/excede a baixa/);
 });
 await isolated('duplicate links fail and composition is immutable',async()=>{
  await insert();await assert.rejects(insert());
 });
 for(const command of ['update finance_imported_bank_components set amount=1','delete from finance_imported_bank_components',"update finance_bank_transactions set amount=101","update finance_bank_transactions set bank_account_id=null","update finance_bank_transactions set status='cancelled'",'delete from finance_bank_transactions',`update finance_bank_transactions set project_id='${id(4)}'`]){
  await isolated(command,async()=>{await insert();await assert.rejects(db.exec(command));});
 }
 await isolated('audit notes and reconciliation status remain usable',async()=>{
  await insert();await db.exec("update finance_bank_transactions set notes='reviewed',status='reconciled'");
  assert.equal((await db.query('select amount from finance_bank_transactions')).rows[0].amount,'100');
 });
 await isolated('authorized read is tenant scoped; authenticated writes and anonymous reads fail',async()=>{
  await insert();await db.exec('set role authenticated');assert.equal((await db.query('select count(*)::int n from finance_imported_bank_components')).rows[0].n,1);
  await db.query("select set_config('test.company',$1,false)",[id(2)]);assert.equal((await db.query('select count(*)::int n from finance_imported_bank_components')).rows[0].n,0);
  await assert.rejects(insert(),/permission denied/);
 });
 await isolated('anonymous has no access',async()=>{await db.exec('set role anon');await assert.rejects(db.query('select * from finance_imported_bank_components'),/permission denied/);});
 } finally {await db.close();}
});
