import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, applyMigration, setTenant, A, B, PA, UA, UB } from '../imports/eobra-snapshot-fixture.mjs';

test('barter units stay outside active sales while existing sales and tenant isolation are preserved',async t=>{
  const db=await fixture();
  const q=(sql,args=[])=>db.query(sql,args);
  const value=async(sql,args=[])=>(await q(sql,args)).rows[0]?.v;
  try{
    for(const suffix of ['_finance_partial_settlements.sql','_eobra_snapshot_promotion.sql','_commercial_sale_units_eobra.sql','_eobra_snapshot_resumable.sql']) await applyMigration(db,suffix);
    await db.exec("reset role; alter table units add constraint units_status_check check(status in('available','reserved','sold','inactive'));");
    await applyMigration(db,'_commercial_barter_unit_availability.sql');
    await applyMigration(db,'_commercial_barter_unit_availability.sql');
    const buyer=await value('select id v from clients where company_id=$1 limit 1',[A]);
    const unit=await value("insert into units(company_id,project_id,code,status) values($1,$2,'1001','barter') returning id v",[A,PA]);
    const available=await value("insert into units(company_id,project_id,code,status) values($1,$2,'1002','available') returning id v",[A,PA]);
    const createSale=(unitId,status='active')=>value('insert into sales(company_id,project_id,client_id,unit_id,status) values($1,$2,$3,$4,$5) returning id v',[A,PA,buyer,unitId,status]);
    let activeSale,cancelledSale;
    await t.test('rejects active sale on a barter principal and allows an available unit',async()=>{
      await assert.rejects(createSale(unit),/indisponível/);
      assert.equal(await value('select status v from units where id=$1',[unit]),'barter');
      activeSale=await createSale(available);
      cancelledSale=await createSale(unit,'cancelled');
      await assert.rejects(q("update sales set status='active' where id=$1",[cancelledSale]),/indisponível/);
    });
    await t.test('rejects barter in secondary units and prevents hiding an active sale as barter',async()=>{
      await assert.rejects(q("insert into commercial_sale_units(company_id,project_id,sale_id,unit_id,is_primary,status) values($1,$2,$3,$4,false,'active')",[A,PA,activeSale,unit]),/permuta/);
      await assert.rejects(q("update units set status='barter' where id=$1",[available]),/venda ativa/);
      assert.equal(await value('select status v from sales where id=$1',[activeSale]),'active');
    });
    await t.test('cancelled historical links do not block barter but cannot be reactivated',async()=>{
      await q("insert into commercial_sale_units(company_id,project_id,sale_id,unit_id,is_primary,status) values($1,$2,$3,$4,true,'inactive')",[A,PA,cancelledSale,unit]);
      await assert.rejects(q("update sales set status='active' where id=$1",[cancelledSale]),/indisponível/);
      assert.equal(await value('select status v from units where id=$1',[unit]),'barter');
    });
    await t.test('other companies cannot read or release a barter unit',async()=>{
      await setTenant(db,B,UB);
      assert.equal(await value('select id v from units where id=$1',[unit]),undefined);
      assert.equal((await q("update units set status='available' where id=$1 returning id",[unit])).rows.length,0);
      await setTenant(db,A,UA);
      assert.equal(await value('select status v from units where id=$1',[unit]),'barter');
    });
  }finally{await db.close();}
});
