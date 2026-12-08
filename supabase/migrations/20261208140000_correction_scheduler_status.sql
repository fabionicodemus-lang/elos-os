-- Enable the supported database scheduler. No tenant is enrolled by this migration.
-- An authorized owner configures a bounded, tenant-specific job separately.
create extension if not exists pg_cron with schema pg_catalog;

create or replace function finance_correction_private.overview(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; target date:=finance_correction_private.current_month(); scheduled boolean:=false;
begin
  perform finance_correction_private.assert_permission(p_company, false);
  if not (
    coalesce(public.has_company_permission(p_company, 'receivables.view'), false)
    or coalesce(public.has_company_permission(p_company, 'receivables.manage'), false)
  ) then
    raise exception 'Sem permissão para consultar os recebíveis desta empresa.';
  end if;
  -- Owner-managed jobs are scoped to one tenant and the existing bounded
  -- worker. Merely collecting the index does not configure policy refresh.
  if to_regclass('cron.job') is not null then
    execute 'select exists(select 1 from cron.job where jobname=$1 and command=$2 and active and database=current_database() and username=current_user)'
    into scheduled using 'receivable-correction-'||p_company::text,
      format('select finance_correction_private.refresh_batch(%L::uuid, null, 250);',p_company::text);
  end if;
  select jsonb_build_object(
    'reference_month', target,
    'total', count(*),
    'active', count(*) filter(where p.state='active'),
    'blocked', count(*) filter(where p.state in('blocked','review_required')),
    'history_preserved', count(*) filter(where p.state='suspended'),
    'pending', count(*) filter(where p.enabled and (
      p.last_checked_month<target or p.last_checked_generation<coalesce(q.generation,0)
    )),
    'scheduler_configured', scheduled
  ) into result
  from public.receivable_correction_policies p
  left join public.receivable_correction_queue q
    on q.company_id=p.company_id and q.correction_index_id=p.correction_index_id
  where p.company_id=p_company;
  return result;
end;
$$;

