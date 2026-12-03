begin;

create index if not exists eobra_ledger_receivable_label_lookup_idx
  on public.eobra_migration_ledger(company_id,project_id,(targets->>'receivables'))
  where entity='receivable' and disposition='canonical';

-- Display metadata only. No title, snapshot, policy or index is mutated.
-- Financial readers receive only the label of titles they can already consult,
-- never the protected import document or the migration's administrative rights.
create function public.finance_receivable_correction_labels(
  p_company_id uuid, p_project_id uuid, p_title_ids uuid[]
) returns table(receivable_id uuid, index_label text)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(public.is_company_member(p_company_id),false)
    or not (coalesce(public.has_company_permission(p_company_id,'receivables.view'),false)
      or coalesce(public.has_company_permission(p_company_id,'receivables.manage'),false)) then
    raise exception 'Sem permissão para consultar os índices das parcelas.' using errcode='42501';
  end if;
  if p_project_id is null or not exists(select 1 from public.projects p where p.id=p_project_id and p.company_id=p_company_id) then
    raise exception 'Obra não pertence à empresa.' using errcode='42501';
  end if;
  if p_title_ids is null or cardinality(p_title_ids)>1000 then
    raise exception 'Informe até 1.000 parcelas por consulta.';
  end if;
  return query
  select r.id,coalesce(nullif(btrim(r.adjustment_index),''),nullif(btrim(native_index.code),''),
    case
      when lower(btrim(source.data->>'source_correction_label')) in ('sem correção','sem correcao')
        or source.data#>>'{correction,mode}'='none' then 'Sem correção'
      -- A reviewed sibling binds this exact source rule from the same capture,
      -- host, project and sale to a canonical index. Conflicts never pick a name.
      when reviewed.index_count=1 then reviewed.index_code
      else nullif(btrim(source.data->>'source_correction_label'),'')
    end,
    case when r.source_system='eobra_snapshot' or coalesce(r.correction_amount,0)<>0
      then 'Índice não informado' else 'Sem correção' end)
  from public.receivables r
  left join public.correction_indices native_index on native_index.id=r.correction_index_id and native_index.company_id=r.company_id
  left join lateral (
    select s.normalized_data data,s.run_id,b.source_host
    from public.eobra_migration_ledger l
    join public.eobra_migration_records s on s.id=l.record_id and s.company_id=l.company_id
      and s.project_id=r.project_id and s.entity='receivable' and s.record_hash=l.record_hash
    join public.eobra_migration_runs b on b.id=s.run_id and b.id=l.run_id and b.company_id=r.company_id and b.status='imported'
    where r.source_system='eobra_snapshot' and l.company_id=r.company_id and l.project_id=r.project_id
      and l.entity='receivable' and l.disposition='canonical' and l.targets->>'receivables'=r.id::text
      and r.source_id=b.source_host||'|receivable|'||s.source_id
  ) source on true
  left join lateral (
    select count(distinct p.correction_index_id) index_count,min(i.code) index_code
    from public.receivable_correction_policies p
    join public.receivables sibling on sibling.id=p.receivable_id and sibling.company_id=r.company_id
      and sibling.project_id=r.project_id and sibling.sale_id=r.sale_id
    join public.correction_index_source_links binding on binding.id=p.source_link_id and binding.company_id=r.company_id
      and binding.source_host=source.source_host and binding.correction_index_id=p.correction_index_id
    join public.correction_indices i on i.id=p.correction_index_id and i.company_id=r.company_id
    where p.company_id=r.company_id and p.project_id=r.project_id and p.source_run_id=source.run_id
      and p.source_rule_id=coalesce(source.data->>'source_correction_rule_id',source.data#>>'{correction,source_rule_id}')
  ) reviewed on true
  where r.company_id=p_company_id and r.project_id=p_project_id and r.id=any(p_title_ids)
  order by r.id;
end;$$;
revoke all on function public.finance_receivable_correction_labels(uuid,uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.finance_receivable_correction_labels(uuid,uuid,uuid[]) to authenticated;

commit;
