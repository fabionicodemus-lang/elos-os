-- Bounded confirmation for large reviewed maps; retain all authorization and checks.
alter function public.confirm_eobra_snapshot_unit_map(uuid,jsonb) set statement_timeout = '45s';
notify pgrst, 'reload schema';
