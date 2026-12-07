begin;
-- Keep the exact source-parity validation; adoption is a separate audited decision.
create or replace function finance_correction_private.policy_preview_strict(p_company uuid,p_receivable uuid,p_record uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.receivables%rowtype;s public.eobra_migration_records%rowtype;run public.eobra_migration_runs%rowtype;binding public.correction_index_source_links%rowtype;
  d jsonb;c jsonb;supp public.eobra_migration_records%rowtype;supp_count integer:=0;entry jsonb;observed jsonb;observed_calc jsonb;observed_month date;e jsonb:='[]';calc jsonb;ref date;base date;proof jsonb;v_hash text;source_index text;link_count integer;
begin
  perform finance_correction_private.assert_permission(p_company,true);
  select * into r from public.receivables where id=p_receivable and company_id=p_company;
  select * into s from public.eobra_migration_records where id=p_record and company_id=p_company and entity='receivable';
  if r.id is null or s.id is null then raise exception 'Parcela ou registro de origem indisponível nesta empresa.';end if;
  select * into run from public.eobra_migration_runs where id=s.run_id and company_id=p_company;
  if run.status<>'imported' or not exists(select 1 from public.eobra_migration_ledger l where l.company_id=p_company and l.entity='receivable' and l.record_id=s.id and l.run_id=run.id and l.record_hash=s.record_hash and l.targets->>'receivables'=r.id::text and l.disposition='canonical') then e:=e||jsonb_build_array('Parcela não está vinculada a uma promoção concluída e auditada.');end if;
  if r.project_id is distinct from s.project_id or r.source_system is distinct from 'eobra_snapshot' or r.source_id is distinct from run.source_host||'|receivable|'||s.source_id then e:=e||jsonb_build_array('A identidade da parcela não corresponde à origem promovida.');end if;
  d:=s.normalized_data;c:=d->'correction';
  -- Later source evidence may fill a missing policy, never replace an existing one
  -- or alter the immutable financial snapshot / its canonical ledger identity.
  if c is null or c='null'::jsonb then
    select count(*)::int into supp_count from (
      select x.id from public.eobra_migration_records x
      join public.eobra_migration_runs xr on xr.id=x.run_id and xr.company_id=x.company_id
      join public.eobra_migration_ledger xl on xl.record_id=x.id and xl.run_id=x.run_id and xl.company_id=x.company_id
        and xl.entity='raw_archive' and xl.disposition='source_archive' and xl.record_hash=x.record_hash
      where x.company_id=p_company and x.project_id=s.project_id and x.entity='raw_archive' and x.archive_type='correction_policy_evidence_v1'
        and x.normalized_data->>'title_number'=d->>'title_number' and x.normalized_data->'receivables'->s.source_id->>'source_record_hash'=s.record_hash
        and xr.source_host=run.source_host and xr.status='imported'
      limit 2
    ) q;
    if supp_count=1 then
      select x.* into supp from public.eobra_migration_records x
      join public.eobra_migration_runs xr on xr.id=x.run_id and xr.company_id=x.company_id
      join public.eobra_migration_ledger xl on xl.record_id=x.id and xl.run_id=x.run_id and xl.company_id=x.company_id
        and xl.entity='raw_archive' and xl.disposition='source_archive' and xl.record_hash=x.record_hash
      where x.company_id=p_company and x.project_id=s.project_id and x.entity='raw_archive' and x.archive_type='correction_policy_evidence_v1'
        and x.normalized_data->>'title_number'=d->>'title_number' and x.normalized_data->'receivables'->s.source_id->>'source_record_hash'=s.record_hash
        and xr.source_host=run.source_host and xr.status='imported';
      entry:=supp.normalized_data->'receivables'->s.source_id;
      c:=(supp.normalized_data->'correction_rule')||(entry->'correction');observed:=entry->'observed';
      if nullif(d->>'source_correction_rule_id','') is null or c->>'source_rule_id' is distinct from d->>'source_correction_rule_id' then
        e:=e||jsonb_build_array('A regra complementar não corresponde à regra registrada na parcela original.');
      end if;
      if coalesce(observed->>'reference_month','') !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'
        or coalesce(observed->>'current_amount','') !~ '^[0-9]+\.[0-9]{2}$'
        or observed->>'balance_amount' is distinct from observed->>'current_amount'
        or observed->>'due_date' is distinct from d->>'due_date'
        or observed->>'base_month' is distinct from c->>'base_month'
        or coalesce(supp.normalized_data->>'source_index_id','')='' then
        e:=e||jsonb_build_array('Evidência complementar incompleta: confira competência-base, vencimento, saldo e índice da origem.');
      else
        observed_month:=(observed->>'reference_month'||'-01')::date;
        if observed_month<date_trunc('month',run.reference_date)::date or observed_month>finance_correction_private.current_month() then
          e:=e||jsonb_build_array('A competência da evidência complementar não pode anteceder o corte nem estar no futuro.');
        end if;
        if not exists(select 1 from public.eobra_migration_runs xr where xr.id=supp.run_id and xr.company_id=p_company and date_trunc('month',xr.reference_date)::date=observed_month) then
          e:=e||jsonb_build_array('A observação complementar não coincide com a referência da coleta.');
        end if;
      end if;
    elsif supp_count>1 then e:=e||jsonb_build_array('Há mais de uma evidência complementar para esta parcela; resolva a ambiguidade antes de ativar.');end if;
  end if;
  if r.status<>'open' or coalesce(r.paid_amount,0)<>0 or d->>'status' is distinct from 'open' or d->>'paid_amount' is distinct from '0.00' then e:=e||jsonb_build_array('Quitadas, canceladas e parciais permanecem históricas e não habilitam recálculo.');end if;
  if c->>'mode' is distinct from 'index_number' or c->>'negative_variation_policy' is distinct from 'maximum_of_period' or c->'correct_until_settled' is distinct from 'true'::jsonb
    or c->'compound_interest' is distinct from 'false'::jsonb or nullif(btrim(c->>'source_rule_id'),'') is null
    or not coalesce(finance_correction_private.zero_rate(c->'additional_rate'),false) or not coalesce(finance_correction_private.zero_rate(c->'penalty_rate'),false) or not coalesce(finance_correction_private.zero_rate(c->'interest_rate'),false) then
    e:=e||jsonb_build_array('Regra incompleta ou não suportada: confirme índice, máxima do período, até quitar, taxas adicionais zero e ausência de juros compostos.');
  end if;
  if c ? 'lag_months' and c->>'lag_months' is distinct from '0' then e:=e||jsonb_build_array('Defasagem contratual informada ainda não possui motor nesta continuidade.');end if;
  if coalesce(c->>'base_month','') !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' or coalesce(c->>'reference_month','') !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then e:=e||jsonb_build_array('Base e referência explícitas ausentes ou inválidas.');
  else base:=(c->>'base_month'||'-01')::date;ref:=(c->>'reference_month'||'-01')::date;end if;
  if ref is distinct from date_trunc('month',run.reference_date)::date then e:=e||jsonb_build_array('Referência da parcela não coincide com o mês do corte; a continuidade mensal precisa ser comprovada.');end if;
  if coalesce(c->>'base_value','') !~ '^[0-9]+(\.[0-9]{1,6})?$' or coalesce(c->>'reference_value','') !~ '^[0-9]+(\.[0-9]{1,6})?$' then e:=e||jsonb_build_array('Valores-base e referência explícitos inválidos.');end if;
  select count(*)::int,min(l.target_source_id) into link_count,source_index from public.eobra_migration_relations l where l.record_id=s.id and l.company_id=p_company and l.run_id=s.run_id and l.role='correction_index' and l.target_entity='correction_index';
  if supp.id is not null then
    if link_count>1 or (link_count=1 and source_index is distinct from supp.normalized_data->>'source_index_id') then
      e:=e||jsonb_build_array('O índice da evidência complementar diverge dos vínculos originais da parcela.');
    end if;
    source_index:=supp.normalized_data->>'source_index_id';
  elsif link_count<>1 then e:=e||jsonb_build_array('A parcela precisa de exatamente um vínculo de índice da origem.');end if;
  select b.* into binding from public.correction_index_source_links b join public.eobra_source_indices i on i.id=b.source_index_id and i.company_id=b.company_id
    where b.company_id=p_company and b.source_host=run.source_host and i.source_id=source_index and i.entity='correction_index';
  if binding.id is null then e:=e||jsonb_build_array('Vincule o índice da origem ao cadastro canônico e confira a série antes de ativar.');end if;
  if r.amount::text is distinct from d->>'original_amount' or r.adjusted_amount::text is distinct from d->>'current_amount'
    or r.correction_amount::text is distinct from d->>'correction_amount' or r.installment_interest_amount::text is distinct from d->>'interest_amount'
    or r.late_fee_amount::text is distinct from d->>'penalty_amount' or r.other_accrual_amount::text is distinct from d->>'other_accrual_amount' or r.discount_amount::text is distinct from d->>'discount_amount' then
    e:=e||jsonb_build_array('Os valores atuais da parcela divergem do snapshot; revise a origem e alterações posteriores.');
  end if;
  if jsonb_array_length(e)=0 then
    calc:=finance_correction_private.evaluate(p_company,binding.correction_index_id,base,(c->>'base_value')::numeric,ref,r.amount,r.installment_interest_amount,r.late_fee_amount,r.other_accrual_amount,r.discount_amount);
    if calc->'ok' is distinct from 'true'::jsonb then e:=e||coalesce(calc->'errors','[]');
    elsif (calc->>'reference_value')::numeric<>(c->>'reference_value')::numeric or (calc->>'correction_amount')::numeric<>r.correction_amount or (calc->>'current_amount')::numeric<>r.adjusted_amount then e:=e||jsonb_build_array('A paridade financeira no corte não confere com a regra e a série capturadas.');end if;
    if supp.id is not null then
      observed_calc:=finance_correction_private.evaluate(p_company,binding.correction_index_id,base,(c->>'base_value')::numeric,observed_month,r.amount,r.installment_interest_amount,r.late_fee_amount,r.other_accrual_amount,r.discount_amount);
      if observed_calc->'ok' is distinct from 'true'::jsonb then e:=e||coalesce(observed_calc->'errors','[]');
      elsif (observed_calc->>'current_amount')::numeric<>(observed->>'current_amount')::numeric then
        e:=e||jsonb_build_array('O cálculo não coincide com a observação posterior da origem; os valores importados permanecem preservados.');
      end if;
    end if;
    if exists(select 1 from public.correction_index_values v left join public.eobra_source_indices i on i.company_id=p_company and i.parent_index_id=binding.source_index_id and i.entity='index_value' and i.reference_month=v.reference_month and i.index_value=v.value
      where v.company_id=p_company and v.correction_index_id=binding.correction_index_id and v.reference_month between base and coalesce(observed_month,ref) and i.id is null) then e:=e||jsonb_build_array('A série canônica do período diverge da evidência mensal da origem.');end if;
  end if;
  proof:=jsonb_build_object('company_id',p_company,'receivable_id',r.id,'project_id',r.project_id,'source_record_id',s.id,'source_hash',s.record_hash,'source_run_id',run.id,
    'supplement_record_id',supp.id,'supplement_hash',supp.record_hash,'supplement_run_id',supp.run_id,'observed',observed,'observed_calculation',observed_calc,
    'source_link_id',binding.id,'correction_index_id',binding.correction_index_id,'source_rule',c,'reference_method','current_month_sao_paulo',
    'original_amount',r.amount::text,'current_amount',r.adjusted_amount::text,'correction_amount',r.correction_amount::text,'interest_amount',r.installment_interest_amount::text,'penalty_amount',r.late_fee_amount::text,'other_accrual_amount',r.other_accrual_amount::text,'discount_amount',r.discount_amount::text,'paid_amount',r.paid_amount::text,'status',r.status,'calculation',calc);
  v_hash:=finance_correction_private.hash(proof);
  return proof||jsonb_build_object('ok',jsonb_array_length(e)=0,'errors',e,'preview_hash',v_hash,'description',r.description,'due_date',r.due_date,'source_id',s.source_id,
    'reference_date',run.reference_date,'current_month',finance_correction_private.current_month(),
    'continuity_note','Após aprovação: atualização pelo máximo entre base e mês corrente de São Paulo; mês ausente gera pendência e preserva o último valor.');
end;$$;

create table public.eobra_correction_rounding_decisions (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
 project_id uuid not null references public.projects(id),receivable_id uuid not null references public.receivables(id),
 source_record_id uuid not null references public.eobra_migration_records(id),strict_preview_hash text not null,
 strict_preview jsonb not null,reason text not null check(length(reason) between 20 and 1000),
 created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(company_id,receivable_id)
);
alter table public.eobra_correction_rounding_decisions enable row level security;
revoke all on public.eobra_correction_rounding_decisions from public,anon,authenticated;
grant select on public.eobra_correction_rounding_decisions to authenticated;
create policy eobra_rounding_read on public.eobra_correction_rounding_decisions for select to authenticated
 using(public.has_company_permission(company_id,'admin.company.manage') and public.has_company_permission(company_id,'receivables.manage'));

create function finance_correction_private.rounding_adoption_eligible(p jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare delta numeric;later numeric;
begin
 if p->'ok' is distinct from 'false'::jsonb or jsonb_typeof(p->'errors') is distinct from 'array'
   or jsonb_array_length(p->'errors') not between 1 and 2 or p->'calculation'->'ok' is distinct from 'true'::jsonb
   or p->'observed_calculation'->'ok' is distinct from 'true'::jsonb then return false;end if;
 if exists(select 1 from jsonb_array_elements_text(p->'errors') e where e not in(
  'A paridade financeira no corte não confere com a regra e a série capturadas.',
  'O cálculo não coincide com a observação posterior da origem; os valores importados permanecem preservados.')) then return false;end if;
 if (p->'calculation'->>'reference_value')::numeric is distinct from (p->'source_rule'->>'reference_value')::numeric then return false;end if;
 delta:=(p->'calculation'->>'current_amount')::numeric-(p->>'current_amount')::numeric;
 later:=(p->'observed_calculation'->>'current_amount')::numeric-(p->'observed'->>'current_amount')::numeric;
 return coalesce(abs(delta)<=0.01 and abs(later)<=0.01 and (delta<>0 or later<>0)
  and delta=(p->'calculation'->>'correction_amount')::numeric-(p->>'correction_amount')::numeric,false);
end;$$;

create or replace function finance_correction_private.policy_preview(p_company uuid,p_receivable uuid,p_record uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p jsonb;d public.eobra_correction_rounding_decisions%rowtype;proof jsonb;
begin
 p:=finance_correction_private.policy_preview_strict(p_company,p_receivable,p_record);
 if not finance_correction_private.rounding_adoption_eligible(p) then return p;end if;
 select * into d from public.eobra_correction_rounding_decisions where company_id=p_company and receivable_id=p_receivable
   and source_record_id=p_record and strict_preview_hash=p->>'preview_hash' and strict_preview=p;
 if d.id is null then return p;end if;
 proof:=p||jsonb_build_object('rounding_adoption',jsonb_build_object('decision_id',d.id,'reason',d.reason,'created_by',d.created_by,
   'created_at',d.created_at,'source_errors',p->'errors','snapshot_difference',(p->'calculation'->>'current_amount')::numeric-(p->>'current_amount')::numeric,
   'observed_difference',(p->'observed_calculation'->>'current_amount')::numeric-(p->'observed'->>'current_amount')::numeric));
 return proof||jsonb_build_object('ok',true,'errors','[]'::jsonb,'preview_hash',finance_correction_private.hash(proof));
end;$$;

create function public.preview_eobra_rounding_adoptions(p_company_id uuid,p_after uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare row record;p jsonb;items jsonb:='[]';scanned integer:=0;last_id uuid;
begin
 perform finance_correction_private.assert_permission(p_company_id,true);
 for row in select r.id,s.id source_record_id from public.receivables r join public.eobra_migration_ledger l
   on l.company_id=r.company_id and l.entity='receivable' and l.disposition='canonical' and l.targets->>'receivables'=r.id::text
   join public.eobra_migration_records s on s.id=l.record_id and s.company_id=r.company_id
   where r.company_id=p_company_id and r.status='open' and coalesce(r.paid_amount,0)=0 and r.source_system='eobra_snapshot'
   and (p_after is null or r.id>p_after) and not exists(select 1 from public.receivable_correction_policies cp where cp.company_id=r.company_id and cp.receivable_id=r.id)
   order by r.id limit 250 loop
   scanned:=scanned+1;last_id:=row.id;
   p:=finance_correction_private.policy_preview_strict(p_company_id,row.id,row.source_record_id);
   if finance_correction_private.rounding_adoption_eligible(p) then items:=items||jsonb_build_array(p);end if;
   exit when jsonb_array_length(items)=25;
 end loop;
 return jsonb_build_object('items',items,'scanned',scanned,'after',last_id);
end;$$;

create function public.adopt_eobra_rounding_review(p_company_id uuid,p_items jsonb,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item jsonb;p jsonb;wrapped jsonb;policy_id uuid;receipt uuid;source_record uuid;ids uuid[]:='{}';d public.eobra_correction_rounding_decisions%rowtype;confirmed integer:=0;
begin
 perform finance_correction_private.assert_permission(p_company_id,true);
 if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Revisão inválida.';end if;
 if jsonb_array_length(p_items) not between 1 and 25 or p_reason is null or length(btrim(p_reason)) not between 20 and 1000 then raise exception 'Confira até 25 parcelas e registre a decisão.';end if;
 for item in select value from jsonb_array_elements(p_items) loop
   if jsonb_typeof(item) is distinct from 'object' then raise exception 'Item inválido.';end if;
   if (select array_agg(key order by key) from jsonb_object_keys(item) key) is distinct from array['preview_hash','receivable_id','source_record_id']
     or coalesce(item->>'preview_hash','') !~ '^[a-f0-9]{64}$' then raise exception 'Prova inválida.';end if;
   receipt:=(item->>'receivable_id')::uuid;source_record:=(item->>'source_record_id')::uuid;
   if receipt is null or source_record is null or receipt=any(ids) then raise exception 'Parcela ausente ou repetida.';end if;
   ids:=array_append(ids,receipt);
   perform 1 from public.receivables where id=receipt and company_id=p_company_id for update;
   select * into d from public.eobra_correction_rounding_decisions where company_id=p_company_id and receivable_id=receipt;
   if d.id is not null then
     if d.source_record_id<>source_record or d.strict_preview_hash<>item->>'preview_hash' or d.reason<>btrim(p_reason)
       or not exists(select 1 from public.receivable_correction_policies cp where cp.company_id=p_company_id and cp.receivable_id=receipt
          and cp.source_evidence->'rounding_adoption'->>'decision_id'=d.id::text) then raise exception 'Parcela já revisada de outra forma; confira o histórico.';end if;
   else
     p:=finance_correction_private.policy_preview_strict(p_company_id,receipt,source_record);
     if p->>'preview_hash' is distinct from item->>'preview_hash' or not finance_correction_private.rounding_adoption_eligible(p) then raise exception 'A diferença ou a prévia mudou; nova conferência necessária.';end if;
     insert into public.eobra_correction_rounding_decisions(company_id,project_id,receivable_id,source_record_id,strict_preview_hash,strict_preview,reason,created_by)
       values(p_company_id,(p->>'project_id')::uuid,receipt,source_record,p->>'preview_hash',p,btrim(p_reason),auth.uid());
     wrapped:=finance_correction_private.policy_preview(p_company_id,receipt,source_record);
     policy_id:=public.activate_eobra_receivable_correction(p_company_id,receipt,source_record,wrapped->>'preview_hash');
     if finance_correction_private.refresh_one(policy_id,finance_correction_private.current_month(),0)<>'updated' then raise exception 'Não foi possível aplicar o cálculo atual; lote preservado.';end if;
   end if;
   confirmed:=confirmed+1;
 end loop;
 return jsonb_build_object('confirmed',confirmed);
end;$$;
revoke all on function finance_correction_private.policy_preview_strict(uuid,uuid,uuid),finance_correction_private.rounding_adoption_eligible(jsonb),public.preview_eobra_rounding_adoptions(uuid,uuid),public.adopt_eobra_rounding_review(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.preview_eobra_rounding_adoptions(uuid,uuid),public.adopt_eobra_rounding_review(uuid,jsonb,text) to authenticated;
commit;

