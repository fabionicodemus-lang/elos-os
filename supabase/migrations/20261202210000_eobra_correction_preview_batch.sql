-- Read-only bounded review: retain the existing per-receivable proof and
-- authorization, while avoiding 25 separate network round trips.
begin;
create function public.preview_eobra_correction_review(p_company_id uuid,p_items jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare item jsonb; previews jsonb:='[]'; receipts uuid[]:='{}'; records uuid[]:='{}'; receipt uuid; source_record uuid;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Revisão inválida.';end if;
  if jsonb_array_length(p_items) not between 1 and 25 then raise exception 'Confira de 1 a 25 parcelas por lote.';end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object' then raise exception 'Parcela inválida.';end if;
    if (select array_agg(key order by key) from jsonb_object_keys(item) key) is distinct from array['receivable_id','source_record_id']
      or jsonb_typeof(item->'receivable_id') is distinct from 'string' or jsonb_typeof(item->'source_record_id') is distinct from 'string'
      or coalesce(item->>'receivable_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or coalesce(item->>'source_record_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then raise exception 'Parcela inválida.';end if;
    receipt:=(item->>'receivable_id')::uuid; source_record:=(item->>'source_record_id')::uuid;
    if receipt=any(receipts) or source_record=any(records) then raise exception 'Parcela repetida na revisão.';end if;
    receipts:=array_append(receipts,receipt); records:=array_append(records,source_record);
  end loop;
  for item in select value from jsonb_array_elements(p_items) loop
    previews:=previews||jsonb_build_array(public.preview_eobra_receivable_correction(p_company_id,(item->>'receivable_id')::uuid,(item->>'source_record_id')::uuid));
  end loop;
  return previews;
end;$$;
revoke all on function public.preview_eobra_correction_review(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.preview_eobra_correction_review(uuid,jsonb) to authenticated;
commit;
