import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('installment lookup preserves payment/reversal totals, run scope and RLS', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated;
      create table eobra_migration_records(id integer primary key,run_id integer,company_id integer,entity text,normalized_data jsonb);
      create table eobra_migration_relations(record_id integer,run_id integer,company_id integer,role text,target_entity text,target_source_id text);
      create index previous_target on eobra_migration_relations(run_id,target_entity,target_source_id);
      insert into eobra_migration_records select n,1,1,'settlement',jsonb_build_object('kind','payment','amount',100,'occurred_on','2026-11-27') from generate_series(1,10000)n;
      insert into eobra_migration_relations select n,1,1,'installment','receivable',n::text from generate_series(1,10000)n;
      insert into eobra_migration_records values
        (10001,1,1,'settlement','{"kind":"reversal","amount":20,"occurred_on":"2026-11-28"}'),
        (10002,2,1,'settlement','{"kind":"payment","amount":500,"occurred_on":"2026-12-01"}'),
        (10003,1,2,'settlement','{"kind":"payment","amount":700,"occurred_on":"2026-12-02"}');
      insert into eobra_migration_relations values
        (10001,1,1,'installment','receivable','1'),(10002,2,1,'installment','receivable','1'),(10003,1,2,'installment','receivable','1');
      alter table eobra_migration_records enable row level security;
      alter table eobra_migration_relations enable row level security;
      create policy tenant on eobra_migration_records to authenticated using(company_id=1);
      create policy tenant on eobra_migration_relations to authenticated using(company_id=1);
      grant select on eobra_migration_records,eobra_migration_relations to authenticated;
      analyze eobra_migration_records; analyze eobra_migration_relations;
      set role authenticated;
    `);
    const query = `select sum(case when s.normalized_data->>'kind'='reversal' then -(s.normalized_data->>'amount')::numeric else (s.normalized_data->>'amount')::numeric end)::text net,
      max((s.normalized_data->>'occurred_on')::date) filter(where s.normalized_data->>'kind'='payment')::text paid_day
      from eobra_migration_records s join eobra_migration_relations sl on sl.record_id=s.id and sl.role='installment'
      where s.run_id=1 and s.entity='settlement' and sl.target_entity='receivable' and sl.target_source_id='1'`;
    const before=(await db.query(query)).rows;
    assert.deepEqual(before,[{net:'80',paid_day:'2026-11-27'}]);
    await db.exec('reset role');
    await db.exec(await readFile(new URL('../../supabase/migrations/20261202185009_eobra_installment_event_lookup.sql',import.meta.url),'utf8'));
    await db.exec('analyze eobra_migration_relations; set role authenticated');
    assert.deepEqual((await db.query(query)).rows,before);
    assert.match(JSON.stringify((await db.query('explain (format json) '+query)).rows),/eobra_migration_relations_installment_lookup_idx/);
  } finally { await db.close(); }
});
