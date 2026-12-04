-- Estudo de viabilidade por etapas (modelo v2): tipologias, permutas, preço por fase,
-- custo de obra por área (área × fator × CUB + acabamentos), despesas e fluxo.
-- Aditivo: estudos antigos continuam com as tabelas de tipologias/áreas/velocidades.
begin;

alter table public.commercial_feasibility_studies
  add column if not exists model jsonb;
alter table public.commercial_feasibility_studies
  drop constraint if exists commercial_feasibility_model_check,
  add constraint commercial_feasibility_model_check check (
    model is null or (jsonb_typeof(model) = 'object' and (model->>'version') = '2' and octet_length(model::text) <= 400000)
  );

create or replace function public.commercial_save_feasibility_model(
  p_company uuid, p_study uuid, p_columns jsonb, p_model jsonb, p_expected timestamptz, p_entity uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.commercial_feasibility_studies;
  v_id uuid; k text; cols text; vals text; assignments text;
  allowed text[] := array['name','code','city','state','project_type','construction_start_date','preconstruction_months',
    'construction_duration_months','discount_rate_annual_pct','commission_pct','tax_rate_pct','notes',
    'cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value','vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value'];
begin
  if auth.uid() is null or not public.has_company_permission(p_company, 'commercial.incorporation.manage') then
    raise exception 'Sem permissão para salvar estudo.';
  end if;
  if p_entity is not null and not exists(select 1 from public.legal_entities where id = p_entity and company_id = p_company) then
    raise exception 'Incorporadora/SPE inválida.';
  end if;
  if p_model is null or jsonb_typeof(p_model) <> 'object' or (p_model->>'version') is distinct from '2' or octet_length(p_model::text) > 400000 then
    raise exception 'Estudo inválido.';
  end if;
  if p_columns is null or jsonb_typeof(p_columns) <> 'object' or nullif(trim(p_columns->>'name'), '') is null then
    raise exception 'Informe o nome do estudo.';
  end if;
  for k in select jsonb_object_keys(p_columns) loop
    if not k = any(allowed) then raise exception 'Campo não permitido: %', k; end if;
  end loop;

  if p_study is null then
    select string_agg(format('%I', key), ',' order by key), string_agg(format('v.%I', key), ',' order by key)
      into cols, vals from jsonb_each(p_columns);
    execute format('insert into public.commercial_feasibility_studies(company_id, created_by, legal_entity_id, model, %s)
      select $1, $2, $3, $4, %s from jsonb_populate_record(null::public.commercial_feasibility_studies, $5) v returning id', cols, vals)
      into v_id using p_company, auth.uid(), p_entity, p_model, p_columns;
  else
    select * into s from public.commercial_feasibility_studies
      where id = p_study and company_id = p_company and deleted_at is null for update;
    if s.id is null or s.status <> 'draft' or s.approved_at is not null or s.converted_project_id is not null then
      raise exception 'Estudo indisponível para edição.';
    end if;
    if p_expected is null or s.updated_at is distinct from p_expected then
      raise exception 'O estudo foi alterado por outra pessoa. Reabra antes de salvar.';
    end if;
    if exists(select 1 from public.commercial_feasibility_imports where study_id = s.id) then
      raise exception 'Este estudo veio de um documento e é revisado pelo formulário do documento.';
    end if;
    select string_agg(format('%I = v.%I', key, key), ',') into assignments from jsonb_each(p_columns);
    execute format('update public.commercial_feasibility_studies t set %s, model = $3, legal_entity_id = $4, updated_at = now()
      from jsonb_populate_record(null::public.commercial_feasibility_studies, $5) v where t.id = $1 and t.company_id = $2', assignments)
      using s.id, p_company, p_model, p_entity, p_columns;
    v_id := s.id;
  end if;
  return jsonb_build_object('study_id', v_id);
end $$;

revoke all on function public.commercial_save_feasibility_model(uuid, uuid, jsonb, jsonb, timestamptz, uuid) from public, anon, service_role;
grant execute on function public.commercial_save_feasibility_model(uuid, uuid, jsonb, jsonb, timestamptz, uuid) to authenticated;

create or replace function public.commercial_convert_feasibility_study(p_study_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_study public.commercial_feasibility_studies;
  v_project_id uuid;
  v_user_id uuid := auth.uid();
  v_total_units integer;
  v_private_area numeric;
  v_built_area numeric;
  v_delivery date;
begin
  if v_user_id is null then raise exception 'Usuário não autenticado.'; end if;

  select * into v_study
  from public.commercial_feasibility_studies
  where id = p_study_id
  for update;

  if v_study.id is null then raise exception 'Estudo de viabilidade não encontrado.'; end if;
  if v_study.status <> 'draft' then raise exception 'Este estudo já foi concluído.'; end if;
  if not public.has_company_permission(v_study.company_id, 'commercial.incorporation.approve') then
    raise exception 'Sem permissão para aprovar estudo de viabilidade.';
  end if;
  if not public.has_company_permission(v_study.company_id, 'projects.manage') then
    raise exception 'Sem permissão para criar o empreendimento aprovado.';
  end if;
  if v_study.approved_metrics is null or v_study.approved_cashflow is null then
    raise exception 'Calcule e grave o snapshot econômico antes da aprovação.';
  end if;
  -- Studies built in the step-by-step editor keep their product inside model (version 2).
  if v_study.model is null and not exists(select 1 from public.commercial_feasibility_unit_types where study_id = v_study.id) then
    raise exception 'Inclua ao menos uma tipologia de apartamento.';
  end if;

  v_total_units := coalesce((v_study.approved_metrics->>'total_units')::integer, 0);
  v_private_area := coalesce((v_study.approved_metrics->>'apartment_area_m2')::numeric, 0);
  v_built_area := coalesce((v_study.approved_metrics->>'built_area_m2')::numeric, 0);
  if v_total_units <= 0 or v_built_area <= 0 then raise exception 'A viabilidade precisa ter unidades e área construída válidas.'; end if;

  if v_study.construction_start_date is not null then
    v_delivery := (v_study.construction_start_date + make_interval(months => v_study.construction_duration_months))::date;
  end if;

  insert into public.projects(
    company_id, name, code, city, state, status, project_type, legal_entity_id,
    built_area_m2, private_area_m2, common_area_m2, total_units,
    construction_start_date, delivery_date, description, notes, created_by
  ) values (
    v_study.company_id, v_study.name, nullif(trim(v_study.code), ''), v_study.city, v_study.state,
    'planning', v_study.project_type, v_study.legal_entity_id,
    v_built_area, v_private_area, greatest(v_built_area - v_private_area, 0), v_total_units,
    v_study.construction_start_date, v_delivery,
    'Empreendimento criado a partir de estudo de viabilidade de permuta aprovado.',
    concat('Baseline econômico: estudo ', v_study.id::text), v_user_id
  ) returning id into v_project_id;

  insert into public.commercial_development_profiles(
    company_id, project_id, baseline_study_id, baseline_metrics, baseline_cashflow,
    approved_at, approved_by
  ) values (
    v_study.company_id, v_project_id, v_study.id, v_study.approved_metrics, v_study.approved_cashflow,
    now(), v_user_id
  );

  update public.commercial_feasibility_studies
  set status = 'converted', approved_at = now(), approved_by = v_user_id,
      converted_project_id = v_project_id, updated_at = now()
  where id = v_study.id;

  return jsonb_build_object('study_id', v_study.id, 'project_id', v_project_id, 'status', 'converted');
end;
$$;

commit;
