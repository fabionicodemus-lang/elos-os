import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('pending indexes preserve worker order and tenant visibility without scanning the completed prefix', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated;
      create table public.eobra_migration_records(
        id integer primary key,run_id integer not null,company_id integer not null,
        source_ordinal integer not null,entity text not null,normalized_data jsonb not null,
        validated boolean not null,promoted boolean not null
      );
      create unique index records_order on public.eobra_migration_records(run_id,source_ordinal);
      insert into public.eobra_migration_records
      select n,1,1,n,
        (array['project','person','bank_account','correction_index','index_value','unit','sale','receivable','payable','settlement','bank_transaction','raw_archive'])[1+(n%12)],
        jsonb_build_object('kind',case when n%5=0 then 'reversal' else 'payment' end),n<=9500,n<=9500
      from generate_series(1,10000) n;
      insert into public.eobra_migration_records values (10001,2,2,1,'project','{}',false,false);
      alter table public.eobra_migration_records enable row level security;
      grant select on public.eobra_migration_records to authenticated;
      create policy own_company on public.eobra_migration_records to authenticated
        using(company_id=current_setting('test.company')::integer);
      select set_config('test.company','1',false);
      analyze public.eobra_migration_records;
    `);
    // Use the real worker's ordering, so a later priority change makes this
    // regression detect that the expression index no longer serves the worker.
    const worker = await readFile(new URL('../../supabase/migrations/20261127203820_eobra_resolve_native_targets_once.sql', import.meta.url), 'utf8');
    const order = worker.match(/where run_id=b\.id and not promoted order by\s+([\s\S]*?),source_ordinal limit p_limit/)[1];
    const validation = 'select id from public.eobra_migration_records where run_id=1 and not validated order by source_ordinal limit 25';
    const promotion = `select id from public.eobra_migration_records where run_id=1 and not promoted order by ${order},source_ordinal limit 5`;
    await db.exec('set role authenticated');
    const before = [(await db.query(validation)).rows, (await db.query(promotion)).rows];
    await db.exec('reset role');
    await db.exec(await readFile(new URL('../../supabase/migrations/20261202182422_eobra_pending_work_indexes.sql', import.meta.url), 'utf8'));
    await db.exec('analyze public.eobra_migration_records; set role authenticated');
    assert.deepEqual((await db.query(validation)).rows, before[0]);
    assert.deepEqual((await db.query(promotion)).rows, before[1]);
    for (const [query, name] of [[validation,'pending_validation_idx'], [promotion,'pending_promotion_idx']]) {
      const plan = JSON.stringify((await db.query(`explain (format json) ${query}`)).rows);
      assert.match(plan, new RegExp(name));
      assert.doesNotMatch(plan, /"Node Type":"Sort"/);
    }
    assert.equal((await db.query('select count(*)::int n from public.eobra_migration_records where run_id=2')).rows[0].n, 0);
    await db.exec("reset role; update public.eobra_migration_records set validated=true,promoted=true where id>9500 and id<=9510; set role authenticated");
    assert.ok((await db.query(validation)).rows.every(row=>row.id>9510));
    assert.ok((await db.query(promotion)).rows.every(row=>row.id>9510));
  } finally { await db.close(); }
});
