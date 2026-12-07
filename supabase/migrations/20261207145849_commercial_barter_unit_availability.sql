begin;

alter table public.units drop constraint units_status_check;
alter table public.units add constraint units_status_check check (status in ('available','reserved','sold','inactive','barter'));

create or replace function public.commercial_guard_sale_unit()
returns trigger language plpgsql security invoker set search_path=pg_catalog,public
as $$ declare s public.sales%rowtype;u public.units%rowtype;r public.eobra_migration_records%rowtype;b public.eobra_migration_runs%rowtype;rel public.eobra_migration_relations%rowtype;begin
  if tg_op='DELETE' then raise exception 'Vínculo de unidade deve ser preservado no histórico.';end if;
  select * into s from public.sales where id=new.sale_id and company_id=new.company_id and project_id=new.project_id for update;
  select * into u from public.units where id=new.unit_id and company_id=new.company_id and project_id=new.project_id for update;
  if s.id is null or u.id is null then raise exception 'Venda e unidade devem pertencer à mesma empresa e obra.';end if;
  if new.is_primary is distinct from (new.unit_id=s.unit_id) then raise exception 'Unidade principal deve corresponder à principal da venda.';end if;
  if new.status is distinct from (case when s.status='active' then 'active' else 'inactive' end) then raise exception 'Situação do vínculo deve acompanhar a situação da venda.';end if;
  if new.status='active' and (u.status in ('inactive','barter') or exists(select 1 from public.sales other where other.company_id=new.company_id and other.unit_id=u.id and other.status='active' and other.id<>s.id)
    or exists(select 1 from public.commercial_sale_units other where other.unit_id=u.id and other.status='active' and other.sale_id<>s.id)) then raise exception 'Unidade em permuta, inativa ou já vinculada a outra venda ativa.';end if;
  if tg_op='UPDATE' and old.source_system='eobra_snapshot' and (to_jsonb(new)-array['status','updated_at']) is distinct from (to_jsonb(old)-array['status','updated_at']) then raise exception 'Vínculo importado é evidência imutável; ajuste exige revisão explícita.';end if;
  if tg_op='INSERT' and new.source_system='eobra_snapshot' then
    select * into r from public.eobra_migration_records where id=new.source_record_id and company_id=new.company_id and project_id=new.project_id and entity='sale';
    select * into b from public.eobra_migration_runs where id=r.run_id;
    if r.id is null or b.status<>'promoting' or not public.eobra_snapshot_authorized(b.company_id,b.required_permissions) or s.source_system<>'eobra_snapshot' or s.source_id is distinct from b.source_host||'|sale|'||r.source_id then raise exception 'Venda não corresponde à prévia importada.';end if;
    select link.* into rel from public.eobra_migration_relations link join public.eobra_migration_ledger l on l.company_id=b.company_id and l.source_host=b.source_host and l.entity='unit' and l.source_id=link.target_source_id and l.archive_type=''
      where link.record_id=r.id and link.role='unit' and link.target_entity='unit' and public.eobra_import_uuid(l.targets->>'units')=new.unit_id;
    if rel.id is null or new.allocated_amount is distinct from rel.allocated_amount or new.source_relation_id is distinct from rel.source_relation_id
      or new.source_id is distinct from b.source_host||'|sale|'||r.source_id||'|unit|'||rel.target_source_id then raise exception 'Alocação e identidade da unidade divergem da origem.';end if;
  elsif new.source_system is distinct from 'eobra_snapshot' and (new.source_record_id is not null or new.source_relation_id is not null and new.source_system is null) then raise exception 'Proveniência da relação incompleta.';end if;
  if tg_op='INSERT' then new.created_by:=auth.uid();new.created_at:=now();end if;
  new.updated_at:=now();return new;
end; $$;

create or replace function public.commercial_guard_sale_unit_claims()
returns trigger language plpgsql security invoker set search_path=pg_catalog,public
as $$ declare u public.units%rowtype;extra record;begin
  select * into u from public.units where id=new.unit_id and company_id=new.company_id and project_id=new.project_id for update;
  if u.id is null or not exists(select 1 from public.clients where id=new.client_id and company_id=new.company_id) then raise exception 'Unidade, cliente e venda devem pertencer à empresa e obra.';end if;
  if tg_op='UPDATE' and (new.unit_id,new.company_id,new.project_id) is distinct from (old.unit_id,old.company_id,old.project_id) and exists(select 1 from public.commercial_sale_units where sale_id=old.id) then raise exception 'Venda com unidades vinculadas exige revisão de todos os vínculos antes de alterar a principal.';end if;
  if new.status='active' then
    if u.status in ('inactive','barter') or exists(select 1 from public.commercial_sale_units link where link.unit_id=new.unit_id and link.status='active' and link.sale_id<>new.id) then raise exception 'Unidade principal indisponível ou vinculada a outra venda ativa.';end if;
    for extra in select unit_id from public.commercial_sale_units where sale_id=new.id order by unit_id loop
      select * into u from public.units where id=extra.unit_id and company_id=new.company_id and project_id=new.project_id for update;
      if u.id is null or u.status in ('inactive','barter') or exists(select 1 from public.sales other where other.unit_id=u.id and other.status='active' and other.id<>new.id)
        or exists(select 1 from public.commercial_sale_units other where other.unit_id=u.id and other.status='active' and other.sale_id<>new.id) then raise exception 'Uma das unidades da venda já está indisponível.';end if;
    end loop;
  end if;
  return new;
end; $$;

create or replace function public.import_project_units(
  p_company_id uuid,
  p_project_id uuid,
  p_rows jsonb
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  item jsonb;
  imported_count integer := 0;
  item_code text;
  item_status text;
  item_location_code text;
  resolved_location_id uuid;
begin
  if not public.has_company_permission(p_company_id, 'projects.manage')
     and not public.has_company_permission(p_company_id, 'sales.manage') then
    raise exception 'Sem permissão para importar unidades.';
  end if;

  if not exists (
    select 1
    from public.projects project
    where project.id = p_project_id
      and project.company_id = p_company_id
  ) then
    raise exception 'O empreendimento informado não pertence à empresa.';
  end if;

  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Informe pelo menos uma unidade para importar.';
  end if;

  for item in select value from jsonb_array_elements(p_rows)
  loop
    item_code := upper(trim(coalesce(item->>'code', '')));
    item_status := coalesce(nullif(item->>'status', ''), 'available');
    item_location_code := upper(trim(coalesce(item->>'floor_location_code', '')));
    resolved_location_id := null;

    if item_code = '' then
      raise exception 'Todas as unidades precisam de código.';
    end if;

    if item_status not in ('available', 'reserved', 'sold', 'inactive', 'barter') then
      raise exception 'Status inválido na unidade %.', item_code;
    end if;

    if item_location_code <> '' then
      select location.id into resolved_location_id
      from public.engineering_takeoff_locations location
      where location.company_id = p_company_id
        and location.project_id = p_project_id
        and upper(location.code) = item_location_code
        and location.status = 'active'
      limit 1;

      if resolved_location_id is null then
        raise exception 'Local ou pavimento % não encontrado para a unidade %.', item_location_code, item_code;
      end if;
    end if;

    insert into public.units as target_unit (
      company_id,
      project_id,
      code,
      tower,
      floor,
      type,
      position,
      floor_location_id,
      private_area,
      uncovered_private_area,
      common_area,
      total_area,
      fractional_share,
      bedrooms,
      suites,
      parking_spaces,
      parking_description,
      list_price,
      status,
      registry,
      notes,
      created_by
    ) values (
      p_company_id,
      p_project_id,
      item_code,
      nullif(trim(coalesce(item->>'tower', '')), ''),
      nullif(item->>'floor', '')::integer,
      nullif(trim(coalesce(item->>'type', '')), ''),
      nullif(trim(coalesce(item->>'position', '')), ''),
      resolved_location_id,
      nullif(item->>'private_area', '')::numeric,
      nullif(item->>'uncovered_private_area', '')::numeric,
      nullif(item->>'common_area', '')::numeric,
      nullif(item->>'total_area', '')::numeric,
      nullif(item->>'fractional_share', '')::numeric,
      nullif(item->>'bedrooms', '')::integer,
      nullif(item->>'suites', '')::integer,
      nullif(item->>'parking_spaces', '')::integer,
      nullif(trim(coalesce(item->>'parking_description', '')), ''),
      nullif(item->>'list_price', '')::numeric,
      item_status,
      nullif(trim(coalesce(item->>'registry', '')), ''),
      nullif(trim(coalesce(item->>'notes', '')), ''),
      auth.uid()
    )
    on conflict (project_id, code) do update set
      tower = excluded.tower,
      floor = excluded.floor,
      type = excluded.type,
      position = excluded.position,
      floor_location_id = excluded.floor_location_id,
      private_area = excluded.private_area,
      uncovered_private_area = excluded.uncovered_private_area,
      common_area = excluded.common_area,
      total_area = excluded.total_area,
      fractional_share = excluded.fractional_share,
      bedrooms = excluded.bedrooms,
      suites = excluded.suites,
      parking_spaces = excluded.parking_spaces,
      parking_description = excluded.parking_description,
      list_price = excluded.list_price,
      status = case
        when exists (
          select 1 from public.sales sale
          where sale.unit_id = target_unit.id
            and sale.status = 'active'
        ) then 'sold'
        else excluded.status
      end,
      registry = excluded.registry,
      notes = excluded.notes,
      updated_at = now();

    imported_count := imported_count + 1;
  end loop;

  return imported_count;
end;
$$;

commit;
