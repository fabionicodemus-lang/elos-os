-- Match converted quantities to the six-decimal procurement quantities.
alter table public.finance_electronic_invoice_items alter column input_quantity set expression as (round(quantity * input_conversion_factor,6));
analyze public.finance_electronic_invoice_items;

CREATE OR REPLACE FUNCTION public.remember_finance_supplier_product_mapping(p_company_id uuid, p_supplier_id uuid, p_product_key text, p_supplier_product_code text, p_ean text, p_description text, p_description_normalized text, p_input_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
begin
  if not public.has_company_permission(p_company_id,'finance.invoices.manage') then
    raise exception 'Sem permissão para memorizar associações de produtos.';
  end if;
  if nullif(trim(coalesce(p_product_key,'')),'') is null then
    raise exception 'Chave do produto inválida.';
  end if;
  if not exists(select 1 from public.suppliers where id=p_supplier_id and company_id=p_company_id and status='active') then
    raise exception 'Fornecedor inválido ou inativo.';
  end if;
  if not exists(select 1 from public.engineering_inputs where id=p_input_id and company_id=p_company_id and status='active') then
    raise exception 'Insumo inválido ou inativo.';
  end if;

  -- Codes with description-specific associations must never broaden again.
  if p_product_key like 'code:%' and exists(
    select 1 from public.finance_supplier_product_mappings m
    where m.company_id=p_company_id and m.supplier_id=p_supplier_id
      and lower(trim(m.supplier_product_code))=lower(trim(p_supplier_product_code))
      and m.product_key like 'desc:%'
  ) then
    p_product_key:='desc:'||coalesce(nullif(trim(p_description_normalized),''),'produto-sem-descricao');
  end if;

  insert into public.finance_supplier_product_mappings(
    company_id,supplier_id,product_key,supplier_product_code,ean,description_snapshot,description_normalized,input_id,
    use_count,first_seen_at,last_used_at,created_by,updated_by
  ) values(
    p_company_id,p_supplier_id,trim(p_product_key),nullif(trim(coalesce(p_supplier_product_code,'')),''),
    nullif(trim(coalesce(p_ean,'')),''),coalesce(nullif(trim(coalesce(p_description,'')),''),'Produto sem descrição'),
    coalesce(nullif(trim(coalesce(p_description_normalized,'')),''),'produto-sem-descricao'),p_input_id,
    1,now(),now(),auth.uid(),auth.uid()
  )
  on conflict(company_id,supplier_id,product_key) do update set
    supplier_product_code=excluded.supplier_product_code,
    ean=excluded.ean,
    description_snapshot=excluded.description_snapshot,
    description_normalized=excluded.description_normalized,
    input_id=excluded.input_id,
    source_unit_snapshot=null,input_unit_snapshot=null,input_conversion_factor=1,
    use_count=public.finance_supplier_product_mappings.use_count+1,
    last_used_at=now(),updated_by=auth.uid(),updated_at=now()
  returning id into v_id;

  return v_id;
end; $function$;
