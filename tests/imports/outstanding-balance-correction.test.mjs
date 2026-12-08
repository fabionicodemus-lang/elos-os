import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,tenant,month,bind,title,A,B,PA,PB,IA,IB,SRC,REC} from '../helpers/eobra-correction-fixture.mjs';
test('approved partial balance rebase preserves payments and corrects only the remainder',async t=>{
 const db=await fixture();
 try{
  await bind(db);await db.exec(`reset role;create role service_role;
   alter table eobra_migration_ledger add column project_id uuid;update eobra_migration_ledger set project_id='${PA}';
   create function security_audit_row_change() returns trigger language plpgsql as $$begin return new;end;$$;
   update receivables set amount=100,adjusted_amount=120,correction_amount=20,paid_amount=50,installment_interest_amount=0,late_fee_amount=0,other_accrual_amount=0,discount_amount=0;`);
  for(const file of ['20261208170000_fixed_monthly_receivable_correction.sql','20261208180000_outstanding_balance_correction.sql']) await db.exec(readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'));
  const evidence={decision:'approved_outstanding_balance_rebase',user_decision:'Synthetic authorized rebase',source_snapshot:{source_id:'fixture.eobra.com.br|receivable|receipt-source',current_amount:'120.00',paid_amount:'50.00',balance_amount:'70.00'}};
  const insert=(company=A,project=PA,index=IA,proof=evidence)=>db.query("insert into receivable_balance_correction_policies(company_id,project_id,receivable_id,source_record_id,base_month,correction_index_id,base_value,original_amount,paid_snapshot,balance_snapshot,snapshot_month,snapshot_amount,evidence,last_checked_month,last_series_hash) values($1,$2,$3,$4,'2026-03-01',$5,1100,100,50,70,'2026-03-01',120,$6,'2026-03-01',finance_correction_private.series_hash($1,$5,'2026-03-01','2026-03-01'))",[company,project,REC,SRC,index,proof]);
  const refresh=async(c=A)=>(await db.query('select finance_correction_private.refresh_balance_batch($1,250) r',[c])).rows[0].r;
  await t.test('activation verifies source identity, tenant, index, snapshot and explicit decision',async()=>{
   await assert.rejects(insert(B));await assert.rejects(insert(A,PB));await assert.rejects(insert(A,PA,IB));await assert.rejects(insert(A,PA,IA,{}));
   await db.exec('begin;update receivables set paid_amount=51');await assert.rejects(insert());await db.exec('rollback');
   await insert();assert.equal((await refresh()).processed,0);assert.equal((await title(db)).adjusted_amount,'120.00');
  });
  await t.test('one exact rounding on remaining balance; no payment revaluation or duplicate update',async()=>{
   await month(db,'2026-04-01');await db.exec("reset role;select set_config('test.uid','',false)");
   assert.equal((await refresh(B)).processed,0);assert.equal((await refresh()).updated,1);
   const r=await title(db);assert.equal(r.adjusted_amount,'132.73');assert.equal(r.paid_amount,'50.00');assert.equal(r.amount,'100.00');assert.equal((await refresh()).processed,0);
  });
  await t.test('missing month preserves last amount and retries after index arrives',async()=>{
   await month(db,'2026-05-01');await db.exec('reset role');assert.equal((await refresh()).blocked,1);assert.equal((await title(db)).adjusted_amount,'132.73');
   await refresh();assert.equal((await db.query("select count(*)::int n from receivable_balance_correction_events where event_type='blocked'")).rows[0].n,1);
   await db.query("insert into correction_index_values(company_id,correction_index_id,reference_month,value) values($1,$2,'2026-05-01',1400)",[A,IA]);
   assert.equal((await refresh()).updated,1);assert.equal((await title(db)).adjusted_amount,'139.09');
  });
  await t.test('negative variation preserves maximum; additional components remain separate',async()=>{
   await month(db,'2026-06-01');await db.exec('reset role');await db.query("insert into correction_index_values(company_id,correction_index_id,reference_month,value) values($1,$2,'2026-06-01',1300)",[A,IA]);
   await db.exec('update receivables set other_accrual_amount=2,adjusted_amount=adjusted_amount+2');assert.equal((await refresh()).updated,1);assert.equal((await title(db)).adjusted_amount,'141.09');
  });
  await t.test('retroactive index revision blocks without rewriting prior amounts',async()=>{
   await db.exec('begin');await db.query("update correction_index_values set value=1401 where correction_index_id=$1 and reference_month='2026-05-01'",[IA]);assert.equal((await refresh()).blocked,1);assert.equal((await title(db)).adjusted_amount,'141.09');await db.exec('rollback');
  });
  await t.test('RLS, worker access, immutable rules and protected financial fields',async()=>{
   await tenant(db);await assert.rejects(refresh(),/permission denied/);await assert.rejects(insert(),/permission denied/);
   await assert.rejects(db.exec('update receivables set correction_amount=0,adjusted_amount=102'),/cálculo validado/);
   await assert.rejects(db.exec("update receivables set adjustment_index='CUB'"),/modalidade/);
   await tenant(db,B);assert.equal((await db.query('select count(*)::int n from receivable_balance_correction_policies')).rows[0].n,0);await assert.rejects(db.query('select receivable_balance_correction_overview($1)',[A]));await db.exec('reset role');
   await assert.rejects(db.exec('update receivable_balance_correction_policies set balance_snapshot=1'),/imutável/);
   await assert.rejects(db.exec('delete from receivable_balance_correction_events'),/imut/);
  });
  await t.test('new payment is retained and requires a new balance review',async()=>{
   await db.exec('update receivables set paid_amount=60');assert.equal((await db.query('select state from receivable_balance_correction_policies')).rows[0].state,'review_required');
   await month(db,'2026-07-01');await db.exec('reset role');assert.equal((await refresh()).processed,0);assert.equal((await title(db)).paid_amount,'60.00');assert.equal((await title(db)).adjusted_amount,'141.09');
  });
 }finally{await db.close();}
});
