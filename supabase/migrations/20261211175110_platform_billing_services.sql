begin;

create table public.platform_billing_services (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.platform_billing_clients(company_id),
 request_id uuid not null unique,
 category text not null check(category in ('setup','budget','schedule','budget_schedule','monitoring','other')),
 name text not null check(length(trim(name)) between 1 and 160),
 project_name text not null default '' check(length(project_name)<=150),
 total_amount numeric(14,2) not null check(total_amount>0),
 installments jsonb not null check(jsonb_typeof(installments)='array' and jsonb_array_length(installments) between 1 and 120),
 status text not null default 'active' check(status in ('active','cancelled')),
 created_by uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(id,company_id)
);
create index platform_billing_services_company_idx on public.platform_billing_services(company_id,created_at desc,id);
create index platform_billing_services_created_by_idx on public.platform_billing_services(created_by);
alter table public.platform_billing_services enable row level security;
create policy billing_services_read on public.platform_billing_services for select to authenticated using ((select private.is_elos_billing_owner()));
revoke all on public.platform_billing_services from anon,authenticated;
grant select on public.platform_billing_services to authenticated;
grant all on public.platform_billing_services to service_role;

alter table public.platform_billing_invoices
 add column service_id uuid,
 add column installment_number integer,
 add constraint platform_billing_service_fk foreign key(service_id,company_id) references public.platform_billing_services(id,company_id),
 add constraint platform_billing_installment_check check((service_id is null and installment_number is null) or (service_id is not null and installment_number is not null and installment_number between 1 and 120)),
 add constraint platform_billing_installment_unique unique(service_id,installment_number);

-- Contract installments are immutable through the generic draft form/API.
-- Creation/cancellation must preserve the aggregate and its audit trail.
drop policy billing_invoices_update on public.platform_billing_invoices;
create policy billing_invoices_update on public.platform_billing_invoices for update to authenticated
 using ((select private.is_elos_billing_owner()) and status='draft' and service_id is null)
 with check ((select private.is_elos_billing_owner()) and status in ('draft','cancelled') and service_id is null);

-- Privileged commands are scoped to the verified owner and validate the entire
-- aggregate before any write. Public entry points use SECURITY INVOKER.
create or replace function private.create_platform_billing_service(
 p_company_id uuid,p_request_id uuid,p_category text,p_name text,p_project_name text,p_total numeric,p_installments jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare
 v_id uuid; v_existing public.platform_billing_services; v_item jsonb; v_plan jsonb:='[]'::jsonb;
 v_amount numeric; v_sum numeric:=0; v_date date; v_previous_date date; v_index integer:=0;
begin
 if auth.uid() is null or not private.is_elos_billing_owner() then raise exception 'Acesso restrito à cobrança Elos.'; end if;
 if p_company_id is null or p_request_id is null or p_category is null or p_category not in ('setup','budget','schedule','budget_schedule','monitoring','other')
  or p_name is null or length(trim(p_name)) not between 1 and 160 or length(coalesce(p_project_name,''))>150 then raise exception 'Confira o cliente e os dados do serviço.'; end if;
 if p_total is null or p_total<=0 or p_total>=1000000000000 or p_total<>round(p_total,2) then raise exception 'Valor total inválido.'; end if;
 if p_installments is null or jsonb_typeof(p_installments)<>'array' then raise exception 'Informe as parcelas.'; end if;
 if jsonb_array_length(p_installments) not between 1 and 120 then raise exception 'Informe de 1 a 120 parcelas.'; end if;
 for v_item in select value from jsonb_array_elements(p_installments) loop
  if jsonb_typeof(v_item)<>'object' or coalesce(v_item->>'amount','') !~ '^\d{1,12}(\.\d{1,2})?$'
   or coalesce(v_item->>'due_date','') !~ '^20\d{2}-\d{2}-\d{2}$' then raise exception 'Valor ou vencimento de parcela inválido.'; end if;
  v_amount:=(v_item->>'amount')::numeric;
  v_date:=(v_item->>'due_date')::date;
  if v_amount<=0 or (v_previous_date is not null and v_date<v_previous_date) then raise exception 'As parcelas devem ser positivas e os vencimentos devem estar em ordem.'; end if;
  v_previous_date:=v_date; v_sum:=v_sum+v_amount;
  v_plan:=v_plan || jsonb_build_array(jsonb_build_object('amount',v_amount,'due_date',v_date));
 end loop;
 if v_sum<>p_total then raise exception 'A soma das parcelas deve ser igual ao valor total do serviço.'; end if;

 -- ON CONFLICT waits for a concurrent request and returns the same aggregate.
 -- Different payloads with the same key are rejected, never silently reused.
 insert into public.platform_billing_services(company_id,request_id,category,name,project_name,total_amount,installments)
 values(p_company_id,p_request_id,p_category,trim(p_name),trim(coalesce(p_project_name,'')),p_total,v_plan)
 on conflict(request_id) do nothing returning id into v_id;
 if v_id is null then
  select * into v_existing from public.platform_billing_services where request_id=p_request_id;
  if v_existing.company_id is distinct from p_company_id or v_existing.category is distinct from p_category
   or v_existing.name is distinct from trim(p_name) or v_existing.project_name is distinct from trim(coalesce(p_project_name,''))
   or v_existing.total_amount is distinct from p_total or v_existing.installments is distinct from v_plan then
   raise exception 'Esta solicitação já foi usada com outros dados. Atualize a página.';
  end if;
  return v_existing.id;
 end if;
 for v_item in select value from jsonb_array_elements(v_plan) loop
  v_index:=v_index+1;
  insert into public.platform_billing_invoices(company_id,request_id,kind,period,description,amount,due_date,service_id,installment_number)
  values(p_company_id,gen_random_uuid(),case when p_category='setup' then 'setup' else 'service' end,
   date_trunc('month',(v_item->>'due_date')::date)::date,
   trim(p_name)||' · Parcela '||v_index||'/'||jsonb_array_length(v_plan),
   (v_item->>'amount')::numeric,(v_item->>'due_date')::date,v_id,v_index);
 end loop;
 return v_id;
end $$;
revoke all on function private.create_platform_billing_service(uuid,uuid,text,text,text,numeric,jsonb) from public,anon;
grant execute on function private.create_platform_billing_service(uuid,uuid,text,text,text,numeric,jsonb) to authenticated;
create or replace function public.platform_create_billing_service(
 p_company_id uuid,p_request_id uuid,p_category text,p_name text,p_project_name text,p_total numeric,p_installments jsonb
) returns uuid language sql security invoker set search_path='' as $$
 select private.create_platform_billing_service(p_company_id,p_request_id,p_category,p_name,p_project_name,p_total,p_installments);
$$;
revoke all on function public.platform_create_billing_service(uuid,uuid,text,text,text,numeric,jsonb) from public,anon;
grant execute on function public.platform_create_billing_service(uuid,uuid,text,text,text,numeric,jsonb) to authenticated;

create or replace function private.cancel_platform_billing_service(p_service_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_service public.platform_billing_services;
begin
 if auth.uid() is null or not private.is_elos_billing_owner() then raise exception 'Acesso restrito à cobrança Elos.'; end if;
 select * into v_service from public.platform_billing_services where id=p_service_id for update;
 if not found then raise exception 'Serviço não encontrado.'; end if;
 if v_service.status='cancelled' then return v_service.id; end if;
 perform id from public.platform_billing_invoices where service_id=p_service_id order by installment_number for update;
 if exists(select 1 from public.platform_billing_invoices where service_id=p_service_id and (status not in ('draft','cancelled') or paid_amount<>0 or bank_identifier is not null)) then
  raise exception 'Há parcelas emitidas, em registro ou recebidas. O cancelamento exige conferência bancária.';
 end if;
 update public.platform_billing_invoices set status='cancelled' where service_id=p_service_id and status='draft';
 update public.platform_billing_services set status='cancelled',updated_at=now() where id=p_service_id;
 return p_service_id;
end $$;
revoke all on function private.cancel_platform_billing_service(uuid) from public,anon;
grant execute on function private.cancel_platform_billing_service(uuid) to authenticated;
create or replace function public.platform_cancel_billing_service(p_service_id uuid)
returns uuid language sql security invoker set search_path='' as $$select private.cancel_platform_billing_service(p_service_id);$$;
revoke all on function public.platform_cancel_billing_service(uuid) from public,anon;
grant execute on function public.platform_cancel_billing_service(uuid) to authenticated;

create view public.platform_billing_service_overview with (security_invoker=true) as
 select s.id,s.company_id,s.category,s.name,s.project_name,s.total_amount,s.status,s.created_at,
  jsonb_array_length(s.installments) as installment_count,
  c.name as client_name,
  coalesce(i.received,0) as received,
  coalesce(i.balance,0) as balance,
  coalesce(i.prepared_count,0) as prepared_count
 from public.platform_billing_services s
 join public.platform_billing_clients c on c.company_id=s.company_id
 left join lateral (
  select sum(paid_amount) as received,
   sum(case when status<>'cancelled' then greatest(amount-paid_amount,0) else 0 end) as balance,
   count(*) filter(where status='draft') as prepared_count
  from public.platform_billing_invoices where service_id=s.id
 ) i on true;
revoke all on public.platform_billing_service_overview from public,anon,authenticated;
grant select on public.platform_billing_service_overview to authenticated,service_role;
commit;
