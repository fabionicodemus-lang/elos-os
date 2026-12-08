-- Unknown source status never becomes an operational unit status.
begin;
do $migration$
declare definition text; original text; replacement text;
begin
  original := $old$if nullif(btrim(d->>'code'),'') is null or coalesce(d->>'status','') not in('available','reserved','sold','inactive') then e:=e||jsonb_build_array('Código ou situação da unidade inválidos.');end if;$old$;
  replacement := $new$if nullif(btrim(d->>'code'),'') is null or coalesce(d->>'status','') not in('available','reserved','sold','inactive','unknown') then e:=e||jsonb_build_array('Código ou situação da unidade inválidos.');end if;
    if d->>'status'='unknown' and (
      b.unit_map_confirmed_at is null or b.unit_map->r.source_id->>'action' is distinct from 'reuse'
      or not exists(select 1 from public.eobra_migration_relations rel join public.eobra_migration_records sale on sale.id=rel.record_id and sale.run_id=r.run_id and sale.entity='sale' and sale.normalized_data->>'status'='cancelled' where rel.target_entity='unit' and rel.target_source_id=r.source_id and rel.role='unit')
      or exists(select 1 from public.eobra_migration_relations rel join public.eobra_migration_records sale on sale.id=rel.record_id and sale.run_id=r.run_id and sale.entity='sale' where rel.target_entity='unit' and rel.target_source_id=r.source_id and rel.role='unit' and sale.normalized_data->>'status' is distinct from 'cancelled')
    ) then e:=e||jsonb_build_array('Situação desconhecida exige reaproveitar unidade existente exclusivamente para venda cancelada.');end if;$new$;
  select pg_get_functiondef('public.eobra_snapshot_record_errors(uuid)'::regprocedure) into definition;
  if strpos(definition,original)=0 then raise exception 'Validação de unidade mudou; migração exige revisão.';end if;
  execute replace(definition,original,replacement);
end $migration$;
commit;
