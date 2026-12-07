import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, tenant, rpc, bind, title, data, A, B, PA, RUN, SRC, REC } from '../helpers/eobra-correction-fixture.mjs';
const reason='Diretor autorizou adotar o cálculo matemático do Elos com diferença auditada.';
async function setup(delta='0.01') {
 const db=await fixture();await bind(db);await db.exec('reset role');
 const original=data();delete original.correction;original.source_correction_rule_id='synthetic-rule';original.title_number='TITLE';
 original.current_amount=(128-Number(delta)).toFixed(2);original.balance_amount=original.current_amount;original.correction_amount=(20-Number(delta)).toFixed(2);
 await db.query('update eobra_migration_records set normalized_data=$1 where id=$2',[original,SRC]);
 await db.query('update receivables set adjusted_amount=$1,correction_amount=$2 where id=$3',[original.current_amount,original.correction_amount,REC]);
 const payload={title_number:'TITLE',source_index_id:'index-source',correction_rule:data().correction,receivables:{'receipt-source':{source_record_hash:'hash-receipt',correction:{},observed:{reference_month:'2026-03',current_amount:original.current_amount,balance_amount:original.current_amount,due_date:'2031-05-01',base_month:'2026-01'}}}};
 const id=(await db.query("insert into eobra_migration_records(id,company_id,project_id,run_id,entity,source_id,record_hash,normalized_data,archive_type) values(gen_random_uuid(),$1,$2,$3,'raw_archive','proof','hash-proof',$4,'correction_policy_evidence_v1') returning id",[A,PA,RUN,payload])).rows[0].id;
 await db.query("insert into eobra_migration_ledger(company_id,run_id,record_id,entity,record_hash,targets,disposition) values($1,$2,$3,'raw_archive','hash-proof','{}','source_archive')",[A,RUN,id]);
 await tenant(db);return db;
}
const preview=db=>rpc(db,'preview_eobra_receivable_correction',[A,REC,SRC]);
const item=p=>({receivable_id:REC,source_record_id:SRC,preview_hash:p.preview_hash});
test('exact parity stays blocked until an explicit cent decision; adoption updates and audits atomically',async()=>{
 const db=await setup();try {
 const before=await title(db);const p=await preview(db);assert.equal(p.ok,false);
 await assert.rejects(rpc(db,'activate_eobra_receivable_correction',[A,REC,SRC,p.preview_hash]));
 const list=await rpc(db,'preview_eobra_rounding_adoptions',[A,null]);assert.equal(list.items.length,1);assert.deepEqual(list.items[0],p);assert.deepEqual(await title(db),before);
 assert.deepEqual(await rpc(db,'adopt_eobra_rounding_review',[A,[item(p)],reason]),{confirmed:1});
 const r=await title(db);assert.equal(r.adjusted_amount,'128.00');assert.equal(r.correction_amount,'20.00');assert.equal(r.paid_amount,'0.00');assert.equal(r.amount,'100.00');
 const d=(await db.query('select * from eobra_correction_rounding_decisions')).rows;assert.equal(d.length,1);assert.deepEqual(d[0].strict_preview,p);
 const pol=(await db.query('select * from receivable_correction_policies')).rows[0];assert.equal(pol.state,'active');assert.equal(pol.snapshot_current_amount,'127.99');assert.equal(pol.source_evidence.rounding_adoption.snapshot_difference,0.01);
 assert.deepEqual(await rpc(db,'adopt_eobra_rounding_review',[A,[item(p)],reason]),{confirmed:1});
 assert.equal((await rpc(db,'preview_eobra_rounding_adoptions',[A,null])).items.length,0);
 assert.equal((await db.query('select count(*)::int n from eobra_correction_rounding_decisions')).rows[0].n,1);
 await assert.rejects(db.query('update eobra_correction_rounding_decisions set reason=$1',[reason+' changed']),/permission denied/);
 } finally {await db.close();}
});
test('larger differences, stale previews, duplicate batches, foreign scope and missing permissions are refused',async t=>{
 const db=await setup();try {
 const p=await preview(db);
 for(const [label,change] of [
 ['changed source',`update eobra_migration_records set record_hash='changed' where id='${SRC}'`],
 ['partial payment',`update receivables set paid_amount=1 where id='${REC}'`],
 ['changed amount',`update receivables set amount=101,adjusted_amount=128.99 where id='${REC}'`],
 ['missing series',"delete from correction_index_values where reference_month='2026-02-01'"],
 ]) await t.test(label,async()=>{await db.exec('begin;reset role');await db.exec(change);await tenant(db);await assert.rejects(rpc(db,'adopt_eobra_rounding_review',[A,[item(p)],reason]));await db.exec('rollback');await tenant(db);});
 await assert.rejects(rpc(db,'adopt_eobra_rounding_review',[A,[item(p),item(p)],reason]),/repetida/);
 assert.equal((await db.query('select count(*)::int n from eobra_correction_rounding_decisions')).rows[0].n,0);
 await assert.rejects(rpc(db,'adopt_eobra_rounding_review',[B,[item(p)],reason]),/Sem permissão/);
 await db.query("select set_config('test.denied','indices.manage',false)");await assert.rejects(rpc(db,'adopt_eobra_rounding_review',[A,[item(p)],reason]),/Sem permissão/);
 } finally {await db.close();}
 const larger=await setup('0.02');try {const p=await preview(larger);assert.equal((await rpc(larger,'preview_eobra_rounding_adoptions',[A,null])).items.length,0);await assert.rejects(rpc(larger,'adopt_eobra_rounding_review',[A,[item(p)],reason]),/diferença/);}finally{await larger.close();}
});
