import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,tenant,month,title,A,B,PA,PB,SRC,REC} from '../helpers/eobra-correction-fixture.mjs';
test('fixed monthly contracts preserve the snapshot, compound once and protect settled history',async t=>{
 const db=await fixture();
 try {
  await db.exec(`reset role;create role service_role;
   alter table eobra_migration_ledger add column project_id uuid;update eobra_migration_ledger set project_id='${PA}';
   create table fixed_test_audit(event text);
   create function security_audit_row_change() returns trigger language plpgsql as $$begin insert into public.fixed_test_audit values(tg_op);return new;end;$$;
   update receivables set amount=12166.67,adjusted_amount=13890.94,correction_amount=1724.27,installment_interest_amount=0,late_fee_amount=0,other_accrual_amount=0,discount_amount=0;`);
  await month(db,'2026-12-01');await db.exec('reset role');
  await db.query('update eobra_migration_records set normalized_data=$1 where id=$2',[{fixed_base_month:'2025-05-01',fixed_monthly_rate_percent:'0.7',fixed_reference_month:'2026-12-01',original_amount:'12166.67',current_amount:'13890.94'},SRC]);
  await db.exec(readFileSync(new URL('../../supabase/migrations/20261208170000_fixed_monthly_receivable_correction.sql',import.meta.url),'utf8'));
  const insert=()=>db.query("insert into receivable_fixed_correction_policies(company_id,project_id,receivable_id,source_record_id,base_month,monthly_rate_percent,original_amount,snapshot_month,snapshot_amount,evidence,last_checked_month) values($1,$2,$3,$4,'2025-05-01',0.7,12166.67,'2026-12-01',13890.94,'{}','2026-12-01')",[A,PA,REC,SRC]);
  const refresh=async c=>(await db.query('select finance_correction_private.refresh_fixed_batch($1,250) r',[c])).rows[0].r;
  await t.test('exact original-based compounding matches source including final rounding',async()=>{
   for(const [n,expected] of [[2,'12337.60'],[3,'12423.96'],[4,'12510.93'],[7,'12775.50'],[10,'13045.67'],[19,'13890.94']]){
    assert.equal((await db.query("select finance_correction_private.fixed_value(12166.67,0.7,'2025-05-01',('2025-05-01'::date+($1||' months')::interval)::date)::text v",[n])).rows[0].v,expected);
   }
   assert.equal((await db.query("select finance_correction_private.fixed_value(12166.47,0.7,'2025-05-01','2026-12-01')::text v")).rows[0].v,'13890.71');
   for(const args of [[100,-1,'2025-01-01','2026-01-01'],[100,1,'2026-01-01','2025-01-01'],[100,1,'2025-01-02','2026-01-01'],['NaN',1,'2025-01-01','2026-01-01']]) await assert.rejects(db.query('select finance_correction_private.fixed_value($1,$2,$3,$4)',args));
  });
  await t.test('activation must match source record, company, project and current parity',async()=>{
   for(const change of [`project_id='${PB}'`,`company_id='${B}'`,`normalized_data='{}'::jsonb`]){
    await db.exec('begin');await db.exec('update eobra_migration_records set '+change+` where id='${SRC}'`);await assert.rejects(insert());await db.exec('rollback');
   }
   await db.exec('begin;update receivables set paid_amount=1');await assert.rejects(insert());await db.exec('rollback');
   await insert();await assert.rejects(insert());
  });
  await t.test('owner worker processes only requested tenant and is idempotent',async()=>{
   const before=await title(db);assert.equal((await refresh(A)).processed,0);assert.deepEqual(await title(db),before);
   await month(db,'2027-01-01');await db.exec("reset role;select set_config('test.uid','',false)");
   assert.equal((await refresh(B)).processed,0);assert.equal((await refresh(A)).updated,1);
   assert.equal((await title(db)).adjusted_amount,'13988.18');assert.equal((await title(db)).paid_amount,'0.00');assert.equal((await refresh(A)).processed,0);
   assert.equal((await db.query('select count(*)::int n from finance_correction_private.fixed_intents')).rows[0].n,0);
  });
  await t.test('unauthorized writes and worker execution are denied',async()=>{
   await tenant(db);assert.equal((await db.query('select count(*)::int n from receivable_fixed_correction_policies')).rows[0].n,1);
   await assert.rejects(insert(),/permission denied/);await assert.rejects(refresh(A),/permission denied/);
   await assert.rejects(db.exec('update receivables set correction_amount=0,adjusted_amount=amount'),/cálculo validado/);
   for(const change of ["adjustment_index='CUB'","correction_base_month='2025-04-01'","correction_base_value=100","correction_reference_value=110"]) await assert.rejects(db.exec('update receivables set '+change),/modalidade/);
   const overview=(await db.query('select public.receivable_fixed_correction_overview($1) r',[A])).rows[0].r;assert.equal(overview.active,1);assert.equal(overview.scheduler_configured,false);
   await tenant(db,B);assert.equal((await db.query('select count(*)::int n from receivable_fixed_correction_policies')).rows[0].n,0);await assert.rejects(db.query('select public.receivable_fixed_correction_overview($1)',[A]));await db.exec('reset role');
  });
  await t.test('partial payment suspends future revaluation without rewriting history',async()=>{
   await db.exec('update receivables set paid_amount=100,status=\'partial\'');
   assert.equal((await db.query('select state from receivable_fixed_correction_policies')).rows[0].state,'suspended');
   await month(db,'2027-02-01');await db.exec('reset role');assert.equal((await refresh(A)).processed,0);assert.equal((await title(db)).adjusted_amount,'13988.18');
   await assert.rejects(db.exec('update receivable_fixed_correction_policies set enabled=true'),/imutável/);
   await assert.rejects(db.exec('delete from receivable_fixed_correction_policies'),/Preserve/);
  });
 } finally {await db.close();}
});
