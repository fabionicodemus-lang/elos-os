-- Preserve the exact company, permission and project visibility checks while allowing a hashed project subplan.
alter policy eobra_migration_ledger_access on public.eobra_migration_ledger
using (public.eobra_snapshot_authorized(company_id, required_permissions) and (project_id is null or (project_id,company_id) in (select p.id,p.company_id from public.projects p)))
with check (public.eobra_snapshot_authorized(company_id, required_permissions) and (project_id is null or (project_id,company_id) in (select p.id,p.company_id from public.projects p)));
