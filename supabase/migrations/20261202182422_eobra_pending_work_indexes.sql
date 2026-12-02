-- Bound each resumable worker to the pending rows in its original order.
-- The old index places promoted before source_ordinal, so validation otherwise
-- revisits the processed prefix. Promotion also had to sort all remaining rows.
-- No query, permission, RLS policy, trigger or business value changes here.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create index eobra_migration_records_pending_validation_idx
  on public.eobra_migration_records(run_id,source_ordinal)
  where not validated;

create index eobra_migration_records_pending_promotion_idx
  on public.eobra_migration_records(run_id,(
    case entity
      when 'project' then 1 when 'person' then 2 when 'bank_account' then 3
      when 'correction_index' then 4 when 'index_value' then 5
      when 'unit' then 6 when 'sale' then 7
      when 'receivable' then 8 when 'payable' then 8
      when 'settlement' then case when normalized_data->>'kind'='reversal' then 10 else 9 end
      when 'bank_transaction' then 11 else 12
    end
  ),source_ordinal)
  where not promoted;
commit;
