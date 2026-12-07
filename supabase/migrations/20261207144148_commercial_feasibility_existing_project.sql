begin;

-- Approve and persist the snapshot in one transaction. Existing projects keep
-- their registry and all operational data; only their economic base is added.
create or replace function public.commercial_approve_feasibility_study(
  p_study_id uuid, p_existing_project_id uuid, p_expected_updated_at timestamptz,
  p_metrics jsonb, p_cashflow jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  s public.commercial_feasibility_studies;
  target public.projects;
  project_id uuid;
  actor uuid := auth.uid();
  total_units integer;
  private_area numeric;
  built_area numeric;
  delivery date;
begin
  if actor is null then raise exception 'Usuário não autenticado.'; end if;
  select * into s from public.commercial_feasibility_studies
    where id=p_study_id and deleted_at is null for update;
  if s.id is null then raise exception 'Estudo de viabilidade não encontrado.'; end if;
  if not public.has_company_permission(s.company_id,'commercial.incorporation.approve')
    or not public.has_company_permission(s.company_id,'projects.manage') then
    raise exception 'Sem permissão para aprovar estudo e atribuir a obra.';
  end if;
  if s.status<>'draft' or s.approved_at is not null or s.converted_project_id is not null then
    raise exception 'Este estudo já foi concluído.';
  end if;
  if p_expected_updated_at is null or s.updated_at is distinct from p_expected_updated_at then
    raise exception 'O estudo foi alterado. Confira a versão atual antes de aprovar.';
  end if;
  if jsonb_typeof(p_metrics) is distinct from 'object' or jsonb_typeof(p_cashflow) is distinct from 'array' then
    raise exception 'Calcule o snapshot econômico antes da aprovação.';
  end if;
  if jsonb_array_length(p_cashflow)=0 then raise exception 'O fluxo de caixa está vazio.'; end if;
  if s.model is null and not exists(select 1 from public.commercial_feasibility_unit_types where study_id=s.id and company_id=s.company_id) then
    raise exception 'Inclua ao menos uma tipologia de apartamento.';
  end if;
  total_units := coalesce((p_metrics->>'total_units')::integer,0);
  private_area := coalesce((p_metrics->>'apartment_area_m2')::numeric,0);
  built_area := coalesce((p_metrics->>'built_area_m2')::numeric,0);
  if total_units<=0 or built_area<=0 or coalesce((p_metrics->>'available_units')::numeric,0)<=0
    or coalesce((p_metrics->>'available_vgv')::numeric,0)<=0 or coalesce((p_metrics->>'construction_cost')::numeric,0)<=0 then
    raise exception 'A viabilidade precisa ter unidades, VGV, área e custo de obra válidos.';
  end if;

  if p_existing_project_id is not null then
    select * into target from public.projects
      where id=p_existing_project_id and company_id=s.company_id for update;
    if target.id is null then raise exception 'Obra não encontrada nesta construtora.'; end if;
    if target.status='archived' then raise exception 'Escolha uma obra que não esteja arquivada.'; end if;
    if s.legal_entity_id is not null and target.legal_entity_id is distinct from s.legal_entity_id then
      raise exception 'A obra e o estudo precisam pertencer à mesma incorporadora/SPE.';
    end if;
    if exists(select 1 from public.commercial_development_profiles d where d.project_id=target.id) then
      raise exception 'Esta obra já possui uma base aprovada. O estudo existente foi preservado.';
    end if;
    project_id := target.id;
  else
    if s.construction_start_date is not null then
      delivery := (s.construction_start_date+make_interval(months=>s.construction_duration_months))::date;
    end if;
    insert into public.projects(
      company_id,name,code,city,state,status,project_type,legal_entity_id,
      built_area_m2,private_area_m2,common_area_m2,total_units,construction_start_date,delivery_date,description,notes,created_by
    ) values (
      s.company_id,s.name,nullif(trim(s.code),''),s.city,s.state,'planning',s.project_type,s.legal_entity_id,
      built_area,private_area,greatest(built_area-private_area,0),total_units,s.construction_start_date,delivery,
      'Empreendimento criado a partir de estudo de viabilidade de permuta aprovado.',
      concat('Baseline econômico: estudo ',s.id::text),actor
    ) returning id into project_id;
  end if;

  insert into public.commercial_development_profiles(
    company_id,project_id,baseline_study_id,baseline_metrics,baseline_cashflow,approved_at,approved_by
  ) values (s.company_id,project_id,s.id,p_metrics,p_cashflow,now(),actor);
  update public.commercial_feasibility_studies
    set status='converted',approved_at=now(),approved_by=actor,converted_project_id=project_id,
      approved_metrics=p_metrics,approved_cashflow=p_cashflow,updated_at=now()
    where id=s.id and company_id=s.company_id;
  return jsonb_build_object('study_id',s.id,'project_id',project_id,'status','converted','created_project',p_existing_project_id is null);
end $$;

-- Keep the old endpoint for already-open clients. New forms explicitly choose a
-- destination and submit the expected revision and snapshot to the atomic RPC.
create or replace function public.commercial_convert_feasibility_study(p_study_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.commercial_feasibility_studies;
begin
  select * into s from public.commercial_feasibility_studies where id=p_study_id and deleted_at is null;
  if s.id is null then raise exception 'Estudo de viabilidade não encontrado.'; end if;
  return public.commercial_approve_feasibility_study(s.id,null,s.updated_at,s.approved_metrics,s.approved_cashflow);
end $$;

revoke all on function public.commercial_approve_feasibility_study(uuid,uuid,timestamptz,jsonb,jsonb) from public,anon,service_role;
revoke all on function public.commercial_convert_feasibility_study(uuid) from public,anon,service_role;
grant execute on function public.commercial_approve_feasibility_study(uuid,uuid,timestamptz,jsonb,jsonb) to authenticated;
grant execute on function public.commercial_convert_feasibility_study(uuid) to authenticated;
commit;
