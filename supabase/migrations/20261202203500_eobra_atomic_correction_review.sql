-- A bounded reviewed batch uses the same per-receivable authorization and proof
-- checks. It removes network round trips, not validation. Any failure rolls back
-- the complete batch; retries still require reading the stored result first.
begin;
create function public.activate_eobra_correction_review(p_company_id uuid,p_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare item jsonb;confirmed integer:=0;receipts uuid[]:='{}';records uuid[]:='{}';receipt uuid;source_record uuid;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Revisão inválida.';end if;
  if jsonb_array_length(p_items) not between 1 and 25 then raise exception 'Confira de 1 a 25 parcelas por lote.';end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object' then raise exception 'Parcela inválida.';end if;
    if (select array_agg(key order by key) from jsonb_object_keys(item) key) is distinct from array['preview_hash','receivable_id','source_record_id']
      or jsonb_typeof(item->'receivable_id') is distinct from 'string' or jsonb_typeof(item->'source_record_id') is distinct from 'string'
      or jsonb_typeof(item->'preview_hash') is distinct from 'string'
      or coalesce(item->>'receivable_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or coalesce(item->>'source_record_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or coalesce(item->>'preview_hash','') !~ '^[a-f0-9]{64}$' then raise exception 'Parcela ou prova inválida.';end if;
    receipt:=(item->>'receivable_id')::uuid;source_record:=(item->>'source_record_id')::uuid;
    if receipt=any(receipts) or source_record=any(records) then raise exception 'Parcela repetida na revisão.';end if;
    receipts:=array_append(receipts,receipt);records:=array_append(records,source_record);
  end loop;
  for item in select value from jsonb_array_elements(p_items) loop
    perform public.activate_eobra_receivable_correction(p_company_id,(item->>'receivable_id')::uuid,(item->>'source_record_id')::uuid,item->>'preview_hash');
    confirmed:=confirmed+1;
  end loop;
  return jsonb_build_object('confirmed',confirmed);
end;$$;
revoke all on function public.activate_eobra_correction_review(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.activate_eobra_correction_review(uuid,jsonb) to authenticated;
commit;
