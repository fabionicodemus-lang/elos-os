-- Accelerate the anti-join used to avoid counting source settlements twice.
-- Previously each bank row scanned all source events for its company.
set local lock_timeout = '2s';
create index if not exists eobra_source_events_bank_settlement_idx
  on public.eobra_source_events (company_id, bank_transaction_id)
  where entity = 'settlement' and bank_transaction_id is not null;
