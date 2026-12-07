import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, activate, tenant, rpc, title, A, B, PA, REC, RUN, SRC } from '../helpers/eobra-correction-fixture.mjs';
const EVIDENCE='12121212-1212-4212-8212-121212121212';
const BANK='13131313-1313-4313-8313-131313131313';
const ACCOUNT='14141414-1414-4414-8414-141414141414';
async function setup() {
 const db=await fixture();await activate(db);await db.exec('reset role');
 await db.exec(`
 alter table receivables add paid_at date,add paid_account_name text,add bank_account_id uuid,add bank_transaction_id uuid;
 create table finance_bank_accounts(id uuid primary key,company_id uuid,label text);
 create table finance_bank_transactions(id uuid primary key,company_id uuid,project_id uuid,receivable_id uuid,payable_id uuid,bank_account_id uuid,source_system text,source_id text,status text,direction text,amount numeric(16,2),transaction_date date);
 create table finance_collections(id uuid default gen_random_uuid(),company_id uuid,receivable_id uuid);
 create table finance_collection_drafts(id uuid default gen_random_uuid(),company_id uuid,receivable_id uuid);
 alter table eobra_migration_ledger add project_id uuid;
 update eobra_migration_ledger set project_id='${PA}' where record_id='${SRC}';
 insert into finance_bank_accounts values('${ACCOUNT}','${A}','Conta histórica');
 insert into finance_bank_transactions values('${BANK}','${A}','${PA}','${REC}',null,'${ACCOUNT}','eobra_bank_statement','fixture.eobra.com.br|bank-source','posted','credit',115,'2026-03-15');
 grant select on finance_bank_transactions to authenticated;
 `);
 const d={receivable_source_id:'receipt-source',source_record_hash:'hash-receipt',status:'paid',balance_amount:'0.00',due_date:'2031-05-01',original_amount:'100.00',current_amount:'115.00',paid_amount:'115.00',correction_amount:'7.00',interest_amount:'2.00',penalty_amount:'3.00',other_accrual_amount:'4.00',discount_amount:'1.00',paid_at:'2026-03-15',bank_source_ids:['bank-source']};
 await db.query("insert into eobra_migration_records(id,company_id,project_id,run_id,entity,source_id,record_hash,normalized_data,archive_type) values($1,$2,$3,$4,'raw_archive','settlement-proof','hash-proof',$5,'settlement_reconciliation_evidence_v1')",[EVIDENCE,A,PA,RUN,d]);
 await db.query("insert into eobra_migration_ledger(company_id,project_id,run_id,record_id,entity,record_hash,targets,disposition) values($1,$2,$3,$4,'raw_archive','hash-proof','{}','source_archive')",[A,PA,RUN,EVIDENCE]);
 await tenant(db);return db;
}
const preview=db=>rpc(db,'preview_eobra_historical_settlement',[A,REC,EVIDENCE]);
const apply=(db,hash)=>rpc(db,'reconcile_eobra_historical_settlement',[A,REC,EVIDENCE,hash]);
test('historical settlement preserves bank movements, suspends correction and replays safely',async()=>{
 const db=await setup();try{
 const before=await title(db);const bankBefore=(await db.query('select * from finance_bank_transactions')).rows;
 const p=await preview(db);assert.equal(p.after.adjusted_amount,115);assert.deepEqual(await title(db),before);
 const id=await apply(db,p.preview_hash);assert.equal(await apply(db,p.preview_hash),id);
 const r=await title(db);assert.equal(r.status,'paid');assert.equal(r.paid_amount,'115.00');assert.equal(r.correction_amount,'7.00');assert.equal(r.adjusted_amount,'115.00');
 assert.equal(r.correction_base_value,before.correction_base_value);assert.equal(r.bank_transaction_id,BANK);
 assert.deepEqual((await db.query('select * from finance_bank_transactions')).rows,bankBefore);
 assert.deepEqual((await db.query('select state,enabled from receivable_correction_policies')).rows,[{state:'suspended',enabled:false}]);
 assert.equal((await db.query('select count(*)::int n from eobra_receivable_reconciliations')).rows[0].n,1);
 await assert.rejects(db.query('update receivables set correction_amount=8,adjusted_amount=116 where id=$1',[REC]),/cálculo validado/);
 }finally{await db.close();}
});
test('historical settlement refuses untrusted identities, mismatched money and existing collections',async t=>{
 const db=await setup();try{
 for(const [name,sql] of [
  ['foreign transaction',`update finance_bank_transactions set company_id='${B}'`],
  ['wrong project',`update finance_bank_transactions set project_id='22222222-2222-4222-8222-222222222222'`],
  ['wrong amount','update finance_bank_transactions set amount=114.99'],
  ['cancelled transaction',"update finance_bank_transactions set status='cancelled'"],
  ['wrong source',"update finance_bank_transactions set source_system='elos_os'"],
  ['unpromoted evidence',`delete from eobra_migration_ledger where record_id='${EVIDENCE}'`],
  ['wrong original hash',`update eobra_migration_records set normalized_data=jsonb_set(normalized_data,'{source_record_hash}','"wrong"') where id='${EVIDENCE}'`],
  ['missing component',`update eobra_migration_records set normalized_data=normalized_data-'discount_amount' where id='${EVIDENCE}'`],
  ['existing bill',`insert into finance_collections(company_id,receivable_id) values('${A}','${REC}')`],
  ['draft bill',`insert into finance_collection_drafts(company_id,receivable_id) values('${A}','${REC}')`],
 ])await t.test(name,async()=>{
  await db.exec('begin;reset role');await db.exec(sql);await tenant(db);
  await assert.rejects(preview(db));await db.exec('rollback');await tenant(db);
 });
 await t.test('preview changed',async()=>{
  const p=await preview(db);await db.exec('reset role');await db.exec("update finance_bank_accounts set label='Outro rótulo'");await tenant(db);
  await assert.rejects(apply(db,p.preview_hash),/prévia mudou/);
 });
 }finally{await db.close();}
});
test('historical settlement keeps permission and immutable audit boundaries',async()=>{
 const db=await setup();try{
 await db.query("select set_config('test.denied','admin.company.manage',false)");await assert.rejects(preview(db),/Sem permissão/);
 await tenant(db,B);await assert.rejects(preview(db),/Sem permissão/);await tenant(db);
 await assert.rejects(db.query('insert into eobra_receivable_reconciliations(company_id) values($1)',[A]),/permission denied/);
 assert.equal((await db.query("select has_function_privilege('anon','public.reconcile_eobra_historical_settlement(uuid,uuid,uuid,text)','EXECUTE') ok")).rows[0].ok,false);
 await db.exec('reset role');await db.query("select set_config('test.uid','',false)");await assert.rejects(preview(db),/Sem permissão/);
 }finally{await db.close();}
});
