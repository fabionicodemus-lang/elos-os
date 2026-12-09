begin;
alter table public.finance_sefaz_connections
  add column if not exists auto_sync boolean not null default false,
  add column if not exists next_sync_at timestamptz not null default now(),
  add column if not exists sync_token uuid,
  add column if not exists sync_locked_until timestamptz,
  add column if not exists certificate_encrypted boolean not null default false;
alter table public.finance_sefaz_documents
  add column if not exists project_id uuid references public.projects(id),
  add column if not exists origin_kind text check (origin_kind in ('purchase_order','contract','work_order','none')),
  add column if not exists origin_id uuid,
  add column if not exists origin_label text,
  add column if not exists origin_confirmed_by uuid references auth.users(id),
  add column if not exists origin_confirmed_at timestamptz;
alter table public.finance_electronic_invoices
  add column if not exists sefaz_origin_kind text,
  add column if not exists sefaz_origin_id uuid,
  add column if not exists sefaz_origin_label text;

-- Production and homologation must never share a full-document uniqueness key.
drop index if exists public.finance_sefaz_documents_access_key_full_uk;
create unique index finance_sefaz_documents_access_key_full_uk on public.finance_sefaz_documents(connection_id,access_key) where access_key is not null and document_kind='full_xml';
create or replace function public.carry_sefaz_summary_origin() returns trigger language plpgsql security definer set search_path=public as $$
declare previous public.finance_sefaz_documents;
begin
 if new.document_kind='full_xml' and new.origin_kind is null and new.access_key is not null then
   select * into previous from finance_sefaz_documents where connection_id=new.connection_id and company_id=new.company_id and legal_entity_id=new.legal_entity_id and access_key=new.access_key and document_kind='summary' and origin_confirmed_at is not null order by origin_confirmed_at desc limit 1;
   if previous.id is not null then
     new.project_id:=previous.project_id; new.origin_kind:=previous.origin_kind; new.origin_id:=previous.origin_id; new.origin_label:=previous.origin_label; new.origin_confirmed_by:=previous.origin_confirmed_by; new.origin_confirmed_at:=previous.origin_confirmed_at;
   end if;
 end if;
 return new;
end; $$;
create trigger carry_sefaz_summary_origin before insert on public.finance_sefaz_documents for each row execute function public.carry_sefaz_summary_origin();

-- One lease shared by manual and scheduled synchronization. Only server credentials may use it.
create or replace function public.claim_sefaz_sync(p_connection_id uuid, p_token uuid)
returns setof public.finance_sefaz_connections language sql security definer set search_path=public as $$
 update public.finance_sefaz_connections set sync_token=p_token, sync_locked_until=now()+interval '5 minutes'
 where id=p_connection_id and status <> 'inactive' and next_sync_at<=now()
 and (sync_locked_until is null or sync_locked_until<now()) returning *;
$$;
revoke all on function public.claim_sefaz_sync(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_sefaz_sync(uuid,uuid) to service_role;

-- The candidate set is also used for confirmation; browser IDs cannot cross tenant, SPE or supplier.
create or replace function public.sefaz_origin_candidates(p_document_id uuid,p_project_id uuid)
returns table(kind text,id uuid,label text,description text,amount numeric,source_date date,status text,score integer,reasons text[])
language plpgsql security definer set search_path=public as $$
declare d public.finance_sefaz_documents; refs jsonb;
begin
 select * into d from finance_sefaz_documents where finance_sefaz_documents.id=p_document_id;
 if d.id is null or public.has_company_permission(d.company_id,'finance.invoices.view') is not true then raise exception 'Documento indisponível'; end if;
 if not exists(select 1 from projects p where p.id=p_project_id and p.company_id=d.company_id and p.legal_entity_id=d.legal_entity_id) then raise exception 'Obra não pertence à SPE da nota'; end if;
 refs:=coalesce(d.raw_summary->'purchase_references','[]'::jsonb);
 return query
 with sources as (
 select 'purchase_order'::text k,o.id i,o.order_number l,'Pedido de compra'::text ds,o.total_amount a,o.issue_date dt,o.status st,o.supplier_id sid
 from procurement_purchase_orders o where o.company_id=d.company_id and o.project_id=p_project_id and o.status not in ('draft','cancelled')
 union all
 select 'contract',c.id,c.contract_number,c.title,c.current_value,c.start_date,c.status,c.supplier_id
 from execution_service_contracts c where c.company_id=d.company_id and c.project_id=p_project_id and c.status in ('active','finished')
 union all
 select 'work_order',w.id,w.work_order_number,w.title,w.authorized_value,w.planned_start,w.status,w.supplier_id
 from execution_work_orders w where w.company_id=d.company_id and w.project_id=p_project_id and w.status not in ('draft','cancelled')
 ), matches as (
 select s.*, (d.total_amount is not null and abs(s.a-d.total_amount)<=0.05) exact_amount,
 (s.k='purchase_order' and refs ? s.l) exact_ref
 from sources s join suppliers sp on sp.id=s.sid and sp.company_id=d.company_id
 where regexp_replace(sp.tax_id,'\D','','g')=regexp_replace(d.issuer_tax_id,'\D','','g')
 and length(regexp_replace(d.issuer_tax_id,'\D','','g')) in (11,14)
 )
 select m.k,m.i,m.l,m.ds,m.a,m.dt,m.st,
 (40+case when m.exact_amount then 30 else 0 end+case when m.exact_ref then 25 else 0 end+case when abs(m.dt-d.issue_datetime::date)<=45 then 5 else 0 end)::integer,
 array['Mesmo CPF/CNPJ do emitente','Mesma obra e SPE'] || case when m.exact_amount then array['Valor total coincide'] else array['Conferir valor: pode ser faturamento parcial'] end || case when m.exact_ref then array['Número do pedido informado no XML'] else array[]::text[] end
 from matches m order by 8 desc,m.dt desc nulls last,m.i;
end; $$;
revoke all on function public.sefaz_origin_candidates(uuid,uuid) from public,anon;
grant execute on function public.sefaz_origin_candidates(uuid,uuid) to authenticated;

create table if not exists public.finance_sefaz_origin_audit (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
 project_id uuid not null references public.projects(id), document_id uuid not null references public.finance_sefaz_documents(id),
 origin_kind text not null,origin_id uuid,origin_label text,created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
alter table public.finance_sefaz_origin_audit enable row level security;
create policy sefaz_origin_audit_read on public.finance_sefaz_origin_audit for select to authenticated using(public.has_company_permission(company_id,'finance.invoices.view'));

create or replace function public.confirm_sefaz_origin(p_document_id uuid,p_project_id uuid,p_kind text,p_origin_id uuid default null)
returns void language plpgsql security definer set search_path=public as $$
declare d public.finance_sefaz_documents; source_label text;
begin
 select * into d from finance_sefaz_documents where id=p_document_id for update;
 if d.id is null or public.has_company_permission(d.company_id,'finance.invoices.manage') is not true then raise exception 'Sem permissão para vincular a nota'; end if;
 if d.processing_status='imported' or d.document_kind='event' then raise exception 'Documento já importado ou não vinculável'; end if;
 if not exists(select 1 from projects p where p.id=p_project_id and p.company_id=d.company_id and p.legal_entity_id=d.legal_entity_id) then raise exception 'Obra não pertence à SPE da nota'; end if;
 if p_kind='none' then
   if p_origin_id is not null then raise exception 'Origem inválida'; end if;
   source_label:='Sem solicitação, pedido, contrato ou OS vinculados';
 else
   select c.label into source_label from public.sefaz_origin_candidates(p_document_id,p_project_id) c where c.kind=p_kind and c.id=p_origin_id;
   if source_label is null then raise exception 'Origem incompatível com fornecedor, obra ou SPE'; end if;
 end if;
 update finance_sefaz_documents set project_id=p_project_id,origin_kind=p_kind,origin_id=p_origin_id,origin_label=source_label,origin_confirmed_by=auth.uid(),origin_confirmed_at=now(),updated_at=now() where id=d.id;
 insert into finance_sefaz_origin_audit(company_id,project_id,document_id,origin_kind,origin_id,origin_label,created_by) values(d.company_id,p_project_id,d.id,p_kind,p_origin_id,source_label,auth.uid());
end; $$;
revoke all on function public.confirm_sefaz_origin(uuid,uuid,text,uuid) from public,anon;
grant execute on function public.confirm_sefaz_origin(uuid,uuid,text,uuid) to authenticated;

create or replace function public.copy_sefaz_invoice_origin() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.imported_invoice_id is not null and new.imported_invoice_id is distinct from old.imported_invoice_id then
   if new.origin_kind is null or new.project_id is null then raise exception 'Confirme a origem antes de importar'; end if;
   update finance_electronic_invoices set sefaz_origin_kind=new.origin_kind,sefaz_origin_id=new.origin_id,sefaz_origin_label=new.origin_label
   where id=new.imported_invoice_id and company_id=new.company_id and project_id=new.project_id and legal_entity_id=new.legal_entity_id;
   if not found then raise exception 'Nota importada incompatível com a SPE e obra'; end if;
 end if;
 return new;
end; $$;
create trigger copy_sefaz_invoice_origin after update of imported_invoice_id on public.finance_sefaz_documents for each row execute function public.copy_sefaz_invoice_origin();

create or replace function public.import_confirmed_sefaz_invoice(
 p_document_id uuid,p_company_id uuid,p_project_id uuid,p_supplier_id uuid,p_order_id uuid,p_receipt_id uuid,
 p_xml_storage_path text,p_xml_file_name text,p_xml_hash text,p_payload jsonb,p_items jsonb,p_installments jsonb
) returns uuid language plpgsql security definer set search_path=public as $$
declare d public.finance_sefaz_documents; invoice_id uuid;
begin
 if public.has_company_permission(p_company_id,'finance.invoices.manage') is not true then raise exception 'Sem permissão'; end if;
 select * into d from finance_sefaz_documents where id=p_document_id and company_id=p_company_id for update;
 if d.id is null or d.project_id is distinct from p_project_id or d.origin_kind is null or d.document_kind<>'full_xml' then raise exception 'Confirme a origem desta nota na obra selecionada'; end if;
 if d.processing_status='imported' then raise exception 'Nota já importada'; end if;
 if d.sefaz_document_status in ('2','3') then raise exception 'Nota denegada ou cancelada na SEFAZ'; end if;
 if d.access_key is distinct from p_payload->>'access_key' then raise exception 'XML não corresponde ao documento SEFAZ'; end if;
 if d.origin_kind<>'none' and not exists(select 1 from public.sefaz_origin_candidates(d.id,p_project_id) c where c.kind=d.origin_kind and c.id=d.origin_id) then raise exception 'Origem deixou de estar disponível. Revise o vínculo'; end if;
 if (d.origin_kind='purchase_order' and p_order_id is distinct from d.origin_id) or (d.origin_kind<>'purchase_order' and p_order_id is not null) then raise exception 'Pedido diferente da origem confirmada'; end if;
 invoice_id:=public.save_finance_electronic_invoice(p_company_id,p_project_id,p_supplier_id,p_order_id,p_receipt_id,p_xml_storage_path,p_xml_file_name,p_xml_hash,p_payload,p_items,p_installments);
 update finance_sefaz_documents set processing_status='imported',imported_invoice_id=invoice_id,updated_at=now() where id=d.id;
 return invoice_id;
end; $$;
revoke all on function public.import_confirmed_sefaz_invoice(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.import_confirmed_sefaz_invoice(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb,jsonb) to authenticated;
-- Private material and synchronization state are writable only by server credentials.
revoke insert,update,delete on public.finance_sefaz_documents,public.finance_sefaz_connections,public.finance_sefaz_sync_logs from authenticated;
revoke select on public.finance_sefaz_connections from authenticated;
grant select(id,company_id,legal_entity_id,environment,state_code,tax_id,certificate_file_name,certificate_expires_at,last_nsu,max_nsu,last_sync_at,last_status_code,last_status_message,status,created_at,updated_at,auto_sync,next_sync_at) on public.finance_sefaz_connections to authenticated;
drop policy if exists sefaz_certificates_authenticated on storage.objects;
commit;
