import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,tenant,month,rpc,activate,title,A,B,UB} from '../helpers/eobra-correction-fixture.mjs';
const sql=readFileSync(new URL('../../supabase/migrations/20261208140000_correction_scheduler_status.sql',import.meta.url),'utf8');
test('scheduler reports only the exact active tenant job and preserves owner-only workers',async()=>{
 const db=await fixture();
 try {
  await db.exec('reset role');
  await db.exec(sql.replace('create extension if not exists pg_cron with schema pg_catalog;',''));
  await tenant(db);
  assert.equal((await rpc(db,'receivable_correction_overview',[A])).scheduler_configured,false);
  await db.exec(`reset role;create schema cron;create table cron.job(jobname text,command text,active boolean,database text,username text);`);
  const command=`select finance_correction_private.refresh_batch('${A}'::uuid, null, 250);`;
  await db.query('insert into cron.job values($1,$2,true,current_database(),current_user)',['receivable-correction-'+A,command]);
  await tenant(db);
  assert.equal((await rpc(db,'receivable_correction_overview',[A])).scheduler_configured,true);
  for(const change of ["active=false","command='select 1'","username='other'","database='other'",`jobname='receivable-correction-${B}'`]){
   await db.exec('reset role;begin');await db.exec('update cron.job set '+change);await db.exec('set role authenticated');
   assert.equal((await rpc(db,'receivable_correction_overview',[A])).scheduler_configured,false);
   await db.exec('rollback');await tenant(db);
  }
  await tenant(db,B,UB);await assert.rejects(rpc(db,'receivable_correction_overview',[A]),/Sem permissão/);
  await tenant(db);await assert.rejects(db.query('select finance_correction_private.refresh_batch($1,null,250)',[A]),/permission denied/);
  await activate(db);await month(db,'2026-04-01');
  await db.exec("reset role;select set_config('test.uid','',false)");
  const result=(await db.query('select finance_correction_private.refresh_batch($1,null,250) result',[A])).rows[0].result;
  assert.equal(result.updated,1);assert.equal(result.pending,0);
  assert.equal((await title(db)).adjusted_amount,'138.00');
  assert.equal((await db.query("select count(*)::int n from receivable_correction_events where event_type='updated' and created_by is null")).rows[0].n,1);
  const again=(await db.query('select finance_correction_private.refresh_batch($1,null,250) result',[A])).rows[0].result;
  assert.equal(again.processed,0);
 } finally {await db.close();}
});
