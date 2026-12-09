-- Apply together with the new server-only certificate/sync implementation.
begin;
revoke insert,update,delete on public.finance_sefaz_documents,public.finance_sefaz_connections,public.finance_sefaz_sync_logs from authenticated;
revoke select on public.finance_sefaz_connections from authenticated;
grant select(id,company_id,legal_entity_id,environment,state_code,tax_id,certificate_file_name,certificate_expires_at,last_nsu,max_nsu,last_sync_at,last_status_code,last_status_message,status,created_at,updated_at,auto_sync,next_sync_at) on public.finance_sefaz_connections to authenticated;
drop policy if exists sefaz_certificates_authenticated on storage.objects;
commit;
