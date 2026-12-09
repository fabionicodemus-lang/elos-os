-- Preserve migrated contracts and guard the snapshot migration source too.
do $$
declare d text; anchor text;
begin
  d := pg_get_functiondef('finance_private.collection_prepare(uuid,uuid)'::regprocedure);
  anchor := 'r.source_system=''eobra''';
  if strpos(d,anchor)=0 then raise exception 'Revisar proteção da origem eObra na preparação'; end if;
  execute replace(d,anchor,'r.source_system in (''eobra'',''eobra_snapshot'')');
  d := pg_get_functiondef('finance_private.collection_review_import(uuid,uuid,text)'::regprocedure);
  anchor := 'source_system=''eobra''';
  if strpos(d,anchor)=0 then raise exception 'Revisar proteção da origem eObra na conferência'; end if;
  execute replace(d,anchor,'source_system in (''eobra'',''eobra_snapshot'')');
end $$;

-- Use the caller's RLS scope, and the existing authoritative preparation RPC.
-- No registration, bank requests, communication or automatic import approval.
create function public.collection_prepare_period(
  p_company uuid, p_project uuid, p_account uuid,
  p_from date, p_to date, p_client text, p_unit text, p_status text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare r record; prepared integer := 0; skipped integer := 0; failures jsonb := '{}'::jsonb; msg text;
begin
  if auth.uid() is null or not coalesce(public.has_company_permission(p_company,'receivables.manage'),false) then
    raise exception 'Sem permissão para preparar cobranças.';
  end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Informe um período válido.'; end if;
  if coalesce(p_status,'') not in ('','unprepared','open','paid','prepared','registration_requested','registered','failed','cancellation_requested','cancelled') then
    raise exception 'Filtro de situação inválido.';
  end if;
  for r in
    select c.receivable_id,c.source_system,c.import_reviewed
    from public.finance_collection_center c
    where c.company_id=p_company and (p_project is null or c.project_id=p_project)
      and (p_account is null or c.bank_account_id=p_account)
      and c.due_date between p_from and p_to
      and (coalesce(p_client,'')='' or c.client_name ilike '%'||p_client||'%')
      and (coalesce(p_unit,'')='' or c.unit_code ilike '%'||p_unit||'%')
      and (coalesce(p_status,'')='' or
        (p_status='unprepared' and c.collection_id is null) or
        (p_status in ('open','paid') and c.receivable_status=p_status) or
        c.collection_status=p_status)
      and c.receivable_status='open' and c.balance>0
      and (c.collection_id is null or c.collection_status='cancelled')
    order by c.due_date,c.receivable_id
  loop
    begin
      if r.source_system in ('eobra','eobra_snapshot') and not r.import_reviewed then
        raise exception 'Conferir boleto existente no eObra antes de emitir.';
      end if;
      perform public.collection_prepare(p_company,r.receivable_id);
      prepared := prepared+1;
    exception when raise_exception then
      skipped := skipped+1;
      msg := sqlerrm;
      failures := jsonb_set(failures,array[msg],to_jsonb(coalesce((failures->>msg)::integer,0)+1),true);
    end;
  end loop;
  return jsonb_build_object('prepared',prepared,'skipped',skipped,'failures',failures);
end $$;
revoke all on function public.collection_prepare_period(uuid,uuid,uuid,date,date,text,text,text) from public,anon;
grant execute on function public.collection_prepare_period(uuid,uuid,uuid,date,date,text,text,text) to authenticated;
