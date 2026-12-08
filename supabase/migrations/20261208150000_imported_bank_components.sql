-- Read-only composition of imported bank movements. These links never settle a
-- title, consume a credit, issue a boleto or post another bank transaction.
create table public.finance_imported_bank_components (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id),
 project_id uuid not null references public.projects(id),
 bank_transaction_id uuid not null references public.finance_bank_transactions(id),
 source_event_id uuid references public.eobra_source_events(id),
 credit_balance_id uuid references public.finance_imported_credit_balances(id),
 title_kind text not null check(title_kind in ('receivable','payable')),
 amount numeric(18,2) not null check(amount>0),
 evidence jsonb not null check(jsonb_typeof(evidence)='object'),
 created_by uuid default auth.uid() references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check(num_nonnulls(source_event_id,credit_balance_id)=1)
);
create unique index finance_imported_bank_component_event on public.finance_imported_bank_components(bank_transaction_id,source_event_id) where source_event_id is not null;
create unique index finance_imported_bank_component_credit on public.finance_imported_bank_components(bank_transaction_id,credit_balance_id) where credit_balance_id is not null;
create index finance_imported_bank_component_event_total on public.finance_imported_bank_components(source_event_id) where source_event_id is not null;
create index finance_imported_bank_component_credit_total on public.finance_imported_bank_components(credit_balance_id) where credit_balance_id is not null;
create index finance_imported_bank_component_scope on public.finance_imported_bank_components(company_id,project_id,bank_transaction_id);
alter table public.finance_imported_bank_components enable row level security;
revoke all on public.finance_imported_bank_components from public,anon,authenticated,service_role;
grant select on public.finance_imported_bank_components to authenticated;
create policy finance_imported_bank_components_read on public.finance_imported_bank_components for select to authenticated
 using(public.is_company_member(company_id) and public.has_company_permission(company_id,'finance.bank_accounts.view'));

create function finance_private.imported_bank_component_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare b public.finance_bank_transactions%rowtype;e public.eobra_source_events%rowtype;c public.finance_imported_credit_balances%rowtype;used numeric;target_kind text;
begin
 if tg_op<>'INSERT' then raise exception 'Composição histórica é imutável; preserve a evidência original.';end if;
 select * into b from public.finance_bank_transactions where id=new.bank_transaction_id for update;
 if b.id is null or b.company_id<>new.company_id or b.source_system is distinct from 'eobra_bank_statement' or b.status='cancelled'
   or (b.project_id is not null and b.project_id<>new.project_id)
   or not exists(select 1 from public.projects where id=new.project_id and company_id=new.company_id)
   or new.evidence->>'bank_source_id' is distinct from b.source_id then raise exception 'Movimento ou evidência fora do escopo da importação.';end if;
 select coalesce(sum(amount),0) into used from public.finance_imported_bank_components where bank_transaction_id=b.id;
 if used+new.amount>b.amount then raise exception 'Composição excede o movimento bancário.';end if;
 if new.source_event_id is not null then
   select * into e from public.eobra_source_events where id=new.source_event_id for update;
   if e.id is null or e.company_id<>new.company_id or e.project_id is distinct from new.project_id
     or e.entity<>'settlement' or e.kind<>'payment' or e.posting_policy<>'historical_source_only'
     or num_nonnulls(e.receivable_id,e.payable_id)<>1
     or split_part(b.source_id,'|',1)<>e.source_host
     or new.evidence->>'target_source_id' is distinct from e.source_id
     or (e.bank_transaction_id is not null and e.bank_transaction_id<>b.id)
     or (b.receivable_id is not null and b.receivable_id is distinct from e.receivable_id)
     or (b.payable_id is not null and b.payable_id is distinct from e.payable_id) then raise exception 'Baixa histórica incompatível com o movimento.';end if;
   target_kind:=case when e.receivable_id is not null then 'receivable' else 'payable' end;
   select coalesce(sum(amount),0) into used from public.finance_imported_bank_components where source_event_id=e.id;
   if used+new.amount>e.amount then raise exception 'Composição excede a baixa histórica.';end if;
 else
   select * into c from public.finance_imported_credit_balances where id=new.credit_balance_id for update;
   if c.id is null or c.company_id<>new.company_id or c.project_id is distinct from new.project_id
     or split_part(b.source_id,'|',1)<>c.source_host
     or new.evidence->>'target_source_id' is distinct from c.source_id
     or (b.receivable_id is not null and not exists(select 1 from public.receivables r where r.id=b.receivable_id and r.company_id=new.company_id and r.project_id=new.project_id and r.source_id=c.source_host||'|receivable|'||c.source_installment_id))
     or (b.payable_id is not null and not exists(select 1 from public.payables p where p.id=b.payable_id and p.company_id=new.company_id and p.project_id=new.project_id and p.source_id=c.source_host||'|payable|'||c.source_installment_id)) then raise exception 'Crédito histórico incompatível com o movimento.';end if;
   target_kind:=c.direction;
   select coalesce(sum(amount),0) into used from public.finance_imported_bank_components where credit_balance_id=c.id;
   if used+new.amount>c.original_amount then raise exception 'Composição excede o crédito histórico.';end if;
 end if;
 if new.title_kind is distinct from target_kind or b.direction is distinct from (case target_kind when 'receivable' then 'credit' else 'debit' end) then raise exception 'Direção financeira incompatível.';end if;
 return new;
end;$$;
revoke all on function finance_private.imported_bank_component_guard() from public,anon,authenticated,service_role;
create trigger finance_imported_bank_component_guard before insert or update or delete on public.finance_imported_bank_components for each row execute function finance_private.imported_bank_component_guard();
create trigger finance_imported_bank_component_audit after insert or update or delete on public.finance_imported_bank_components for each row execute function public.security_audit_row_change();

create function finance_private.protect_imported_bank_composition() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.finance_imported_bank_components where bank_transaction_id=old.id) then
   if tg_op='DELETE' then return old;else return new;end if;
 end if;
 if tg_op='DELETE' then raise exception 'Movimento possui composição histórica conferida.';end if;
 if row(new.company_id,new.bank_account_id,new.amount,new.direction,new.transaction_date,new.source_system,new.source_id,new.receivable_id,new.payable_id)
   is distinct from row(old.company_id,old.bank_account_id,old.amount,old.direction,old.transaction_date,old.source_system,old.source_id,old.receivable_id,old.payable_id)
   or new.status='cancelled' or exists(select 1 from public.finance_imported_bank_components c where c.bank_transaction_id=old.id and new.project_id is not null and c.project_id<>new.project_id)
 then raise exception 'Movimento possui composição histórica; preserve valores, conta e vínculos.';end if;
 return new;
end;$$;
revoke all on function finance_private.protect_imported_bank_composition() from public,anon,authenticated,service_role;
create trigger finance_imported_bank_composition_protection before update or delete on public.finance_bank_transactions for each row execute function finance_private.protect_imported_bank_composition();

comment on table public.finance_imported_bank_components is 'Audited allocation of an existing imported bank movement to existing source settlements or imported credits. No cash or credit mutation; not external bank-statement reconciliation. Owner-managed, read-only to authorized company users.';
