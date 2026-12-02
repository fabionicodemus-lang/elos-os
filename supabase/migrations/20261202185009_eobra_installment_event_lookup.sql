-- Both reconciliation and paid-date lookup filter by the target installment.
-- Their run filter is on the joined record, so the existing run-leading index
-- cannot seek directly to this key. Preserve the queries and their caller RLS.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
create index if not exists eobra_migration_relations_installment_lookup_idx
  on public.eobra_migration_relations(target_entity,target_source_id,record_id)
  where role='installment';
commit;
