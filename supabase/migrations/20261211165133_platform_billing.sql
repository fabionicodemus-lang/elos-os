begin;

-- Platform billing is private to the verified founding account, including when
-- another tenant owner calls the Data API directly.
create schema if not exists private;
create or replace function private.is_elos_billing_owner()
returns boolean language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and exists (
  select 1 from public.platform_admins a join auth.users u on u.id=a.user_id
  where a.user_id=auth.uid() and a.status='active' and u.email_confirmed_at is not null
   and md5(lower(u.email))='c055d77c475516b18ca9f396b630978b'
 );
$$;
revoke all on function private.is_elos_billing_owner() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.is_elos_billing_owner() to authenticated;

create or replace function public.is_platform_admin()
returns boolean language sql stable security invoker set search_path='' as $$
 select private.is_elos_billing_owner();
$$;
revoke all on function public.is_platform_admin() from public,anon;
grant execute on function public.is_platform_admin() to authenticated;


create table public.platform_billing_clients (
 company_id uuid primary key references public.companies(id),
 name text not null check(length(trim(name)) between 1 and 150),
 document text not null default '' check(document='' or document ~ '^(\d{11}|\d{14})$'),
 email text not null default '' check(length(email)<=254),
 phone text not null default '' check(phone='' or phone ~ '^\d{10,15}$'),
 plan text not null default '' check(length(plan)<=100),
 monthly_amount numeric(14,2) not null default 0 check(monthly_amount>=0),
 due_day integer not null default 10 check(due_day between 1 and 28),
 active boolean not null default true,
 created_by uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.platform_billing_invoices (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.platform_billing_clients(company_id),
 request_id uuid not null unique,
 kind text not null check(kind in ('monthly','setup','service')),
 period date not null check(extract(day from period)=1),
 description text not null check(length(trim(description)) between 1 and 200),
 amount numeric(14,2) not null check(amount>0),
 due_date date not null,
 status text not null default 'draft' check(status in ('draft','registering','registered','review','paid','cancelled')),
 payer_name text not null, payer_document text not null, payer_email text not null, payer_phone text not null,
 provider text not null default 'sicredi' check(provider='sicredi'),
 bank_identifier text, paid_amount numeric(14,2) not null default 0 check(paid_amount>=0),
 paid_at timestamptz, last_checked_at timestamptz, sent_at timestamptz,
 created_by uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(status<>'paid' or (paid_amount>=amount and paid_at is not null and bank_identifier is not null)),
 check(status<>'registered' or bank_identifier is not null)
);
create unique index platform_billing_monthly_unique on public.platform_billing_invoices(company_id,period) where kind='monthly' and status<>'cancelled';
create index platform_billing_due_idx on public.platform_billing_invoices(due_date,id);
create index platform_billing_company_idx on public.platform_billing_invoices(company_id,period);
create table public.platform_billing_events (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
 invoice_id uuid not null references public.platform_billing_invoices(id),
 action text not null, details jsonb not null,
 created_by uuid references auth.users(id) default auth.uid(),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index platform_billing_events_invoice_idx on public.platform_billing_events(invoice_id,created_at);

alter table public.platform_billing_clients enable row level security;
alter table public.platform_billing_invoices enable row level security;
alter table public.platform_billing_events enable row level security;
create policy billing_clients_select on public.platform_billing_clients for select to authenticated using ((select private.is_elos_billing_owner()));
create policy billing_clients_insert on public.platform_billing_clients for insert to authenticated with check ((select private.is_elos_billing_owner()) and created_by=auth.uid());
create policy billing_clients_update on public.platform_billing_clients for update to authenticated using ((select private.is_elos_billing_owner())) with check ((select private.is_elos_billing_owner()));
create policy billing_invoices_select on public.platform_billing_invoices for select to authenticated using ((select private.is_elos_billing_owner()));
create policy billing_invoices_insert on public.platform_billing_invoices for insert to authenticated with check ((select private.is_elos_billing_owner()) and created_by=auth.uid() and status='draft' and paid_amount=0 and bank_identifier is null);
create policy billing_invoices_update on public.platform_billing_invoices for update to authenticated using ((select private.is_elos_billing_owner()) and status='draft') with check ((select private.is_elos_billing_owner()) and status in ('draft','cancelled'));
create policy billing_events_select on public.platform_billing_events for select to authenticated using ((select private.is_elos_billing_owner()));
revoke all on public.platform_billing_clients, public.platform_billing_invoices, public.platform_billing_events from anon, authenticated;
grant select on public.platform_billing_clients, public.platform_billing_invoices, public.platform_billing_events to authenticated;
grant insert(company_id,name,document,email,phone,plan,monthly_amount,due_day,active), update(name,document,email,phone,plan,monthly_amount,due_day,active) on public.platform_billing_clients to authenticated;
grant insert(company_id,request_id,kind,period,description,amount,due_date), update(description,amount,due_date,status) on public.platform_billing_invoices to authenticated;
grant all on public.platform_billing_clients, public.platform_billing_invoices, public.platform_billing_events to service_role;

-- Payer fields are captured server-side. Changes to client profiles do not
-- rewrite historical invoices. No role in the browser can fabricate settlement.
create or replace function private.prepare_platform_billing_invoice()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c public.platform_billing_clients;
begin
 if tg_op='INSERT' then
  select * into c from public.platform_billing_clients where company_id=new.company_id and active;
  if not found then raise exception 'Cliente de cobrança inativo ou inexistente.'; end if;
  new.payer_name:=c.name; new.payer_document:=c.document; new.payer_email:=c.email; new.payer_phone:=c.phone;
 end if;
 new.updated_at:=now();
 return new;
end $$;
revoke all on function private.prepare_platform_billing_invoice() from public,anon,authenticated;
create trigger platform_billing_invoice_prepare before insert or update on public.platform_billing_invoices for each row execute function private.prepare_platform_billing_invoice();
create or replace function private.audit_platform_billing_invoice()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and not private.is_elos_billing_owner() then raise exception 'Acesso restrito à cobrança Elos.'; end if;
 insert into public.platform_billing_events(company_id,invoice_id,action,details)
 values(new.company_id,new.id,case when tg_op='INSERT' then 'prepared' else 'updated' end,
 jsonb_build_object('status',new.status,'amount',new.amount,'due_date',new.due_date,'paid_amount',new.paid_amount,'previous',case when tg_op='UPDATE' then jsonb_build_object('status',old.status,'amount',old.amount,'due_date',old.due_date,'paid_amount',old.paid_amount) else null end));
 return new;
end $$;
revoke all on function private.audit_platform_billing_invoice() from public,anon,authenticated;
create trigger platform_billing_invoice_audit after insert or update on public.platform_billing_invoices for each row execute function private.audit_platform_billing_invoice();

create or replace function public.platform_billing_summary(p_month date, p_company uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'prepared',coalesce(sum(amount) filter(where status='draft'),0),
 'open',coalesce(sum(greatest(amount-paid_amount,0)) filter(where status in ('registered','review','registering')),0),
 'overdue',coalesce(sum(greatest(amount-paid_amount,0)) filter(where status='registered' and due_date<(now() at time zone 'America/Sao_Paulo')::date),0),
 'received',coalesce(sum(paid_amount) filter(where status<>'cancelled'),0))
 from public.platform_billing_invoices
 where due_date>=date_trunc('month',p_month)::date and due_date<(date_trunc('month',p_month)+interval '1 month')::date
 and (p_company is null or company_id=p_company);
$$;
revoke all on function public.platform_billing_summary(date,uuid) from public,anon;
grant execute on function public.platform_billing_summary(date,uuid) to authenticated;
create or replace function private.touch_platform_billing_client()
returns trigger language plpgsql security invoker set search_path='' as $$
begin new.updated_at:=now(); return new; end $$;
revoke all on function private.touch_platform_billing_client() from public,anon,authenticated;
create trigger platform_billing_client_touch before update on public.platform_billing_clients for each row execute function private.touch_platform_billing_client();
commit;
