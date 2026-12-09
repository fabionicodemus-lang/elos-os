-- Multa por atraso padrão: uma regra do empreendimento (sale_id nulo) e,
-- quando o contrato tiver cláusula diferente, uma exceção por venda.
-- A regra só sugere o valor; o lançamento continua manual e auditado em
-- collection_adjust_amount.
create table public.finance_late_fee_policies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  project_id uuid not null references public.projects(id),
  sale_id uuid references public.sales(id),
  fine_percent numeric(7,4) not null check (fine_percent >= 0 and fine_percent <= 20),
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (company_id, project_id, sale_id)
);
create table public.finance_late_fee_policy_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  project_id uuid not null references public.projects(id),
  sale_id uuid references public.sales(id),
  before_percent numeric(7,4),
  after_percent numeric(7,4),
  reason text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index finance_late_fee_policy_events_scope_idx on public.finance_late_fee_policy_events(company_id, project_id, created_at desc);
alter table public.finance_late_fee_policies enable row level security;
alter table public.finance_late_fee_policy_events enable row level security;
create policy late_fee_policy_read on public.finance_late_fee_policies for select to authenticated
  using (public.has_company_permission(company_id, 'receivables.view') or public.has_company_permission(company_id, 'sales.view'));
create policy late_fee_policy_event_read on public.finance_late_fee_policy_events for select to authenticated
  using (public.has_company_permission(company_id, 'receivables.view'));
revoke all on public.finance_late_fee_policies, public.finance_late_fee_policy_events from public, anon, authenticated;
grant select on public.finance_late_fee_policies, public.finance_late_fee_policy_events to authenticated;

-- p_percent nulo remove a regra (do contrato ou do empreendimento).
create function finance_private.collection_save_late_fee_policy(p_company uuid, p_project uuid, p_sale uuid, p_percent numeric, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare previous numeric;
begin
  perform finance_private.collection_permission(p_company, 'receivables.manage');
  perform 1 from public.projects where id = p_project and company_id = p_company for update;
  if not found then raise exception 'Empreendimento inválido.'; end if;
  if p_sale is not null and not exists (select 1 from public.sales where id = p_sale and company_id = p_company and project_id = p_project) then
    raise exception 'Contrato não pertence ao empreendimento.';
  end if;
  if p_percent is not null and (p_percent < 0 or p_percent > 20 or round(p_percent, 4) <> p_percent) then
    raise exception 'Informe a multa em %% entre 0 e 20, com até quatro casas decimais.';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 or length(p_reason) > 500 then
    raise exception 'Informe a origem da regra (cláusula do contrato) com 5 a 500 caracteres.';
  end if;
  select fine_percent into previous from public.finance_late_fee_policies
   where company_id = p_company and project_id = p_project and sale_id is not distinct from p_sale;
  if p_percent is null then
    delete from public.finance_late_fee_policies
     where company_id = p_company and project_id = p_project and sale_id is not distinct from p_sale;
  else
    insert into public.finance_late_fee_policies(company_id, project_id, sale_id, fine_percent, created_by, updated_by)
    values (p_company, p_project, p_sale, p_percent, auth.uid(), auth.uid())
    on conflict (company_id, project_id, sale_id) do update
      set fine_percent = excluded.fine_percent, updated_by = auth.uid(), updated_at = now();
  end if;
  insert into public.finance_late_fee_policy_events(company_id, project_id, sale_id, before_percent, after_percent, reason, created_by)
  values (p_company, p_project, p_sale, previous, p_percent, trim(p_reason), auth.uid());
end $$;
create function public.collection_save_late_fee_policy(p_company uuid, p_project uuid, p_sale uuid, p_percent numeric, p_reason text)
returns void language sql security invoker set search_path = '' as $$
  select finance_private.collection_save_late_fee_policy(p_company, p_project, p_sale, p_percent, p_reason)
$$;
revoke all on function public.collection_save_late_fee_policy(uuid, uuid, uuid, numeric, text),
  finance_private.collection_save_late_fee_policy(uuid, uuid, uuid, numeric, text) from public, anon;
grant execute on function public.collection_save_late_fee_policy(uuid, uuid, uuid, numeric, text),
  finance_private.collection_save_late_fee_policy(uuid, uuid, uuid, numeric, text) to authenticated;
