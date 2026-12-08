import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('payment history keeps one event for an exact imported identity, without hiding other payments',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create schema auth;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create function public.has_company_permission(uuid,text) returns boolean language sql as $$select $1='${id(1)}'::uuid$$;
 create table projects(id uuid,company_id uuid);
 create table receivables(id uuid,company_id uuid,project_id uuid,status text,paid_at date,paid_amount numeric,adjusted_amount numeric,amount numeric,paid_account_name text);
 create table payables(like receivables);
 create table eobra_source_accounts(id uuid,company_id uuid,details jsonb);
 create table eobra_source_events(id uuid,company_id uuid,project_id uuid,receivable_id uuid,payable_id uuid,occurred_on date,amount numeric,kind text,medium text,account_id uuid,entity text,posting_policy text,bank_transaction_id uuid,source_host text,source_id text);
 create table finance_bank_accounts(id uuid,company_id uuid,label text);
 create table finance_bank_transactions(id uuid,company_id uuid,project_id uuid,receivable_id uuid,payable_id uuid,transaction_date date,amount numeric,bank_account_id uuid,status text,source_system text,source_id text);
 insert into projects values('${id(3)}','${id(1)}');
 insert into finance_bank_accounts values('${id(4)}','${id(1)}','Bank');
 insert into receivables values('${id(5)}','${id(1)}','${id(3)}','paid','2026-01-01',100,100,100,'Bank');
 insert into payables select * from receivables;
 select set_config('test.uid','${id(9)}',false);`);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261208133000_eobra_payment_history_dedup.sql',import.meta.url),'utf8'));
 const history=async kind=>(await db.query('select * from finance_title_payment_events($1,$2,$3,null)',[id(1),id(3),kind])).rows;
 for(const kind of ['receivable','payable']) {
  const fk=kind+'_id';
  await db.exec(`truncate eobra_source_events,finance_bank_transactions;
   insert into eobra_source_events(id,company_id,project_id,${fk},occurred_on,amount,kind,medium,entity,posting_policy,source_host,source_id)
   values('${id(6)}','${id(1)}','${id(3)}','${id(5)}','2026-01-01',100,'payment','bank','settlement','historical_source_only','example.eobra.com.br','123');
   insert into finance_bank_transactions(id,company_id,project_id,${fk},transaction_date,amount,bank_account_id,status,source_system,source_id)
   values('${id(7)}','${id(1)}','${id(3)}','${id(5)}','2026-01-02',100,'${id(4)}','posted','eobra_bank_statement','example.eobra.com.br|123');`);
  let rows=await history(kind);assert.equal(rows.length,1);assert.equal(rows[0].source_system,'eobra');assert.equal(Number(rows[0].amount),100);
  await db.exec(`update finance_bank_transactions set source_id='example.eobra.com.br|124'`);
  assert.equal((await history(kind)).length,2,'equal date/amount cannot hide a distinct payment');
  await db.exec(`update finance_bank_transactions set source_id='example.eobra.com.br|123',source_system='manual'`);
  assert.equal((await history(kind)).length,2,'manual payment remains visible');
  await db.exec(`update finance_bank_transactions set source_system='eobra_bank_statement',amount=101`);
  assert.equal((await history(kind)).length,2,'mismatched amount remains visible for review');
  await db.exec(`update finance_bank_transactions set amount=100;update eobra_source_events set company_id='${id(2)}'`);
  rows=await history(kind);assert.equal(rows.length,1);assert.equal(rows[0].source_system,'elos_os','other tenant cannot suppress payment');
  await db.exec(`update eobra_source_events set company_id='${id(1)}',project_id='${id(8)}'`);
  rows=await history(kind);assert.equal(rows.length,1);assert.equal(rows[0].source_system,'elos_os','other project cannot suppress payment');
  await db.exec(`update eobra_source_events set project_id='${id(3)}',${fk}='${id(8)}'`);
  rows=await history(kind);assert.equal(rows.length,1);assert.equal(rows[0].source_system,'elos_os','other title cannot suppress payment');
 }
 await assert.rejects(db.query('select * from finance_title_payment_events($1)',[id(2)]),/Sem permissão/);
 await db.exec("select set_config('test.uid','',false)");
 await assert.rejects(history('receivable'),/Autenticação/);
 } finally {await db.close();}
});
