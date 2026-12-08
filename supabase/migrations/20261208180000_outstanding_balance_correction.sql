-- Explicit user-approved outstanding balance; paid history is never revalued.
create table public.receivable_balance_correction_policies (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
 project_id uuid not null references public.projects(id),receivable_id uuid not null unique references public.receivables(id),
 source_record_id uuid not null references public.eobra_migration_records(id),
 base_month date not null,correction_index_id uuid not null references public.correction_indices(id),base_value numeric(18,6) not null check(base_value>0),
 original_amount numeric(16,2) not null check(original_amount>0),paid_snapshot numeric(16,2) not null check(paid_snapshot>0),balance_snapshot numeric(16,2) not null check(balance_snapshot>0),snapshot_month date not null,snapshot_amount numeric(16,2) not null,
 evidence jsonb not null,enabled boolean not null default true,state text not null default 'active' check(state in('active','blocked','suspended','review_required')),
 last_checked_month date not null,last_series_hash text not null,last_error text,
 created_by uuid default auth.uid() references auth.users(id),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check(base_month=date_trunc('month',base_month)::date and snapshot_month=date_trunc('month',snapshot_month)::date and base_month<=snapshot_month)
);
create table public.receivable_balance_correction_events (
 id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id),project_id uuid not null references public.projects(id),
 policy_id uuid not null references public.receivable_balance_correction_policies(id),receivable_id uuid not null references public.receivables(id),
 event_type text not null,reference_month date not null,old_amount numeric(16,2),new_amount numeric(16,2),details jsonb not null,
 created_by uuid default auth.uid() references auth.users(id),created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create table finance_correction_private.balance_intents (
 transaction_id bigint not null,receivable_id uuid not null,company_id uuid not null,project_id uuid not null,
 correction_amount numeric(16,2) not null,adjusted_amount numeric(16,2) not null,reference_month date not null,reference_value numeric(18,6) not null,
 primary key(transaction_id,receivable_id)
);
alter table finance_correction_private.balance_intents enable row level security;
revoke all on finance_correction_private.balance_intents from public,anon,authenticated,service_role;
do $$declare t text;begin
 foreach t in array array['receivable_balance_correction_policies','receivable_balance_correction_events'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy %I on public.%I for select to authenticated using(public.is_company_member(company_id) and (public.has_company_permission(company_id,''receivables.view'') or public.has_company_permission(company_id,''receivables.manage'')))',t||'_read',t);
  execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.security_audit_row_change()',t||'_audit',t);
 end loop;
end;$$;
create trigger balance_correction_events_immutable before update or delete on public.receivable_balance_correction_events for each row execute function finance_correction_private.immutable_evidence();


create function finance_correction_private.balance_policy_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare r public.receivables%rowtype;d jsonb;calc jsonb;
begin
 if tg_op='DELETE' then raise exception 'Preserve a política histórica.';end if;
 if tg_op='UPDATE' then
  if (to_jsonb(new)-array['enabled','state','last_checked_month','last_series_hash','last_error','updated_at']) is distinct from (to_jsonb(old)-array['enabled','state','last_checked_month','last_series_hash','last_error','updated_at']) or (not old.enabled and new.enabled) then raise exception 'Regra revisada é imutável.';end if;
  return new;
 end if;
 select * into r from public.receivables where id=new.receivable_id for update;
 select rec.normalized_data into d from public.eobra_migration_records rec
 join public.eobra_migration_runs run on run.id=rec.run_id and run.company_id=rec.company_id and run.status='imported'
 join public.eobra_migration_ledger l on l.record_id=rec.id and l.company_id=rec.company_id and l.project_id=rec.project_id and l.record_hash=rec.record_hash and l.disposition='canonical' and l.entity='receivable' and l.targets->>'receivables'=new.receivable_id::text
 where rec.id=new.source_record_id and rec.company_id=new.company_id and rec.project_id=new.project_id and rec.entity='receivable'
 and r.source_id=run.source_host||'|receivable|'||rec.source_id;
 calc:=finance_correction_private.evaluate(new.company_id,new.correction_index_id,new.base_month,new.base_value,new.snapshot_month,new.balance_snapshot,0,0,0,0);
 if r.id is null or d is null or r.company_id<>new.company_id or r.project_id<>new.project_id or r.source_system<>'eobra_snapshot'
 or r.status not in('open','partial') or r.paid_amount is distinct from new.paid_snapshot or r.correction_index_id is not null
 or exists(select 1 from public.receivable_correction_policies where receivable_id=r.id)
 or exists(select 1 from public.receivable_fixed_correction_policies where receivable_id=r.id)
 or new.original_amount is distinct from r.amount or new.original_amount is distinct from (d->>'original_amount')::numeric
 or new.snapshot_amount is distinct from r.adjusted_amount or new.balance_snapshot is distinct from r.adjusted_amount-r.paid_amount
 or new.base_month<>new.snapshot_month or new.snapshot_month<>finance_correction_private.current_month() or new.last_checked_month<>new.snapshot_month
 or calc->'ok' is distinct from 'true'::jsonb or new.last_series_hash is distinct from calc->>'series_hash'
 or new.evidence->>'decision' is distinct from 'approved_outstanding_balance_rebase'
 or nullif(new.evidence->>'user_decision','') is null
 or new.evidence->'source_snapshot' is distinct from jsonb_build_object('source_id',r.source_id,'current_amount',r.adjusted_amount::text,'paid_amount',r.paid_amount::text,'balance_amount',(r.adjusted_amount-r.paid_amount)::numeric(16,2)::text)
 or coalesce(r.installment_interest_amount,0)<>0 or coalesce(r.late_fee_amount,0)<>0 or coalesce(r.other_accrual_amount,0)<>0 or coalesce(r.discount_amount,0)<>0
 then raise exception 'Rebase não confere com a parcela e a decisão auditada desta empresa.';end if;
 return new;
end;$$;
create trigger balance_policy_guard before insert or update or delete on public.receivable_balance_correction_policies for each row execute function finance_correction_private.balance_policy_guard();

create function finance_correction_private.balance_title_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.receivable_balance_correction_policies%rowtype;
begin
 select * into p from public.receivable_balance_correction_policies where receivable_id=old.id;
 if not found then return new;end if;
 new.correction_locked:=true;
 if new.company_id<>p.company_id or new.project_id<>p.project_id or new.correction_index_id is not null or new.adjustment_index is distinct from old.adjustment_index or new.correction_base_month is distinct from old.correction_base_month or new.correction_base_value is distinct from old.correction_base_value then raise exception 'Empresa, obra e modalidade da correção de saldo devem ser preservadas.';end if;
 if new.adjusted_amount is distinct from new.amount+new.correction_amount+coalesce(new.installment_interest_amount,0)+coalesce(new.late_fee_amount,0)+coalesce(new.other_accrual_amount,0)-coalesce(new.discount_amount,0) then raise exception 'Componentes financeiros inconsistentes.';end if;
 if (new.correction_amount is distinct from old.correction_amount or new.correction_reference_month is distinct from old.correction_reference_month or new.correction_reference_value is distinct from old.correction_reference_value
 or (new.adjusted_amount is distinct from old.adjusted_amount and new.amount is not distinct from old.amount and new.installment_interest_amount is not distinct from old.installment_interest_amount and new.late_fee_amount is not distinct from old.late_fee_amount and new.other_accrual_amount is not distinct from old.other_accrual_amount and new.discount_amount is not distinct from old.discount_amount))
 and not exists(select 1 from finance_correction_private.balance_intents i where i.transaction_id=txid_current() and i.receivable_id=new.id and i.company_id=new.company_id and i.project_id=new.project_id and i.correction_amount=new.correction_amount and i.adjusted_amount=new.adjusted_amount and i.reference_month=new.correction_reference_month and i.reference_value=new.correction_reference_value)
 then raise exception 'Reajuste de saldo exige cálculo validado.';end if;
 return new;
end;$$;
create trigger finance_balance_correction_guard before update on public.receivables for each row execute function finance_correction_private.balance_title_guard();
create function finance_correction_private.balance_title_after() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.receivable_balance_correction_policies%rowtype;reason text;st text;
begin
 select * into p from public.receivable_balance_correction_policies where receivable_id=new.id and company_id=new.company_id and enabled for update;
 if not found then return new;end if;
 if new.status not in('open','partial') then st:='suspended';reason:='Quitação ou cancelamento preservado.';
 elsif new.paid_amount is distinct from p.paid_snapshot or new.amount is distinct from p.original_amount then st:='review_required';reason:='Novo pagamento ou alteração do principal: revisar a base do saldo antes do próximo reajuste.';
 else return new;end if;
 update public.receivable_balance_correction_policies set enabled=false,state=st,last_error=reason,updated_at=now() where id=p.id;
 insert into public.receivable_balance_correction_events(company_id,project_id,policy_id,receivable_id,event_type,reference_month,old_amount,new_amount,details)
 values(p.company_id,p.project_id,p.id,new.id,st,finance_correction_private.current_month(),old.adjusted_amount,new.adjusted_amount,jsonb_build_object('reason',reason));
 return new;
end;$$;
create trigger finance_balance_correction_history after update on public.receivables for each row execute function finance_correction_private.balance_title_after();

create function finance_correction_private.refresh_balance_batch(p_company uuid,p_limit integer) returns jsonb language plpgsql security definer set search_path='' as $$
declare item record;p public.receivable_balance_correction_policies%rowtype;r public.receivables%rowtype;calc jsonb;v numeric;target date:=finance_correction_private.current_month();processed integer:=0;updated_count integer:=0;blocked integer:=0;idx uuid;reason text;
begin
 if p_limit is null or p_limit<1 or p_limit>1000 then raise exception 'Lote inválido.';end if;
 for idx in select distinct correction_index_id from public.receivable_balance_correction_policies where company_id=p_company and enabled order by correction_index_id loop perform finance_correction_private.index_lock(p_company,idx);end loop;
 for item in select f.id,f.receivable_id from public.receivable_balance_correction_policies f join public.receivables t on t.id=f.receivable_id and t.company_id=f.company_id and t.project_id=f.project_id where f.company_id=p_company and f.enabled and (f.last_checked_month<target or f.last_series_hash<>finance_correction_private.series_hash(f.company_id,f.correction_index_id,f.base_month,f.last_checked_month)) order by f.receivable_id limit p_limit for update of t skip locked loop
  select * into p from public.receivable_balance_correction_policies where id=item.id for update;
  select * into r from public.receivables where id=item.receivable_id;processed:=processed+1;
  if not p.enabled then continue;end if;
  begin
   if r.status not in('open','partial') or r.paid_amount is distinct from p.paid_snapshot or r.amount<>p.original_amount then raise exception 'Parcela alterada após a revisão.';end if;
   if p.last_series_hash<>finance_correction_private.series_hash(p.company_id,p.correction_index_id,p.base_month,p.last_checked_month) then raise exception 'Série já aplicada foi revisada; valor preservado para conferência.';end if;
   calc:=finance_correction_private.evaluate(p.company_id,p.correction_index_id,p.base_month,p.base_value,target,p.balance_snapshot,0,0,0,0);
   if calc->'ok' is distinct from 'true'::jsonb then
    reason:=(calc->'errors')::text;
    if p.state is distinct from 'blocked' or p.last_error is distinct from reason then
     insert into public.receivable_balance_correction_events(company_id,project_id,policy_id,receivable_id,event_type,reference_month,old_amount,new_amount,details) values(p.company_id,p.project_id,p.id,r.id,'blocked',target,r.adjusted_amount,r.adjusted_amount,calc);
    end if;
    update public.receivable_balance_correction_policies set state='blocked',last_error=reason,updated_at=now() where id=p.id;blocked:=blocked+1;continue;
   end if;
   v:=p.paid_snapshot+(calc->>'current_amount')::numeric;
   insert into finance_correction_private.balance_intents values(txid_current(),r.id,p.company_id,p.project_id,v-r.amount,v+coalesce(r.installment_interest_amount,0)+coalesce(r.late_fee_amount,0)+coalesce(r.other_accrual_amount,0)-coalesce(r.discount_amount,0),target,(calc->>'effective_reference_value')::numeric);
   update public.receivables set correction_amount=v-amount,adjusted_amount=v+coalesce(installment_interest_amount,0)+coalesce(late_fee_amount,0)+coalesce(other_accrual_amount,0)-coalesce(discount_amount,0),correction_reference_month=target,correction_reference_value=(calc->>'effective_reference_value')::numeric,correction_locked=true,updated_at=now() where id=r.id and company_id=p.company_id and project_id=p.project_id;
   delete from finance_correction_private.balance_intents where transaction_id=txid_current() and receivable_id=r.id;
   update public.receivable_balance_correction_policies set last_checked_month=target,last_series_hash=calc->>'series_hash',state='active',last_error=null,updated_at=now() where id=p.id;
   insert into public.receivable_balance_correction_events(company_id,project_id,policy_id,receivable_id,event_type,reference_month,old_amount,new_amount,details)
   values(p.company_id,p.project_id,p.id,r.id,'updated',target,r.adjusted_amount,v+coalesce(r.installment_interest_amount,0)+coalesce(r.late_fee_amount,0)+coalesce(r.other_accrual_amount,0)-coalesce(r.discount_amount,0),calc||jsonb_build_object('paid_preserved',p.paid_snapshot,'balance_snapshot',p.balance_snapshot,'method','maximum_of_period_original_balance_half_up'));
   updated_count:=updated_count+1;
  exception when others then
   update public.receivable_balance_correction_policies set enabled=false,state='review_required',last_error=sqlerrm,updated_at=now() where id=p.id;
   insert into public.receivable_balance_correction_events(company_id,project_id,policy_id,receivable_id,event_type,reference_month,old_amount,new_amount,details) values(p.company_id,p.project_id,p.id,r.id,'review_required',target,r.adjusted_amount,r.adjusted_amount,jsonb_build_object('reason',sqlerrm));blocked:=blocked+1;
  end;
 end loop;
 return jsonb_build_object('processed',processed,'updated',updated_count,'blocked',blocked,'reference_month',target);
end;$$;
revoke all on function finance_correction_private.balance_policy_guard(),finance_correction_private.balance_title_guard(),finance_correction_private.balance_title_after(),finance_correction_private.refresh_balance_batch(uuid,integer) from public,anon,authenticated,service_role;
create function public.receivable_balance_correction_overview(p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare scheduled boolean:=false; target date:=finance_correction_private.current_month(); result jsonb;
begin
 perform finance_correction_private.assert_permission(p_company_id,false);
 if not(coalesce(public.has_company_permission(p_company_id,'receivables.view'),false) or coalesce(public.has_company_permission(p_company_id,'receivables.manage'),false)) then raise exception 'Sem permissão para consultar recebíveis.';end if;
 if to_regclass('cron.job') is not null then
  execute 'select exists(select 1 from cron.job where jobname=$1 and command=$2 and active and database=current_database() and username=current_user)'
  into scheduled using 'balance-receivable-correction-'||p_company_id::text,format('select finance_correction_private.refresh_balance_batch(%L::uuid, 250);',p_company_id::text);
 end if;
 select jsonb_build_object('reference_month',target,'scheduler_configured',scheduled,'total',count(*),'active',count(*) filter(where enabled and state='active'),'pending',count(*) filter(where enabled and last_checked_month<target),'blocked',count(*) filter(where state in('blocked','review_required')),'history_preserved',count(*) filter(where state='suspended')) into result from public.receivable_balance_correction_policies where company_id=p_company_id;
 return result;
end;$$;
revoke all on function public.receivable_balance_correction_overview(uuid) from public,anon,service_role;
grant execute on function public.receivable_balance_correction_overview(uuid) to authenticated;
