-- The final atomic ledger reconciliation scans the complete run under RLS.
-- Bound only this RPC to 45s; retain role defaults, transaction rollback and authorization.
alter function public.promote_eobra_snapshot_chunk(uuid,text,integer) set statement_timeout to '45s';
notify pgrst, 'reload schema';
