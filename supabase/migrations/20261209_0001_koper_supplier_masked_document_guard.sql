-- A masked CPF is evidence of a source identity, never a complete tax document.
-- Preserve the private importer signature and grants; no tenant data is updated.
create or replace function elos_import.ensure_supplier(p_company_id uuid, p_source_id text, p_name text, p_doc text)
returns uuid language plpgsql security definer
set search_path to 'public', 'elos_import'
as $function$
declare v_id uuid; v_doc text;
begin
  if coalesce(p_doc, '') ~ '^[0-9./[:space:]-]+$' then
    v_doc := nullif(regexp_replace(p_doc, '[^0-9]', '', 'g'), '');
    if length(v_doc) not in (11,14) or v_doc ~ '^([0-9])\1+$' then v_doc := null; end if;
  end if;
  v_id := elos_import.map_get(p_company_id, null, 'supplier', p_source_id);
  if v_id is not null then
    if not exists(select 1 from suppliers where id=v_id and company_id=p_company_id) then
      raise exception 'Fornecedor mapeado fora da empresa de origem.';
    end if;
    return v_id;
  end if;
  if nullif(btrim(p_name), '') is null or p_name ilike '%koper%' or p_name ilike '%não identificado%' then return null; end if;
  -- An immutable source ID remains usable even when the CPF is masked.
  select id into v_id from suppliers where company_id=p_company_id and (
    (source_system='koper' and source_id=p_source_id) or
    (source_system='bossa_legacy' and source_id='sup_bossa_'||p_source_id) or
    (source_system='elos_import' and source_id='supplier:'||p_source_id))
  order by (status<>'active'), (source_system<>'koper'), created_at, id limit 1;
  if v_id is null and v_doc is not null then
    select id into v_id from suppliers where company_id=p_company_id
      and coalesce(tax_id,'') ~ '^[0-9./[:space:]-]+$'
      and regexp_replace(tax_id,'[^0-9]','','g')=v_doc
    order by (status<>'active'), (coalesce(source_system,'') ilike 'koper%'), created_at, id limit 1;
  end if;
  if v_id is null then
    insert into suppliers(company_id,person_type,legal_name,tax_id,category,status,source_system,source_id)
    values(p_company_id,case when length(v_doc)=14 then 'company' when length(v_doc)=11 then 'individual' else 'other' end,
      btrim(p_name),v_doc,'Serviços / materiais','active','elos_import','supplier:'||p_source_id)
    on conflict(company_id,source_system,source_id)do update set updated_at=now() returning id into v_id;
  end if;
  perform elos_import.map_put(p_company_id,null,'supplier',p_source_id,'supplier',v_id,
    case when v_doc is not null then 'source_id_or_full_tax_id' else 'source_id_or_created_without_tax_id' end,p_name,v_doc);
  return v_id;
end; $function$;
