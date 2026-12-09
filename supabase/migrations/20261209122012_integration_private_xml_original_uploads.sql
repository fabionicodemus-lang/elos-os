-- Private, service-only transfer queue for immutable XML originals.
create table public.integration_xml_original_uploads (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete restrict,
 project_id uuid not null references public.projects(id) on delete restrict,
 batch_key text not null,
 access_key text not null check(access_key ~ '^[0-9]{44}$'),
 xml_sha256 text not null check(xml_sha256 ~ '^[0-9a-f]{64}$'),
 file_size bigint not null check(file_size>0 and file_size<=5242880),
 storage_bucket text not null default 'electronic-invoice-xml' check(storage_bucket='electronic-invoice-xml'),
 storage_path text not null,
 file_name text not null,
 body_base64 text not null,
 source_metadata jsonb not null default '{}'::jsonb,
 status text not null default 'staged' check(status in('staged','uploaded','error')),
 storage_verified_at timestamptz,
 processing_error text,
 created_by uuid references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(company_id,project_id,access_key),
 check(storage_path like company_id::text||'/'||project_id::text||'/%'),
 check(jsonb_typeof(source_metadata)='object'),
 check(status<>'uploaded' or storage_verified_at is not null)
);
alter table public.integration_xml_original_uploads enable row level security;
revoke all on public.integration_xml_original_uploads from public,anon,authenticated;
grant select,insert,update on public.integration_xml_original_uploads to service_role;
comment on table public.integration_xml_original_uploads is 'Internal XML transfer queue. No authenticated/anonymous client access; only backend service role may transfer verified immutable originals.';
notify pgrst,'reload schema';
