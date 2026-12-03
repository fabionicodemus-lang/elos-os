begin;

-- Logical deletion preserves imported documents, revisions and historical references.
alter table public.commercial_feasibility_studies
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references auth.users(id);

-- Removing a draft frees its code for a fresh import.
drop index if exists public.commercial_feasibility_company_code_uq;
create unique index commercial_feasibility_company_code_uq
  on public.commercial_feasibility_studies(company_id, upper(code))
  where deleted_at is null and code is not null and trim(code) <> '';

drop policy if exists feasibility_studies_not_deleted on public.commercial_feasibility_studies;
create policy feasibility_studies_not_deleted on public.commercial_feasibility_studies
as restrictive for all to authenticated
using (deleted_at is null) with check (deleted_at is null);

create or replace function public.commercial_guard_feasibility_deletion()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op = 'INSERT' then
    if new.deleted_at is not null or new.deleted_by is not null then
      raise exception 'Um estudo novo não pode começar excluído.';
    end if;
    return new;
  end if;
  if old.deleted_at is not null then raise exception 'Este estudo foi excluído e não pode ser alterado.'; end if;
  if new.deleted_at is not null then
    if auth.uid() is null or not public.has_company_permission(old.company_id, 'commercial.incorporation.manage')
      or new.deleted_by is distinct from auth.uid() then
      raise exception 'Sem permissão para excluir este estudo.';
    end if;
    if old.status not in ('draft', 'rejected') or old.approved_at is not null or old.approved_by is not null
      or old.converted_project_id is not null
      or exists(select 1 from public.commercial_development_profiles where baseline_study_id=old.id)
      or exists(select 1 from public.development_cost_budgets where source_study_id=old.id) then
      raise exception 'Este estudo está aprovado ou vinculado como base e não pode ser excluído.';
    end if;
    if (to_jsonb(new)-array['deleted_at','deleted_by','updated_at']) is distinct from
       (to_jsonb(old)-array['deleted_at','deleted_by','updated_at']) then
      raise exception 'A exclusão não pode alterar os dados do estudo.';
    end if;
  elsif new.deleted_by is distinct from old.deleted_by then
    raise exception 'Registro de exclusão inválido.';
  end if;
  return new;
end $$;
drop trigger if exists commercial_guard_feasibility_deletion_trg on public.commercial_feasibility_studies;
create trigger commercial_guard_feasibility_deletion_trg before insert or update on public.commercial_feasibility_studies
for each row execute function public.commercial_guard_feasibility_deletion();

-- Rejected studies may also be removed, without making them otherwise editable.
create or replace function public.commercial_guard_feasibility_study()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.status <> 'draft' and not (old.status='rejected' and old.deleted_at is null and new.deleted_at is not null) then
    raise exception 'Estudo aprovado/convertido é imutável. Crie um novo estudo para alterar a viabilidade.';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Applies even to existing SECURITY DEFINER import/revision routines.
-- The parent lock serializes edits/approval with deletion.
create or replace function public.commercial_guard_active_feasibility_reference()
returns trigger language plpgsql security definer set search_path='' as $$
declare target uuid; active_id uuid;
begin
  if tg_op='DELETE' then target := (to_jsonb(old)->>tg_argv[0])::uuid;
  else target := (to_jsonb(new)->>tg_argv[0])::uuid; end if;
  if target is not null then
    select id into active_id from public.commercial_feasibility_studies
      where id=target and deleted_at is null for key share;
    if active_id is null then raise exception 'Estudo excluído ou não encontrado.'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

do $$ declare table_name text; begin
  foreach table_name in array array['commercial_feasibility_unit_types','commercial_feasibility_construction_areas',
    'commercial_feasibility_sales_velocities','commercial_feasibility_imports','commercial_feasibility_import_revisions'] loop
    execute format('drop trigger if exists feasibility_active_reference on public.%I',table_name);
    execute format('create trigger feasibility_active_reference before insert or update or delete on public.%I for each row execute function public.commercial_guard_active_feasibility_reference(''study_id'')',table_name);
  end loop;
end $$;
drop trigger if exists feasibility_active_reference on public.commercial_development_profiles;
create trigger feasibility_active_reference before insert or update on public.commercial_development_profiles
for each row execute function public.commercial_guard_active_feasibility_reference('baseline_study_id');
drop trigger if exists feasibility_active_reference on public.development_cost_budgets;
create trigger feasibility_active_reference before insert or update on public.development_cost_budgets
for each row execute function public.commercial_guard_active_feasibility_reference('source_study_id');

create or replace function public.commercial_delete_feasibility_study(p_company_id uuid, p_study_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare study public.commercial_feasibility_studies;
begin
  if auth.uid() is null or not public.has_company_permission(p_company_id,'commercial.incorporation.manage') then
    raise exception 'Sem permissão para excluir este estudo.';
  end if;
  select * into study from public.commercial_feasibility_studies
    where id=p_study_id and company_id=p_company_id for update;
  if study.id is null then raise exception 'Estudo não encontrado.'; end if;
  if study.deleted_at is not null then return; end if;
  update public.commercial_feasibility_studies set deleted_at=now(),deleted_by=auth.uid()
    where id=p_study_id and company_id=p_company_id;
  -- Keep the original import available for consultation, without a stale open-study link.
  update public.ai_action_proposals set result=(coalesce(result,'{}'::jsonb)-'href') || jsonb_build_object('status','deleted','deleted_at',now())
    where company_id=p_company_id and id in
      (select proposal_id from public.commercial_feasibility_imports where company_id=p_company_id and study_id=p_study_id);
end $$;
revoke all on function public.commercial_guard_feasibility_deletion(), public.commercial_guard_active_feasibility_reference(),
  public.commercial_guard_feasibility_study(), public.commercial_delete_feasibility_study(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.commercial_delete_feasibility_study(uuid,uuid) to authenticated;
commit;
