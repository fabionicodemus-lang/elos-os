-- Reconcile a later, reviewed source settlement with already imported bank movements.
-- Installing this workflow does not change any financial record or authorize new cash postings.
begin;
create table public.eobra_receivable_reconciliations (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
 project_id uuid not null references public.projects(id), receivable_id uuid not null references public.receivables(id),
 evidence_record_id uuid not null references public.eobra_migration_records(id), evidence_hash text not null,
 preview_hash text not null, before_row jsonb not null, after_financial jsonb not null,
 bank_evidence jsonb not null, transaction_id bigint not null, applied boolean not null default false,
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(company_id,receivable_id,evidence_record_id)
);
alter table public.eobra_receivable_reconciliations enable row level security;
revoke all on public.eobra_receivable_reconciliations from public,anon,authenticated;
grant select on public.eobra_receivable_reconciliations to authenticated;
create policy eobra_reconciliation_read on public.eobra_receivable_reconciliations for select to authenticated
 using(public.has_company_permission(company_id,'receivables.manage') and public.has_company_permission(company_id,'admin.company.manage'));

create function finance_correction_private.historical_settlement_preview(p_company uuid,p_receivable uuid,p_evidence uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.receivables%rowtype; s public.eobra_migration_records%rowtype; ev public.eobra_migration_records%rowtype;
 sr public.eobra_migration_runs%rowtype; er public.eobra_migration_runs%rowtype; d jsonb; k text; v numeric;
 banks jsonb; n integer; actual integer; bank_total numeric; paid_date date; bank_id uuid; account_id uuid;
 after_value jsonb; proof jsonb; existing public.eobra_receivable_reconciliations%rowtype;
begin
 perform finance_correction_private.assert_permission(p_company,true);
 select * into r from public.receivables where id=p_receivable and company_id=p_company;
 if r.id is null then raise exception 'Parcela indisponível nesta empresa.';end if;
 select * into ev from public.eobra_migration_records where id=p_evidence and company_id=p_company and project_id=r.project_id
   and entity='raw_archive' and archive_type='settlement_reconciliation_evidence_v1';
 select * into er from public.eobra_migration_runs where id=ev.run_id and company_id=p_company;
 if ev.id is null or er.status is distinct from 'imported' or not exists(
   select 1 from public.eobra_migration_ledger l where l.company_id=p_company and l.project_id=r.project_id and l.run_id=er.id
   and l.record_id=ev.id and l.record_hash=ev.record_hash and l.entity='raw_archive' and l.disposition='source_archive') then
   raise exception 'Evidência histórica precisa estar promovida e preservada nesta obra.';
 end if;
 d:=ev.normalized_data;
 select m.* into s from public.eobra_migration_records m join public.eobra_migration_ledger l on l.record_id=m.id and l.run_id=m.run_id
   and l.company_id=m.company_id and l.project_id=m.project_id and l.entity='receivable' and l.disposition='canonical' and l.record_hash=m.record_hash
   where m.company_id=p_company and m.project_id=r.project_id and m.entity='receivable' and l.targets->>'receivables'=r.id::text;
 select * into sr from public.eobra_migration_runs where id=s.run_id and company_id=p_company;
 if s.id is null or sr.status is distinct from 'imported' or er.source_host is distinct from sr.source_host
   or d->>'source_record_hash' is distinct from s.record_hash or d->>'receivable_source_id' is distinct from s.source_id
   or r.source_system is distinct from 'eobra_snapshot' or r.source_id is distinct from sr.source_host||'|receivable|'||s.source_id then
   raise exception 'A evidência não corresponde à identidade imutável da parcela.';
 end if;
 select * into existing from public.eobra_receivable_reconciliations where company_id=p_company and receivable_id=r.id and evidence_record_id=ev.id and applied;
 if existing.id is not null then
   if not to_jsonb(r) @> existing.after_financial then raise exception 'Parcela mudou após a reconciliação; nova revisão necessária.';end if;
   return jsonb_build_object('ok',true,'already_applied',true,'preview_hash',existing.preview_hash,'reconciliation_id',existing.id,'description',r.description,'before',existing.before_row,'after',existing.after_financial);
 end if;
 if r.status<>'open' or coalesce(r.paid_amount,0)<>0 or d->>'status' is distinct from 'paid' or d->>'balance_amount' is distinct from '0.00'
   or d->>'due_date' is distinct from r.due_date::text or d->>'original_amount' is distinct from r.amount::text then
   raise exception 'Somente parcela aberta sem baixa, com principal e vencimento preservados e quitação comprovada.';
 end if;
 if exists(select 1 from public.finance_collections where company_id=p_company and receivable_id=r.id)
   or exists(select 1 from public.finance_collection_drafts where company_id=p_company and receivable_id=r.id) then
   raise exception 'Há cobrança bancária vinculada; a reconciliação não pode acionar ou alterar boletos.';
 end if;
 foreach k in array array['original_amount','current_amount','paid_amount','correction_amount','interest_amount','penalty_amount','other_accrual_amount','discount_amount'] loop
   if coalesce(d->>k,'') !~ '^[0-9]{1,14}\.[0-9]{2}$' then raise exception 'Componente histórico ausente ou inválido: %.',k;end if;
 end loop;
 if (d->>'current_amount')::numeric<=0 or (d->>'paid_amount')::numeric<>(d->>'current_amount')::numeric
   or (d->>'current_amount')::numeric<>(d->>'original_amount')::numeric+(d->>'correction_amount')::numeric+(d->>'interest_amount')::numeric+(d->>'penalty_amount')::numeric+(d->>'other_accrual_amount')::numeric-(d->>'discount_amount')::numeric then
   raise exception 'Os componentes, pagamento e saldo histórico não conferem.';
 end if;
 -- Complete source bank identities, never fuzzy matching by amount or party name.
 if jsonb_typeof(d->'bank_source_ids') is distinct from 'array' then raise exception 'Informe movimentos existentes da origem.';end if;
 n:=jsonb_array_length(d->'bank_source_ids');
 if n<1 or n>100 or (select count(distinct value) from jsonb_array_elements_text(d->'bank_source_ids'))<>n then raise exception 'Movimentos ausentes ou repetidos.';end if;
 select count(*)::int,sum(t.amount),max(t.transaction_date),jsonb_agg(to_jsonb(t) order by t.id) into actual,bank_total,paid_date,banks
   from public.finance_bank_transactions t join public.finance_bank_accounts a on a.id=t.bank_account_id and a.company_id=t.company_id
   where t.company_id=p_company and t.project_id=r.project_id and t.receivable_id=r.id and t.payable_id is null
   and t.source_system='eobra_bank_statement' and t.status in ('posted','reconciled') and t.direction='credit'
   and t.source_id in(select sr.source_host||'|'||value from jsonb_array_elements_text(d->'bank_source_ids'));
 if actual<>n or bank_total is distinct from (d->>'paid_amount')::numeric or paid_date::text is distinct from d->>'paid_at'
   or paid_date>er.reference_date or er.reference_date<sr.reference_date
   or exists(select 1 from public.finance_bank_transactions t where t.receivable_id=r.id and t.status<>'cancelled' and
     (t.company_id<>p_company or t.project_id is distinct from r.project_id or t.source_system<>'eobra_bank_statement'
     or t.source_id not in(select sr.source_host||'|'||value from jsonb_array_elements_text(d->'bank_source_ids')))) then
   raise exception 'Movimentos, datas ou total bancário divergem da quitação; não criar uma nova baixa.';
 end if;
 -- A historical allocation preserves the source account, including existing SPE exceptions;
 -- it cannot change the transaction, its legal entity, or authorize a future collection.
 if (select count(distinct x->>'bank_account_id') from jsonb_array_elements(banks) x)<>1 then raise exception 'Quitação em várias contas exige revisão própria.';end if;
 account_id:=(banks->0->>'bank_account_id')::uuid;bank_id:=(banks->0->>'id')::uuid;
 after_value:=jsonb_build_object('status','paid','paid_amount',(d->>'paid_amount')::numeric,'paid_at',paid_date,
  'correction_amount',(d->>'correction_amount')::numeric,'installment_interest_amount',(d->>'interest_amount')::numeric,
  'late_fee_amount',(d->>'penalty_amount')::numeric,'other_accrual_amount',(d->>'other_accrual_amount')::numeric,
  'discount_amount',(d->>'discount_amount')::numeric,'adjusted_amount',(d->>'current_amount')::numeric,
  'bank_account_id',account_id,'bank_transaction_id',bank_id,'correction_locked',true,
  'paid_account_name',(select label from public.finance_bank_accounts where id=account_id and company_id=p_company));
 -- Original correction base/reference metadata remains available; the reconciliation audit
 -- records the actual historical component and the paid state suspends further revaluation.
 proof:=jsonb_build_object('company_id',p_company,'receivable_id',r.id,'project_id',r.project_id,'source_record_id',s.id,
   'source_hash',s.record_hash,'evidence_record_id',ev.id,'evidence_hash',ev.record_hash,'before',to_jsonb(r),'after',after_value,'banks',banks);
 return proof||jsonb_build_object('ok',true,'already_applied',false,'description',r.description,'preview_hash',finance_correction_private.hash(proof));
end;$$;

create function finance_correction_private.apply_historical_settlement(p_company uuid,p_receivable uuid,p_evidence uuid,p_hash text)
returns uuid language plpgsql security definer set search_path='' as $$
declare preview jsonb; v_id uuid; d jsonb;
begin
 perform finance_correction_private.assert_permission(p_company,true);
 perform 1 from public.receivables where id=p_receivable and company_id=p_company for update;
 perform 1 from public.finance_bank_transactions where receivable_id=p_receivable and company_id=p_company order by id for update;
 perform 1 from public.receivable_correction_policies where receivable_id=p_receivable and company_id=p_company for update;
 preview:=finance_correction_private.historical_settlement_preview(p_company,p_receivable,p_evidence);
 if p_hash is null or preview->>'preview_hash' is distinct from p_hash then raise exception 'A prévia mudou; confira novamente a reconciliação.';end if;
 if preview->'already_applied'='true'::jsonb then return (preview->>'reconciliation_id')::uuid;end if;
 d:=preview->'after';
 insert into public.eobra_receivable_reconciliations(company_id,project_id,receivable_id,evidence_record_id,evidence_hash,preview_hash,before_row,after_financial,bank_evidence,transaction_id,created_by)
 values(p_company,(preview->>'project_id')::uuid,p_receivable,p_evidence,preview->>'evidence_hash',p_hash,preview->'before',d,preview->'banks',txid_current(),auth.uid()) returning id into v_id;
 update public.receivables set status='paid',paid_amount=(d->>'paid_amount')::numeric,paid_at=(d->>'paid_at')::date,
  correction_amount=(d->>'correction_amount')::numeric,installment_interest_amount=(d->>'installment_interest_amount')::numeric,
  late_fee_amount=(d->>'late_fee_amount')::numeric,other_accrual_amount=(d->>'other_accrual_amount')::numeric,
  discount_amount=(d->>'discount_amount')::numeric,adjusted_amount=(d->>'adjusted_amount')::numeric,
  bank_account_id=(d->>'bank_account_id')::uuid,bank_transaction_id=(d->>'bank_transaction_id')::uuid,
  paid_account_name=d->>'paid_account_name',correction_locked=true,updated_at=now()
 where id=p_receivable and company_id=p_company;
 if not exists(select 1 from public.receivables r where r.id=p_receivable and r.company_id=p_company and to_jsonb(r) @> d) then raise exception 'A verificação da reconciliação falhou.';end if;
 update public.eobra_receivable_reconciliations set applied=true,updated_at=now() where id=v_id;
 return v_id;
end;$$;
create or replace function finance_correction_private.title_before() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.receivable_correction_policies%rowtype;
begin
  select * into p from public.receivable_correction_policies where receivable_id=new.id;
  if found then
    new.correction_locked:=true;
    if new.company_id<>p.company_id or new.project_id<>p.project_id or new.correction_index_id is distinct from p.correction_index_id or new.correction_base_month is distinct from p.base_month or new.correction_base_value is distinct from p.base_value then
      raise exception 'Obra, índice e base pertencem à política explicitamente revisada; não podem ser substituídos por formulário legado.';
    end if;
    if new.adjusted_amount is distinct from (new.amount+new.correction_amount+new.installment_interest_amount+new.late_fee_amount+new.other_accrual_amount-new.discount_amount) then
      raise exception 'O valor atualizado deve conferir com principal, correção e componentes explícitos.';
    end if;
    if (new.correction_amount is distinct from old.correction_amount or new.correction_reference_month is distinct from old.correction_reference_month or new.correction_reference_value is distinct from old.correction_reference_value
      or (new.adjusted_amount is distinct from old.adjusted_amount and new.amount is not distinct from old.amount and new.installment_interest_amount is not distinct from old.installment_interest_amount and new.late_fee_amount is not distinct from old.late_fee_amount and new.other_accrual_amount is not distinct from old.other_accrual_amount and new.discount_amount is not distinct from old.discount_amount))
      and not exists(select 1 from finance_correction_private.revaluation_intents i where i.transaction_id=txid_current() and i.receivable_id=new.id and i.company_id=new.company_id and i.project_id=new.project_id
        and i.correction_amount=new.correction_amount and i.adjusted_amount=new.adjusted_amount and i.reference_month=new.correction_reference_month and i.reference_value=new.correction_reference_value)
      and not exists(select 1 from public.eobra_receivable_reconciliations h where h.transaction_id=txid_current() and not h.applied
        and h.company_id=new.company_id and h.project_id=new.project_id and h.receivable_id=new.id
        and h.before_row=to_jsonb(old) and to_jsonb(new) @> h.after_financial
        and new.correction_reference_month is not distinct from old.correction_reference_month
        and new.correction_reference_value is not distinct from old.correction_reference_value) then
      raise exception 'Correção e referência de uma política ativa só podem ser alteradas pelo cálculo validado.';
    end if;
  end if;
  return new;
end;$$;

create function public.preview_eobra_historical_settlement(p_company_id uuid,p_receivable_id uuid,p_evidence_record_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$select finance_correction_private.historical_settlement_preview(p_company_id,p_receivable_id,p_evidence_record_id)$$;
create function public.reconcile_eobra_historical_settlement(p_company_id uuid,p_receivable_id uuid,p_evidence_record_id uuid,p_preview_hash text)
returns uuid language sql security invoker set search_path='' as $$select finance_correction_private.apply_historical_settlement(p_company_id,p_receivable_id,p_evidence_record_id,p_preview_hash)$$;
revoke all on function finance_correction_private.historical_settlement_preview(uuid,uuid,uuid),finance_correction_private.apply_historical_settlement(uuid,uuid,uuid,text),public.preview_eobra_historical_settlement(uuid,uuid,uuid),public.reconcile_eobra_historical_settlement(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function finance_correction_private.historical_settlement_preview(uuid,uuid,uuid),finance_correction_private.apply_historical_settlement(uuid,uuid,uuid,text),public.preview_eobra_historical_settlement(uuid,uuid,uuid),public.reconcile_eobra_historical_settlement(uuid,uuid,uuid,text) to authenticated;
commit;
