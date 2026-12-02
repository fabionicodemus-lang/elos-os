begin;
-- No balances, snapshots or policies are changed by this migration.
-- Only a promoted, immutable source archive from the same company, host and
-- project can supply missing metadata, bound to the original record hash.
create index if not exists eobra_correction_evidence_lookup_idx
  on public.eobra_migration_records(company_id,project_id,(normalized_data->>'title_number'))
  where entity='raw_archive' and archive_type='correction_policy_evidence_v1';

create or replace function finance_correction_private.policy_preview(p_company uuid,p_receivable uuid,p_record uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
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

commit;
