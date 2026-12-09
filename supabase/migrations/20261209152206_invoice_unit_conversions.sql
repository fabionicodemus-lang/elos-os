-- Fiscal quantities and prices remain immutable source values.
alter table public.finance_electronic_invoice_items
  add column input_unit_snapshot text,
  add column input_conversion_factor numeric(20,10) not null default 1,
  add column input_quantity numeric generated always as (quantity * input_conversion_factor) stored,
  add column input_unit_price numeric generated always as (unit_price / input_conversion_factor) stored,
  add constraint finance_invoice_item_conversion_positive check (input_conversion_factor > 0 and input_conversion_factor < 1000000000),
  add constraint finance_invoice_item_conversion_target check (
    (input_unit_snapshot is null and input_conversion_factor=1) or
    (input_id is not null and nullif(trim(input_unit_snapshot),'') is not null)
  );
alter table public.finance_supplier_product_mappings
  add column source_unit_snapshot text,
  add column input_unit_snapshot text,
  add column input_conversion_factor numeric(20,10) not null default 1,
  add constraint finance_supplier_product_conversion_positive check (input_conversion_factor > 0 and input_conversion_factor < 1000000000),
  add constraint finance_supplier_product_conversion_units check (
    (source_unit_snapshot is null and input_unit_snapshot is null and input_conversion_factor=1) or
    (nullif(trim(source_unit_snapshot),'') is not null and nullif(trim(input_unit_snapshot),'') is not null)
  );

create or replace function public.finance_invoice_conversion_unit(p_unit text)
returns text language sql immutable security invoker set search_path='' as $$
  select lower(regexp_replace(replace(coalesce(p_unit,''),'³','3'),'\s','','g'));
$$;
revoke all on function public.finance_invoice_conversion_unit(text) from public,anon;
grant execute on function public.finance_invoice_conversion_unit(text) to authenticated,service_role;

create or replace function public.finance_invoice_unit_conversion_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
declare v_unit text;
begin
  if new.input_unit_snapshot is null then
    if new.input_conversion_factor<>1 then raise exception 'Informe a unidade de destino da conversão.';end if;
    return new;
  end if;
  select unit into v_unit from public.engineering_inputs
    where id=new.input_id and company_id=new.company_id and status='active';
  if v_unit is null or public.finance_invoice_conversion_unit(v_unit)<>public.finance_invoice_conversion_unit(new.input_unit_snapshot) then
    raise exception 'Unidade de conversão incompatível com o insumo da empresa.';
  end if;
  if tg_table_name='finance_electronic_invoice_items' then
    if public.finance_invoice_conversion_unit(new.unit_snapshot)=public.finance_invoice_conversion_unit(new.input_unit_snapshot) and new.input_conversion_factor<>1 then
      raise exception 'Unidades iguais exigem fator de conversão 1.';
    end if;
  else
    if public.finance_invoice_conversion_unit(new.source_unit_snapshot)=public.finance_invoice_conversion_unit(new.input_unit_snapshot) and new.input_conversion_factor<>1 then
      raise exception 'Unidades iguais exigem fator de conversão 1.';
    end if;
  end if;
  return new;
end;$$;
revoke all on function public.finance_invoice_unit_conversion_guard() from public,anon,authenticated;
create trigger finance_invoice_item_conversion_guard before insert or update of input_id,input_unit_snapshot,input_conversion_factor,unit_snapshot,company_id
  on public.finance_electronic_invoice_items for each row execute function public.finance_invoice_unit_conversion_guard();
create trigger finance_supplier_product_conversion_guard before insert or update of input_id,input_unit_snapshot,input_conversion_factor,source_unit_snapshot,company_id
  on public.finance_supplier_product_mappings for each row execute function public.finance_invoice_unit_conversion_guard();

CREATE OR REPLACE FUNCTION public.save_finance_electronic_invoice(p_company_id uuid, p_project_id uuid, p_supplier_id uuid, p_order_id uuid, p_receipt_id uuid, p_xml_storage_path text, p_xml_file_name text, p_xml_hash text, p_payload jsonb, p_items jsonb, p_installments jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  project_row public.projects%rowtype; entity_row public.legal_entities%rowtype; supplier_row public.suppliers%rowtype;
  order_row public.procurement_purchase_orders%rowtype; receipt_row public.procurement_material_receipts%rowtype;
  input_row public.engineering_inputs%rowtype; order_item public.procurement_purchase_order_items%rowtype; receipt_item public.procurement_material_receipt_items%rowtype;
  item jsonb; installment jsonb; invoice_id uuid; invoice_item_id uuid; seq integer; item_index integer:=0; installment_index integer:=0;
  payment_sum numeric:=0; invoice_total numeric; xml_qty numeric; xml_price numeric; quantity_diff numeric; price_diff numeric;
  conversion_factor numeric; conversion_unit text;
  issuer_tax text; recipient_tax text; entity_tax text; supplier_tax text; v_access_key text;
begin
  if not public.has_company_permission(p_company_id,'finance.invoices.manage') then raise exception 'Sem permissão para importar notas eletrônicas.'; end if;
  select * into project_row from public.projects where id=p_project_id and company_id=p_company_id and status<>'archived';
  if project_row.id is null then raise exception 'Obra inválida.'; end if;
  select * into entity_row from public.legal_entities where id=project_row.legal_entity_id and company_id=p_company_id and status='active';
  if entity_row.id is null then raise exception 'A obra precisa estar vinculada a uma empresa/SPE fiscal ativa.'; end if;
  select * into supplier_row from public.suppliers where id=p_supplier_id and company_id=p_company_id and status='active';
  if supplier_row.id is null then raise exception 'Fornecedor inválido ou inativo.'; end if;

  v_access_key:=regexp_replace(coalesce(p_payload->>'access_key',''),'[^0-9]','','g');
  issuer_tax:=regexp_replace(coalesce(p_payload#>>'{issuer,tax_id}',''),'[^0-9]','','g');
  recipient_tax:=regexp_replace(coalesce(p_payload#>>'{recipient,tax_id}',''),'[^0-9]','','g');
  entity_tax:=regexp_replace(coalesce(entity_row.cnpj,''),'[^0-9]','','g');
  supplier_tax:=regexp_replace(coalesce(supplier_row.tax_id,''),'[^0-9]','','g');
  invoice_total:=coalesce(nullif(p_payload#>>'{totals,invoice}','')::numeric,0);
  if length(v_access_key)<>44 then raise exception 'A chave de acesso da NF-e é inválida.'; end if;
  if exists(select 1 from public.finance_electronic_invoices existing_invoice where existing_invoice.access_key=v_access_key) then raise exception 'Esta NF-e já foi importada.'; end if;
  if exists(select 1 from public.finance_electronic_invoices where xml_hash=p_xml_hash) then raise exception 'Este arquivo XML já foi importado.'; end if;
  if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'A NF-e não possui itens válidos.'; end if;

  if p_order_id is not null then
    select * into order_row from public.procurement_purchase_orders where id=p_order_id and company_id=p_company_id and project_id=p_project_id and status not in('draft','cancelled');
    if order_row.id is null then raise exception 'Pedido de compra inválido.'; end if;
  end if;
  if p_receipt_id is not null then
    select * into receipt_row from public.procurement_material_receipts where id=p_receipt_id and company_id=p_company_id and project_id=p_project_id and status='approved';
    if receipt_row.id is null then raise exception 'Recebimento inválido ou ainda não aprovado.'; end if;
    if p_order_id is null then p_order_id:=receipt_row.order_id; select * into order_row from public.procurement_purchase_orders where id=p_order_id; end if;
  end if;

  perform pg_advisory_xact_lock(hashtext(p_project_id::text||':electronic-invoices'));
  select coalesce(max(sequence_no),0)+1 into seq from public.finance_electronic_invoices where project_id=p_project_id;
  insert into public.finance_electronic_invoices(
    company_id,project_id,legal_entity_id,supplier_id,order_id,receipt_id,sequence_no,registry_number,status,validation_status,
    access_key,model,series,invoice_number,issue_date,issue_datetime,operation_nature,
    issuer_tax_id,issuer_name,issuer_trade_name,issuer_state_registration,recipient_tax_id,recipient_name,
    products_amount,freight_amount,insurance_amount,discount_amount,import_tax_amount,ipi_amount,pis_amount,cofins_amount,icms_amount,other_amount,invoice_total,
    xml_storage_path,xml_file_name,xml_hash,imported_by
  ) values(
    p_company_id,p_project_id,entity_row.id,p_supplier_id,p_order_id,p_receipt_id,seq,'NFE-'||lpad(seq::text,4,'0'),'review','attention',
    v_access_key,p_payload->>'model',nullif(p_payload->>'series',''),p_payload->>'number',(p_payload->>'issue_date')::date,nullif(p_payload->>'issue_datetime','')::timestamptz,nullif(p_payload->>'nature_operation',''),
    issuer_tax,coalesce(nullif(p_payload#>>'{issuer,name}',''),supplier_row.legal_name),nullif(p_payload#>>'{issuer,trade_name}',''),nullif(p_payload#>>'{issuer,state_registration}',''),recipient_tax,nullif(p_payload#>>'{recipient,name}',''),
    coalesce(nullif(p_payload#>>'{totals,products}','')::numeric,0),coalesce(nullif(p_payload#>>'{totals,freight}','')::numeric,0),coalesce(nullif(p_payload#>>'{totals,insurance}','')::numeric,0),coalesce(nullif(p_payload#>>'{totals,discount}','')::numeric,0),coalesce(nullif(p_payload#>>'{totals,import_tax}','')::numeric,0),coalesce(nullif(p_payload#>>'{totals,ipi}','')::numeric,0),coalesce(nullif(p_payload#>>'{totals,pis}','')::numeric,0),coalesce(nullif(p_payload#>>'{totals,cofins}','')::numeric,0),coalesce(nullif(p_payload#>>'{totals,icms}','')::numeric,0),coalesce(nullif(p_payload#>>'{totals,other}','')::numeric,0),invoice_total,
    p_xml_storage_path,p_xml_file_name,p_xml_hash,auth.uid()
  ) returning id into invoice_id;

  if supplier_tax<>issuer_tax then
    insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,divergence_type,severity,title,description,expected_value,actual_value)
    values(p_company_id,p_project_id,invoice_id,'supplier','critical','CNPJ do fornecedor divergente','O fornecedor vinculado não corresponde ao emitente do XML.',supplier_tax,issuer_tax);
  end if;
  if entity_tax='' or recipient_tax<>entity_tax then
    insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,divergence_type,severity,title,description,expected_value,actual_value)
    values(p_company_id,p_project_id,invoice_id,'recipient','critical','Destinatário diferente da SPE da obra','O CNPJ destinatário do XML não corresponde à empresa/SPE vinculada ao empreendimento.',entity_tax,recipient_tax);
  end if;
  if order_row.id is not null and order_row.supplier_id<>p_supplier_id then
    insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,divergence_type,severity,title,description)
    values(p_company_id,p_project_id,invoice_id,'order','critical','Fornecedor diferente do pedido','O pedido selecionado pertence a outro fornecedor.');
  end if;
  if order_row.id is not null and abs(invoice_total-order_row.total_amount)>0.05 then
    insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,divergence_type,severity,title,description,expected_value,actual_value)
    values(p_company_id,p_project_id,invoice_id,'total','medium','Valor da NF-e diferente do pedido','O total da NF-e não coincide com o total atual do pedido.',order_row.total_amount::text,invoice_total::text);
  end if;
  if receipt_row.id is not null and receipt_row.order_id<>p_order_id then
    insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,divergence_type,severity,title,description)
    values(p_company_id,p_project_id,invoice_id,'receipt','critical','Recebimento não pertence ao pedido','O recebimento selecionado não pertence ao pedido vinculado.');
  end if;
  if receipt_row.id is not null and nullif(regexp_replace(coalesce(receipt_row.invoice_access_key,''),'[^0-9]','','g'),'') is not null and regexp_replace(receipt_row.invoice_access_key,'[^0-9]','','g')<>v_access_key then
    insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,divergence_type,severity,title,description,expected_value,actual_value)
    values(p_company_id,p_project_id,invoice_id,'receipt','high','Chave diferente do recebimento','A chave informada no recebimento não coincide com o XML.',receipt_row.invoice_access_key,v_access_key);
  end if;
  if receipt_row.id is not null and receipt_row.invoice_amount is not null and abs(receipt_row.invoice_amount-invoice_total)>0.05 then
    insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,divergence_type,severity,title,description,expected_value,actual_value)
    values(p_company_id,p_project_id,invoice_id,'total','medium','Valor diferente do recebimento','O valor informado no recebimento não coincide com o XML.',receipt_row.invoice_amount::text,invoice_total::text);
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
    item_index:=item_index+1; input_row:=null; order_item:=null; receipt_item:=null;
    if nullif(item->>'input_id','') is not null then
      select * into input_row from public.engineering_inputs where id=(item->>'input_id')::uuid and company_id=p_company_id and status='active';
      if input_row.id is null then raise exception 'Um dos insumos vinculados não está ativo.'; end if;
    end if;
    if nullif(item->>'order_item_id','') is not null then
      select * into order_item from public.procurement_purchase_order_items where id=(item->>'order_item_id')::uuid and order_id=p_order_id and company_id=p_company_id and project_id=p_project_id;
      if order_item.id is null then raise exception 'Um dos itens não pertence ao pedido selecionado.'; end if;
    end if;
    if nullif(item->>'receipt_item_id','') is not null then
      select * into receipt_item from public.procurement_material_receipt_items where id=(item->>'receipt_item_id')::uuid and receipt_id=p_receipt_id and company_id=p_company_id and project_id=p_project_id;
      if receipt_item.id is null then raise exception 'Um dos itens não pertence ao recebimento selecionado.'; end if;
    end if;
    xml_qty:=coalesce(nullif(item->>'quantity','')::numeric,0); xml_price:=coalesce(nullif(item->>'unit_price','')::numeric,0);
    conversion_factor:=coalesce(nullif(item->>'input_conversion_factor','')::numeric,1);
    conversion_unit:=nullif(trim(item->>'input_unit_snapshot'),'');
    if not (conversion_factor>0 and conversion_factor<1000000000) then raise exception 'Fator de conversão inválido.';end if;
    if conversion_unit is null and conversion_factor<>1 then raise exception 'Informe a unidade de destino da conversão.';end if;
    quantity_diff:=case when order_item.id is not null then xml_qty*conversion_factor-order_item.ordered_quantity else null end;
    price_diff:=case when order_item.id is not null then xml_price/conversion_factor-order_item.unit_price else null end;
    insert into public.finance_electronic_invoice_items(
      company_id,project_id,invoice_id,line_number,supplier_product_code,ean,description,ncm,cfop,unit_snapshot,quantity,unit_price,gross_amount,discount_amount,freight_amount,other_amount,total_amount,icms_amount,ipi_amount,pis_amount,cofins_amount,
      input_id,input_unit_snapshot,input_conversion_factor,cost_center_service_id,order_item_id,receipt_item_id,mapping_status,order_quantity,order_unit_price,quantity_variance,unit_price_variance,notes
    ) values(
      p_company_id,p_project_id,invoice_id,coalesce(nullif(item->>'line_number','')::integer,item_index),nullif(item->>'supplier_code',''),nullif(item->>'ean',''),coalesce(nullif(item->>'description',''),'Item sem descrição'),nullif(item->>'ncm',''),nullif(item->>'cfop',''),nullif(item->>'unit',''),xml_qty,xml_price,
      coalesce(nullif(item->>'gross_amount','')::numeric,0),coalesce(nullif(item->>'discount_amount','')::numeric,0),coalesce(nullif(item->>'freight_amount','')::numeric,0),coalesce(nullif(item->>'other_amount','')::numeric,0),coalesce(nullif(item->>'total_amount','')::numeric,0),coalesce(nullif(item->>'icms_amount','')::numeric,0),coalesce(nullif(item->>'ipi_amount','')::numeric,0),coalesce(nullif(item->>'pis_amount','')::numeric,0),coalesce(nullif(item->>'cofins_amount','')::numeric,0),
      input_row.id,conversion_unit,conversion_factor,coalesce(order_item.cost_center_service_id,receipt_item.cost_center_service_id,nullif(item->>'cost_center_service_id','')::uuid),order_item.id,receipt_item.id,case when input_row.id is null then 'unmapped' when order_item.id is not null and order_item.input_id<>input_row.id then 'divergent' else 'matched' end,
      order_item.ordered_quantity,order_item.unit_price,quantity_diff,price_diff,nullif(item->>'notes','')
    ) returning id into invoice_item_id;
    if input_row.id is null then
      insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,invoice_item_id,divergence_type,severity,title,description,actual_value)
      values(p_company_id,p_project_id,invoice_id,invoice_item_id,'item_mapping','medium','Produto não vinculado ao cadastro','Vincule o produto do XML a um insumo ativo do Elos OS.',item->>'description');
    elsif order_item.id is not null and order_item.input_id<>input_row.id then
      insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,invoice_item_id,divergence_type,severity,title,description,expected_value,actual_value)
      values(p_company_id,p_project_id,invoice_id,invoice_item_id,'item_mapping','high','Insumo diferente do pedido','O insumo selecionado é diferente do item do pedido.',order_item.input_name,input_row.description);
    end if;
    if order_item.id is not null and abs(quantity_diff)>0.000001 then
      insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,invoice_item_id,divergence_type,severity,title,description,expected_value,actual_value)
      values(p_company_id,p_project_id,invoice_id,invoice_item_id,'quantity','medium','Quantidade diferente do pedido','A quantidade faturada é diferente da quantidade do item do pedido.',order_item.ordered_quantity::text,xml_qty::text);
    end if;
    if order_item.id is not null and abs(price_diff)>greatest(0.01,abs(order_item.unit_price)*0.001) then
      insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,invoice_item_id,divergence_type,severity,title,description,expected_value,actual_value)
      values(p_company_id,p_project_id,invoice_id,invoice_item_id,'price','high','Preço unitário diferente do pedido','O preço unitário do XML é diferente do preço contratado.',order_item.unit_price::text,xml_price::text);
    end if;
  end loop;

  if jsonb_typeof(p_installments)='array' then
    for installment in select value from jsonb_array_elements(p_installments) loop
      if coalesce(nullif(installment->>'amount','')::numeric,0)<=0 then continue; end if;
      installment_index:=installment_index+1; payment_sum:=payment_sum+(installment->>'amount')::numeric;
      insert into public.finance_electronic_invoice_installments(company_id,project_id,invoice_id,sequence_no,installment_label,due_date,amount,payment_method)
      values(p_company_id,p_project_id,invoice_id,installment_index,coalesce(nullif(installment->>'number',''),installment_index::text),(installment->>'due_date')::date,(installment->>'amount')::numeric,nullif(installment->>'payment_method',''));
    end loop;
  end if;
  if installment_index=0 then
    installment_index:=1; payment_sum:=invoice_total;
    insert into public.finance_electronic_invoice_installments(company_id,project_id,invoice_id,sequence_no,installment_label,due_date,amount,payment_method)
    values(p_company_id,p_project_id,invoice_id,1,'1',(p_payload->>'issue_date')::date,invoice_total,'Não informado');
  end if;
  if abs(payment_sum-invoice_total)>0.02 then
    insert into public.finance_electronic_invoice_divergences(company_id,project_id,invoice_id,divergence_type,severity,title,description,expected_value,actual_value)
    values(p_company_id,p_project_id,invoice_id,'payment','high','Parcelas não fecham com a NF-e','A soma das parcelas é diferente do valor total da nota.',invoice_total::text,payment_sum::text);
  end if;

  perform public.refresh_finance_electronic_invoice(invoice_id);
  insert into public.finance_electronic_invoice_audit(company_id,project_id,invoice_id,action,new_status,details,changed_by)
  values(p_company_id,p_project_id,invoice_id,'imported','review',jsonb_build_object('access_key',v_access_key,'invoice_total',invoice_total,'order_id',p_order_id,'receipt_id',p_receipt_id),auth.uid());
  return invoice_id;
end; $function$;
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

-- Invoker wrapper retains RLS and existing finance.invoices.manage checks.
create or replace function public.remember_finance_supplier_product_conversion(
 p_company_id uuid,p_supplier_id uuid,p_product_key text,p_supplier_product_code text,
 p_ean text,p_description text,p_description_normalized text,p_input_id uuid,
 p_source_unit text,p_input_unit text,p_factor numeric
) returns uuid language plpgsql security invoker set search_path='' as $$
declare v_id uuid;
begin
 if auth.uid() is null or not public.has_company_permission(p_company_id,'finance.invoices.manage') then
   raise exception 'Sem permissão para memorizar conversões.';
 end if;
 if p_factor is null or not (p_factor>0 and p_factor<1000000000) then raise exception 'Fator de conversão inválido.';end if;
 if nullif(trim(p_source_unit),'') is null or nullif(trim(p_input_unit),'') is null then raise exception 'Informe as duas unidades da conversão.';end if;
 v_id:=public.remember_finance_supplier_product_mapping(p_company_id,p_supplier_id,p_product_key,p_supplier_product_code,p_ean,p_description,p_description_normalized,p_input_id);
 update public.finance_supplier_product_mappings set source_unit_snapshot=trim(p_source_unit),input_unit_snapshot=trim(p_input_unit),input_conversion_factor=p_factor,updated_at=now()
 where id=v_id and company_id=p_company_id and supplier_id=p_supplier_id;
 if not found then raise exception 'Associação não acessível nesta empresa.';end if;
 return v_id;
end;$$;
revoke all on function public.remember_finance_supplier_product_conversion(uuid,uuid,text,text,text,text,text,uuid,text,text,numeric) from public,anon;
grant execute on function public.remember_finance_supplier_product_conversion(uuid,uuid,text,text,text,text,text,uuid,text,text,numeric) to authenticated;

CREATE OR REPLACE FUNCTION public.recompute_finance_electronic_invoice_three_way_match(p_invoice_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_invoice public.finance_electronic_invoices%rowtype;
  v_order public.procurement_purchase_orders%rowtype;
  v_receipt public.procurement_material_receipts%rowtype;
  v_item public.finance_electronic_invoice_items%rowtype;
  v_order_item public.procurement_purchase_order_items%rowtype;
  v_receipt_item public.procurement_material_receipt_items%rowtype;
  v_quantity_tolerance numeric(18,6):=0.0001;
  v_price_absolute_tolerance numeric(18,6):=0.01;
  v_price_percent_tolerance numeric(12,8):=0.001;
  v_require_order boolean:=true;
  v_require_receipt boolean:=true;
  v_previous_order_qty numeric(18,6);
  v_previous_receipt_qty numeric(18,6);
  v_order_capacity numeric(18,6);
  v_receipt_capacity numeric(18,6);
  v_invoiceable numeric(18,6);
  v_price_difference numeric(18,6);
  v_price_limit numeric(18,6);
  v_quantity numeric;
  v_price numeric;
  v_input_unit text;
  v_unit_xml text;
  v_unit_order text;
  v_unit_receipt text;
  v_item_status text;
  v_snapshot jsonb;
  v_result text;
begin
  perform pg_advisory_xact_lock(hashtext(p_invoice_id::text||':three-way-match'));

  select * into v_invoice
  from public.finance_electronic_invoices
  where id=p_invoice_id
  for update;
  if v_invoice.id is null then raise exception 'NF-e não encontrada.'; end if;

  select
    s.quantity_tolerance,s.price_absolute_tolerance,s.price_percent_tolerance,
    s.require_order,s.require_receipt
  into
    v_quantity_tolerance,v_price_absolute_tolerance,v_price_percent_tolerance,
    v_require_order,v_require_receipt
  from public.finance_three_way_match_settings s
  where s.company_id=v_invoice.company_id
    and (s.project_id=v_invoice.project_id or s.project_id is null)
  order by (s.project_id=v_invoice.project_id) desc,s.updated_at desc
  limit 1;

  v_quantity_tolerance:=coalesce(v_quantity_tolerance,0.0001);
  v_price_absolute_tolerance:=coalesce(v_price_absolute_tolerance,0.01);
  v_price_percent_tolerance:=coalesce(v_price_percent_tolerance,0.001);
  v_require_order:=coalesce(v_require_order,true);
  v_require_receipt:=coalesce(v_require_receipt,true);

  -- Remove o resultado automático anterior, preservando resoluções e dispensas para auditoria.
  delete from public.finance_electronic_invoice_divergences
  where invoice_id=p_invoice_id and status='open' and rule_key like '3way:%';

  -- Remove comparações legadas que tratavam uma NF-e parcial como se fosse o pedido inteiro.
  delete from public.finance_electronic_invoice_divergences
  where invoice_id=p_invoice_id and status='open' and rule_key is null
    and title in(
      'Quantidade diferente do pedido',
      'Preço unitário diferente do pedido',
      'Valor da NF-e diferente do pedido'
    );

  if v_invoice.order_id is not null then
    select * into v_order from public.procurement_purchase_orders
    where id=v_invoice.order_id and company_id=v_invoice.company_id and project_id=v_invoice.project_id;
  end if;
  if v_invoice.receipt_id is not null then
    select * into v_receipt from public.procurement_material_receipts
    where id=v_invoice.receipt_id and company_id=v_invoice.company_id and project_id=v_invoice.project_id;
  end if;

  if v_require_order and v_order.id is null then
    perform public.finance_register_three_way_divergence(
      p_invoice_id,null,'3way:header:order_missing','order','critical',
      'NF-e sem Pedido de Compra',
      'Vincule a NF-e a um Pedido de Compra emitido antes de aprová-la.',
      'Pedido de Compra vinculado',coalesce(v_invoice.order_id::text,'Sem vínculo'),
      jsonb_build_object('order_id',v_invoice.order_id)
    );
  end if;

  if v_require_receipt and v_receipt.id is null then
    perform public.finance_register_three_way_divergence(
      p_invoice_id,null,'3way:header:receipt_missing','receipt','critical',
      'NF-e sem recebimento aprovado',
      'Vincule a NF-e a um recebimento físico aprovado antes de aprová-la.',
      'Recebimento aprovado vinculado',coalesce(v_invoice.receipt_id::text,'Sem vínculo'),
      jsonb_build_object('receipt_id',v_invoice.receipt_id)
    );
  end if;

  if v_order.id is not null and v_order.supplier_id<>v_invoice.supplier_id then
    perform public.finance_register_three_way_divergence(
      p_invoice_id,null,'3way:header:order_supplier','supplier','critical',
      'Fornecedor da NF-e diferente do Pedido',
      'O fornecedor vinculado à nota não é o mesmo fornecedor do Pedido de Compra.',
      v_order.supplier_id::text,v_invoice.supplier_id::text,
      jsonb_build_object('order_supplier_id',v_order.supplier_id,'invoice_supplier_id',v_invoice.supplier_id)
    );
  end if;

  if v_receipt.id is not null and v_receipt.supplier_id<>v_invoice.supplier_id then
    perform public.finance_register_three_way_divergence(
      p_invoice_id,null,'3way:header:receipt_supplier','supplier','critical',
      'Fornecedor da NF-e diferente do recebimento',
      'O fornecedor vinculado à nota não é o mesmo fornecedor do recebimento.',
      v_receipt.supplier_id::text,v_invoice.supplier_id::text,
      jsonb_build_object('receipt_supplier_id',v_receipt.supplier_id,'invoice_supplier_id',v_invoice.supplier_id)
    );
  end if;

  if v_order.id is not null and v_receipt.id is not null and v_receipt.order_id<>v_order.id then
    perform public.finance_register_three_way_divergence(
      p_invoice_id,null,'3way:header:receipt_order','receipt','critical',
      'Recebimento pertence a outro Pedido',
      'O recebimento selecionado não pertence ao Pedido de Compra vinculado à NF-e.',
      v_order.id::text,v_receipt.order_id::text,
      jsonb_build_object('invoice_order_id',v_order.id,'receipt_order_id',v_receipt.order_id)
    );
  end if;

  for v_item in
    select * from public.finance_electronic_invoice_items
    where invoice_id=p_invoice_id
    order by line_number
  loop
    v_order_item:=null;
    v_receipt_item:=null;
    v_item_status:='matched';
    v_quantity:=v_item.input_quantity;
    v_price:=v_item.input_unit_price;

    if v_item.order_item_id is not null and v_order.id is not null then
      select * into v_order_item from public.procurement_purchase_order_items
      where id=v_item.order_item_id and order_id=v_order.id
        and company_id=v_invoice.company_id and project_id=v_invoice.project_id;
    end if;
    if v_item.receipt_item_id is not null and v_receipt.id is not null then
      select * into v_receipt_item from public.procurement_material_receipt_items
      where id=v_item.receipt_item_id and receipt_id=v_receipt.id
        and company_id=v_invoice.company_id and project_id=v_invoice.project_id;
    end if;

    if v_order_item.id is null then
      v_item_status:='blocked';
      perform public.finance_register_three_way_divergence(
        p_invoice_id,v_item.id,'3way:item:'||v_item.id||':order_item_missing','order','critical',
        'Item da NF-e sem item do Pedido',
        'Associe esta linha do XML ao item correspondente do Pedido de Compra.',
        'Item do Pedido vinculado',coalesce(v_item.order_item_id::text,'Sem vínculo'),
        jsonb_build_object('invoice_item_id',v_item.id,'order_item_id',v_item.order_item_id)
      );
    end if;

    if v_receipt_item.id is null then
      v_item_status:='blocked';
      perform public.finance_register_three_way_divergence(
        p_invoice_id,v_item.id,'3way:item:'||v_item.id||':receipt_item_missing','receipt','critical',
        'Item da NF-e sem item recebido',
        'Associe esta linha do XML ao item efetivamente aceito no recebimento.',
        'Item de recebimento vinculado',coalesce(v_item.receipt_item_id::text,'Sem vínculo'),
        jsonb_build_object('invoice_item_id',v_item.id,'receipt_item_id',v_item.receipt_item_id)
      );
    end if;

    if v_order_item.id is null or v_receipt_item.id is null then
      update public.finance_electronic_invoice_items set
        three_way_status=v_item_status,
        receipt_quantity=case when v_receipt_item.id is null then null else v_receipt_item.accepted_quantity end,
        receipt_unit_cost=case when v_receipt_item.id is null then null else v_receipt_item.unit_cost end,
        previously_invoiced_quantity=0,
        invoiceable_quantity=0,
        quantity_variance=v_quantity,
        updated_at=now()
      where id=v_item.id;
      continue;
    end if;

    if v_receipt_item.order_item_id<>v_order_item.id then
      v_item_status:='blocked';
      perform public.finance_register_three_way_divergence(
        p_invoice_id,v_item.id,'3way:item:'||v_item.id||':receipt_order_item','receipt','critical',
        'Item recebido pertence a outro item do Pedido',
        'O item de recebimento e o item do Pedido selecionados não representam a mesma compra.',
        v_order_item.id::text,v_receipt_item.order_item_id::text,
        jsonb_build_object('order_item_id',v_order_item.id,'receipt_order_item_id',v_receipt_item.order_item_id)
      );
    end if;

    if v_item.input_id is distinct from v_order_item.input_id
       or v_item.input_id is distinct from v_receipt_item.input_id then
      v_item_status:='blocked';
      perform public.finance_register_three_way_divergence(
        p_invoice_id,v_item.id,'3way:item:'||v_item.id||':input','item_mapping','high',
        'Insumo divergente entre Pedido, recebimento e NF-e',
        'Os três documentos precisam apontar para o mesmo insumo do Elos OS.',
        coalesce(v_order_item.input_id::text,'Sem insumo'),coalesce(v_item.input_id::text,'Sem insumo'),
        jsonb_build_object('order_input_id',v_order_item.input_id,'receipt_input_id',v_receipt_item.input_id,'invoice_input_id',v_item.input_id)
      );
    end if;

    v_unit_xml:=public.finance_invoice_conversion_unit(coalesce(v_item.input_unit_snapshot,v_item.unit_snapshot));
    if v_item.input_unit_snapshot is not null then
      select unit into v_input_unit from public.engineering_inputs where id=v_item.input_id and company_id=v_invoice.company_id;
      if v_input_unit is null or public.finance_invoice_conversion_unit(v_input_unit)<>v_unit_xml then
        v_item_status:='blocked';
        perform public.finance_register_three_way_divergence(p_invoice_id,v_item.id,'3way:item:'||v_item.id||':conversion_target','item_mapping','critical',
          'Unidade do insumo mudou após a conversão','Revise a unidade de destino antes de aprovar a nota.',v_item.input_unit_snapshot,coalesce(v_input_unit,'Sem insumo'),jsonb_build_object('factor',v_item.input_conversion_factor));
      end if;
    end if;
    v_unit_order:=public.finance_invoice_conversion_unit(v_order_item.unit_snapshot);
    v_unit_receipt:=public.finance_invoice_conversion_unit(v_receipt_item.unit_snapshot);
    if v_unit_xml='' or v_unit_order='' or v_unit_receipt=''
       or v_unit_xml<>v_unit_order or v_unit_xml<>v_unit_receipt then
      v_item_status:='blocked';
      perform public.finance_register_three_way_divergence(
        p_invoice_id,v_item.id,'3way:item:'||v_item.id||':unit','item_mapping','high',
        'Unidade divergente entre os documentos',
        'A conversão de unidade precisa ser tratada antes da aprovação da NF-e.',
        concat_ws(' / ',nullif(v_order_item.unit_snapshot,''),nullif(v_receipt_item.unit_snapshot,'')),
        coalesce(v_item.unit_snapshot,'Não informada'),
        jsonb_build_object('order_unit',v_order_item.unit_snapshot,'receipt_unit',v_receipt_item.unit_snapshot,'invoice_unit',v_item.unit_snapshot)
      );
    end if;

    select coalesce(sum(ii.input_quantity),0) into v_previous_order_qty
    from public.finance_electronic_invoice_items ii
    join public.finance_electronic_invoices i on i.id=ii.invoice_id
    where ii.order_item_id=v_order_item.id
      and i.id<>p_invoice_id
      and ii.company_id=v_invoice.company_id and ii.project_id=v_invoice.project_id
      and i.status in('review','approved');

    select coalesce(sum(ii.input_quantity),0) into v_previous_receipt_qty
    from public.finance_electronic_invoice_items ii
    join public.finance_electronic_invoices i on i.id=ii.invoice_id
    where ii.receipt_item_id=v_receipt_item.id
      and i.id<>p_invoice_id
      and ii.company_id=v_invoice.company_id and ii.project_id=v_invoice.project_id
      and i.status in('review','approved');

    v_order_capacity:=greatest(0,
      coalesce(v_order_item.ordered_quantity,0)-coalesce(v_order_item.cancelled_quantity,0)-v_previous_order_qty
    );
    v_receipt_capacity:=greatest(0,
      coalesce(v_receipt_item.accepted_quantity,0)-v_previous_receipt_qty
    );
    v_invoiceable:=least(v_order_capacity,v_receipt_capacity);

    if v_quantity>v_order_capacity+v_quantity_tolerance then
      v_item_status:='blocked';
      v_snapshot:=jsonb_build_object(
        'ordered_quantity',v_order_item.ordered_quantity,
        'cancelled_quantity',v_order_item.cancelled_quantity,
        'previously_invoiced',v_previous_order_qty,
        'available',v_order_capacity,
        'invoice_quantity',v_quantity,
        'xml_quantity',v_item.quantity,'xml_unit',v_item.unit_snapshot,'conversion_factor',v_item.input_conversion_factor,'input_unit',v_item.input_unit_snapshot
      );
      perform public.finance_register_three_way_divergence(
        p_invoice_id,v_item.id,'3way:item:'||v_item.id||':order_capacity','quantity','critical',
        'Quantidade faturada excede o saldo do Pedido',
        'A NF-e atual, somada às outras notas, ultrapassa a quantidade ainda disponível no Pedido.',
        v_order_capacity::text,v_quantity::text,v_snapshot
      );
    end if;

    if v_quantity>v_receipt_capacity+v_quantity_tolerance then
      v_item_status:='blocked';
      v_snapshot:=jsonb_build_object(
        'accepted_quantity',v_receipt_item.accepted_quantity,
        'previously_invoiced',v_previous_receipt_qty,
        'available',v_receipt_capacity,
        'invoice_quantity',v_quantity,
        'xml_quantity',v_item.quantity,'xml_unit',v_item.unit_snapshot,'conversion_factor',v_item.input_conversion_factor,'input_unit',v_item.input_unit_snapshot
      );
      perform public.finance_register_three_way_divergence(
        p_invoice_id,v_item.id,'3way:item:'||v_item.id||':receipt_capacity','quantity','critical',
        'Quantidade faturada excede o material aceito',
        'A NF-e atual, somada às outras notas, ultrapassa a quantidade aceita neste recebimento.',
        v_receipt_capacity::text,v_quantity::text,v_snapshot
      );
    end if;

    v_price_difference:=v_price-v_order_item.unit_price;
    v_price_limit:=greatest(v_price_absolute_tolerance,abs(v_order_item.unit_price)*v_price_percent_tolerance);
    if abs(v_price_difference)>v_price_limit then
      v_item_status:='blocked';
      perform public.finance_register_three_way_divergence(
        p_invoice_id,v_item.id,'3way:item:'||v_item.id||':order_price','price','high',
        'Preço unitário diferente do Pedido',
        'O preço unitário da NF-e está fora da tolerância definida para a obra.',
        v_order_item.unit_price::text,v_price::text,
        jsonb_build_object('order_price',v_order_item.unit_price,'invoice_price',v_price,'xml_price',v_item.unit_price,'conversion_factor',v_item.input_conversion_factor,'allowed_difference',v_price_limit)
      );
    end if;

    if abs(v_price-v_receipt_item.unit_cost)>v_price_limit then
      v_item_status:='blocked';
      perform public.finance_register_three_way_divergence(
        p_invoice_id,v_item.id,'3way:item:'||v_item.id||':receipt_price','price','high',
        'Preço unitário diferente do recebimento',
        'O preço da NF-e não coincide com o custo unitário conferido no recebimento.',
        v_receipt_item.unit_cost::text,v_price::text,
        jsonb_build_object('receipt_unit_cost',v_receipt_item.unit_cost,'invoice_price',v_price,'xml_price',v_item.unit_price,'conversion_factor',v_item.input_conversion_factor,'allowed_difference',v_price_limit)
      );
    end if;

    update public.finance_electronic_invoice_items set
      order_quantity=coalesce(v_order_item.ordered_quantity,0)-coalesce(v_order_item.cancelled_quantity,0),
      order_unit_price=v_order_item.unit_price,
      receipt_quantity=v_receipt_item.accepted_quantity,
      receipt_unit_cost=v_receipt_item.unit_cost,
      previously_invoiced_quantity=greatest(v_previous_order_qty,v_previous_receipt_qty),
      invoiceable_quantity=v_invoiceable,
      quantity_variance=v_quantity-v_invoiceable,
      unit_price_variance=v_price-v_order_item.unit_price,
      three_way_status=v_item_status,
      mapping_status=case when v_item_status='blocked' then 'divergent' else 'matched' end,
      updated_at=now()
    where id=v_item.id;
  end loop;

  update public.finance_electronic_invoices set three_way_checked_at=now(),updated_at=now()
  where id=p_invoice_id;
  perform public.refresh_finance_electronic_invoice(p_invoice_id);
  select three_way_status into v_result from public.finance_electronic_invoices where id=p_invoice_id;

  insert into public.finance_electronic_invoice_audit(
    company_id,project_id,invoice_id,action,details,changed_by
  ) values(
    v_invoice.company_id,v_invoice.project_id,p_invoice_id,'three_way_recomputed',
    jsonb_build_object(
      'status',v_result,
      'open_divergences',(select count(*) from public.finance_electronic_invoice_divergences where invoice_id=p_invoice_id and status='open' and rule_key like '3way:%'),
      'checked_at',now()
    ),auth.uid()
  );
  return v_result;
end;
$function$;
