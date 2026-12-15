begin;
-- Configuration belongs to the platform, not to a tenant. No credentials here.
create table public.platform_billing_sicredi (
 singleton boolean primary key default true check(singleton), agreement jsonb not null,
 last_number integer not null default 0 check(last_number between 0 and 99999),
 last_file integer not null default 0 check(last_file between 0 and 999999),
 file_day date, daily integer not null default 0 check(daily between 0 and 999),
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.platform_billing_sicredi enable row level security;
revoke all on public.platform_billing_sicredi from public,anon,authenticated;
grant select,update on public.platform_billing_sicredi to service_role;
alter table public.platform_billing_clients add column billing_address jsonb;
grant insert(billing_address),update(billing_address) on public.platform_billing_clients to authenticated;
alter table public.platform_billing_invoices add column bank_ticket jsonb, add column bank_batch uuid,
 add column bank_channel text check(bank_channel in ('cnab','api'));
create unique index platform_billing_sicredi_number on public.platform_billing_invoices(bank_identifier) where bank_identifier is not null;
create table public.platform_billing_files (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.platform_billing_clients(company_id),
 file_name text not null, body text not null, sequence_no integer not null unique,
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.platform_billing_files enable row level security;
revoke all on public.platform_billing_files from public,anon,authenticated;
grant select,insert on public.platform_billing_files to service_role;
alter table public.platform_billing_invoices add constraint platform_billing_file_fk foreign key(bank_batch) references public.platform_billing_files(id);
create index platform_billing_file_idx on public.platform_billing_invoices(bank_batch);
create index platform_billing_files_actor_idx on public.platform_billing_files(created_by);
create index platform_billing_files_company_idx on public.platform_billing_files(company_id,created_at);
alter table public.platform_billing_events add column bank_event_key text;
create unique index platform_billing_event_unique on public.platform_billing_events(invoice_id,bank_event_key) where bank_event_key is not null;

-- The server verifies the signed-in account before using this restricted transaction.
create function public.platform_billing_bank(p_actor uuid, p_action text, p_data jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 cfg public.platform_billing_sicredi; inv public.platform_billing_invoices; item jsonb;
 batch uuid; n int:=0; changed int:=0; skipped int:=0; unmatched int:=0; reviews int:=0; next_daily int;
 day_sp date:=(now() at time zone 'America/Sao_Paulo')::date;
 next_status text; event_key text; c uuid; old_status text;
begin
 select * into strict cfg from public.platform_billing_sicredi where singleton for update;
 if p_actor is distinct from cfg.created_by or not exists(select 1 from public.platform_admins
   where user_id=p_actor and status='active') then raise exception 'Acesso restrito'; end if;
 if p_action in ('cnab','api') then
  c:=(p_data->>'company')::uuid;
  next_daily:=case when cfg.file_day=day_sp then cfg.daily+1 else 1 end;
  if p_data->>'issued' is distinct from day_sp::text or (p_data->>'last')::int is distinct from cfg.last_number
   or coalesce(jsonb_array_length(p_data->'tickets'),0) not between 1 and (case when p_action='api' then 1 else 25 end)
   or not exists(select 1 from public.platform_billing_clients where company_id=c and active and billing_address=p_data->'address' for share)
   then raise exception 'Reserva desatualizada'; end if;
  if p_action='cnab' then
   if (p_data->>'sequence')::int is distinct from cfg.last_file+1 or (p_data->>'daily')::int is distinct from next_daily
    or coalesce(p_data->>'body','')='' then raise exception 'Sequência inválida'; end if;
   insert into public.platform_billing_files(company_id,file_name,body,sequence_no,created_by)
     values(c,p_data->>'filename',p_data->>'body',cfg.last_file+1,p_actor) returning id into batch;
  end if;
  for item in select value from jsonb_array_elements(p_data->'tickets') loop
   n:=n+1;
   select * into strict inv from public.platform_billing_invoices where id=(item->>'id')::uuid and company_id=c for update;
   if inv.status<>'draft' or inv.paid_amount<>0 or inv.bank_identifier is not null or inv.due_date<day_sp
    or inv.due_date is distinct from (item->>'due_date')::date or inv.amount is distinct from (item->>'amount')::numeric
    or inv.payer_document is distinct from item->>'payer_document' or inv.payer_name is distinct from item->>'payer_name'
    or item->'agreement' is distinct from cfg.agreement or item->'address' is distinct from p_data->'address'
    or item->>'issued' is distinct from day_sp::text or left(item->>'number',8) is distinct from to_char(day_sp,'YY')||'2'||lpad((cfg.last_number+n)::text,5,'0')
    then raise exception 'Cobrança alterada ou já reservada'; end if;
   update public.platform_billing_invoices set status='registering',bank_identifier=item->>'number',bank_ticket=item,
    bank_batch=batch,bank_channel=p_action where id=inv.id;
   insert into public.platform_billing_events(company_id,invoice_id,action,details,created_by)
    values(c,inv.id,'bank_reserved',jsonb_build_object('channel',p_action,'number',item->>'number','file',p_data->>'filename'),p_actor);
  end loop;
  update public.platform_billing_sicredi set last_number=last_number+n,
    last_file=last_file+case when batch is null then 0 else 1 end,
    file_day=case when batch is null then file_day else day_sp end,
    daily=case when batch is null then cfg.daily else next_daily end,updated_at=now() where singleton;
  return jsonb_build_object('batch',batch,'count',n);
 elsif p_action in ('return','lookup') then
  for item in select value from jsonb_array_elements(p_data) loop
   select * into inv from public.platform_billing_invoices where bank_identifier=item->>'number' for update;
   if not found or inv.bank_ticket is null or inv.bank_ticket->'agreement' is distinct from cfg.agreement
    or inv.bank_ticket->>'reference' is distinct from item->>'reference'
    or inv.payer_document is distinct from item->>'document' or inv.due_date is distinct from (item->>'due')::date
    or inv.amount*100 is distinct from (item->>'cents')::numeric or (item->>'date')::date < (inv.bank_ticket->>'issued')::date
    or (item->>'date')::date>day_sp or (p_action='lookup' and inv.bank_channel<>'api')
    then unmatched:=unmatched+1; continue; end if;
   event_key:=md5(item::text);
   if exists(select 1 from public.platform_billing_events where invoice_id=inv.id and bank_event_key=event_key)
    then skipped:=skipped+1; continue; end if;
   old_status:=inv.status;
   next_status:=case
     when inv.status in ('paid','cancelled') then inv.status
     when item->>'code'='02' and inv.status='registering' then 'registered'
     when item->>'code' in ('06','61') and (item->>'paid')::numeric=inv.amount*100 and inv.status in ('registered','registering') then 'paid'
     when item->>'code' in ('03','06','09','17','61','26','30','36','99') then 'review'
     else inv.status end;
   if next_status='review' then reviews:=reviews+1; end if;
   if next_status<>old_status then
    update public.platform_billing_invoices set status=next_status,last_checked_at=now(),
     paid_amount=case when next_status='paid' then amount else paid_amount end,
     paid_at=case when next_status='paid' then ((item->>'date')::date+time '12:00') at time zone 'America/Sao_Paulo' else paid_at end
     where id=inv.id;
    changed:=changed+1;
   else update public.platform_billing_invoices set last_checked_at=now() where id=inv.id; end if;
   insert into public.platform_billing_events(company_id,invoice_id,action,bank_event_key,details,created_by)
    values(inv.company_id,inv.id,p_action,event_key,(item-'document')||jsonb_build_object('status',next_status,'source',p_action),p_actor);
  end loop;
  return jsonb_build_object('changed',changed,'skipped',skipped,'unmatched',unmatched,'reviews',reviews);
 end if;
 raise exception 'Ação inválida';
end $$;
revoke all on function public.platform_billing_bank(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.platform_billing_bank(uuid,text,jsonb) to service_role;
commit;
