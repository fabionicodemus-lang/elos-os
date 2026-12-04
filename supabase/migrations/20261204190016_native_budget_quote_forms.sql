begin;
-- Preserve existing registrations; add only the construction budget document type.
do $$ declare c record; definition text; begin
 for c in select conname,pg_get_constraintdef(oid) def from pg_constraint where conrelid='public.ai_action_proposals'::regclass and contype='c' and pg_get_constraintdef(oid) like '%action_type%' and pg_get_constraintdef(oid) not like '%engineering_budget_create%' loop
  execute format('alter table public.ai_action_proposals drop constraint %I',c.conname);
  execute format('alter table public.ai_action_proposals add constraint %I check ((%s) or action_type=''engineering_budget_create'')',c.conname,substring(c.def from 8 for length(c.def)-8));
 end loop;
 definition:=pg_get_functiondef('public.ai_action_required_permission(text)'::regprocedure);
 if position('engineering_budget_create' in definition)=0 then
  if position('select case p_action_type' in definition)=0 then raise exception 'Registro de ações mudou.'; end if;
  execute replace(definition,'select case p_action_type','select case p_action_type when ''engineering_budget_create'' then ''budgets.manage''');
 end if;
end $$;
create or replace function public.ai_native_proposal_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.action_type in ('commercial_sale_create','execution_contract_measurement','engineering_budget_create','procurement_supplier_offer') then
  if new.project_id is null or not exists(select 1 from public.projects where id=new.project_id and company_id=new.company_id) then raise exception 'Empreendimento inválido para o documento.'; end if;
  if tg_op='INSERT' and (new.status<>'pending_review' or new.result is not null or new.reviewed_payload is not null or new.reviewed_by is not null or new.executed_by is not null or new.executed_at is not null) then raise exception 'O documento precisa começar aguardando revisão.'; end if;
  if tg_op='UPDATE' and new.action_type in ('engineering_budget_create','procurement_supplier_offer') and new.status='executing' then raise exception 'Abra o formulário do módulo para conferir e salvar os valores.'; end if;
 end if;return new;
end $$;

create or replace function public.engineering_create_native_budget(p_company uuid,p_project uuid,p_request uuid,p_proposal uuid,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare proposal public.ai_action_proposals; v_budget uuid; v_group uuid; v_parent uuid; r jsonb; g jsonb; v_result jsonb; n integer:=0;
 qty numeric; mat numeric; labor numeric; equipment numeric; other_cost numeric; unit_cost numeric; doc_unit numeric; doc_total numeric; has_parts boolean; seen text[]; cursor_code text;
begin
 if auth.uid() is null or public.has_company_permission(p_company,'budgets.manage') is not true then raise exception 'Sem permissão para criar orçamento.'; end if;
 if p_request is null or p_project is null or not exists(select 1 from public.projects where id=p_project and company_id=p_company) then raise exception 'Empreendimento inválido.'; end if;
 if p_proposal is not null then
  if public.has_company_permission(p_company,'ai.assistant.use') is not true then raise exception 'Sem permissão para usar o documento.'; end if;
  select * into proposal from public.ai_action_proposals where company_id=p_company and project_id=p_project and id=p_proposal and action_type='engineering_budget_create' for update;
  if proposal.id is null then raise exception 'Preparação não encontrada.'; end if;
  if proposal.status='executed' then return proposal.result; end if;
  if proposal.status<>'pending_review' or proposal.expires_at<=now() then raise exception 'Preparação expirada ou encerrada.'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_company::text||coalesce(p_proposal,p_request)::text,0));
 select id into v_budget from public.engineering_budgets where company_id=p_company and project_id=p_project and source_system='elos_os' and source_id='native:'||coalesce(p_proposal,p_request)::text;
 if v_budget is not null then return jsonb_build_object('budget_id',v_budget); end if;
 if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>700000 or jsonb_typeof(p_data->'items') is distinct from 'array' or jsonb_array_length(p_data->'items')>2000 or jsonb_typeof(p_data->'groups') is distinct from 'array' or jsonb_array_length(p_data->'groups')>500 then raise exception 'Dados do orçamento inválidos.'; end if;
 if p_proposal is not null and jsonb_array_length(p_data->'items')=0 then raise exception 'Revise os itens extraídos antes de salvar.'; end if;
 if nullif(trim(p_data->>'code'),'') is null or nullif(trim(p_data->>'name'),'') is null or nullif(trim(p_data->>'version'),'') is null then raise exception 'Preencha código, nome e revisão.'; end if;
 if coalesce((p_data->>'area_m2')::numeric,0) not between 0 and 1000000000 or coalesce((p_data->>'bdi_percentage')::numeric,0) not between 0 and 1000 then raise exception 'Área ou BDI inválido.'; end if;
 insert into public.engineering_budgets(company_id,project_id,code,name,version,status,reference_date,area_m2,bdi_percentage,notes,source_system,source_id,created_by,is_base)
 values(p_company,p_project,upper(trim(p_data->>'code')),trim(p_data->>'name'),upper(trim(p_data->>'version')),'draft',nullif(p_data->>'reference_date','')::date,coalesce((p_data->>'area_m2')::numeric,0),coalesce((p_data->>'bdi_percentage')::numeric,0),nullif(p_data->>'notes',''),'elos_os','native:'||coalesce(p_proposal,p_request)::text,auth.uid(),false) returning id into v_budget;
 for g in select value from jsonb_array_elements(p_data->'groups') loop
  if nullif(trim(g->>'code'),'') is null or nullif(trim(g->>'name'),'') is null then raise exception 'Preencha código e nome de cada grupo.'; end if;
  seen:='{}';cursor_code:=g->>'code';
  while nullif(cursor_code,'') is not null loop
   if cursor_code=any(seen) then raise exception 'A hierarquia dos grupos contém um ciclo.'; end if;seen:=array_append(seen,cursor_code);
   select value into r from jsonb_array_elements(p_data->'groups') where value->>'code'=cursor_code;
   if r is null then raise exception 'Grupo superior não encontrado.'; end if;
   cursor_code:=r->>'parent_code';
  end loop;
  n:=n+1;
  insert into public.engineering_budget_groups(company_id,project_id,budget_id,code,name,sort_order,notes,created_by) values(p_company,p_project,v_budget,g->>'code',g->>'name',n,nullif(g->>'notes',''),auth.uid());
 end loop;
 for g in select value from jsonb_array_elements(p_data->'groups') where nullif(value->>'parent_code','') is not null loop
  select id into v_parent from public.engineering_budget_groups where budget_id=v_budget and code=g->>'parent_code';
  update public.engineering_budget_groups set parent_group_id=v_parent where budget_id=v_budget and code=g->>'code';
 end loop;
 n:=0;
 for r in select value from jsonb_array_elements(p_data->'items') loop
  qty:=(r->>'quantity')::numeric;doc_unit:=(r->>'unit_price')::numeric;doc_total:=(r->>'document_total')::numeric;
  mat:=coalesce((r->>'material_unit_cost')::numeric,0);labor:=coalesce((r->>'labor_unit_cost')::numeric,0);equipment:=coalesce((r->>'equipment_unit_cost')::numeric,0);other_cost:=coalesce((r->>'other_unit_cost')::numeric,0);
  has_parts:=r->>'material_unit_cost' is not null or r->>'labor_unit_cost' is not null or r->>'equipment_unit_cost' is not null or r->>'other_unit_cost' is not null;
  if not has_parts then other_cost:=doc_unit; end if;
  unit_cost:=mat+labor+equipment+other_cost;
  if nullif(trim(r->>'description'),'') is null or nullif(trim(r->>'unit'),'') is null or qty is null or qty not between 0 and 1000000000000 or unit_cost is null or mat not between 0 and 1000000000000 or labor not between 0 and 1000000000000 or equipment not between 0 and 1000000000000 or other_cost not between 0 and 1000000000000 or (doc_unit is not null and doc_unit not between 0 and 1000000000000) or (doc_total is not null and doc_total not between 0 and 1000000000000000) then raise exception 'Complete descrição, unidade, quantidade e custos válidos em todos os itens.'; end if;
  if ((doc_unit is not null and abs(doc_unit-unit_cost)>0.01) or (doc_total is not null and abs(doc_total-qty*unit_cost)>0.02)) and coalesce((p_data->>'acceptDifferences')::boolean,false) is not true then raise exception 'Confira as divergências entre os totais e os custos preenchidos.'; end if;
  v_group:=null;
  if nullif(r->>'group_code','') is not null then
   select id into v_group from public.engineering_budget_groups where budget_id=v_budget and code=r->>'group_code';
   if v_group is null then raise exception 'Grupo do serviço não encontrado.'; end if;
  end if;
  n:=n+1;
  insert into public.engineering_budget_items(company_id,project_id,budget_id,group_id,code,description,unit,quantity,material_unit_cost,labor_unit_cost,equipment_unit_cost,other_unit_cost,sort_order,notes,created_by)
  values(p_company,p_project,v_budget,v_group,nullif(r->>'code',''),trim(r->>'description'),trim(r->>'unit'),qty,mat,labor,equipment,other_cost,n,
   nullif(concat_ws(E'\n',nullif(r->>'notes',''),case when not has_parts then 'Custo unitário sem composição no documento, registrado em Outros.' end,case when nullif(r->>'source','') is not null then 'Origem: '||(r->>'source') end,case when doc_total is not null then 'Total informado no documento: '||doc_total::text end),''),auth.uid());
 end loop;
 v_result:=jsonb_build_object('budget_id',v_budget);
 if p_proposal is not null then update public.ai_action_proposals set status='executed',reviewed_payload=p_data,reviewed_by=auth.uid(),reviewed_at=now(),executed_by=auth.uid(),executed_at=now(),result=v_result,last_error=null,updated_at=now() where id=p_proposal; end if;
 return v_result;
end $$;

create or replace function public.ai_save_native_supplier_offer(p_company uuid,p_proposal uuid,p_reviewed jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare proposal public.ai_action_proposals; v_quotation uuid; v_supplier uuid; v_offer uuid; existing public.procurement_material_quotation_offers; r jsonb; k text; value numeric; v_result jsonb; seen uuid[]:='{}'; item_id uuid;
begin
 if auth.uid() is null or public.has_company_permission(p_company,'ai.assistant.use') is not true or public.has_company_permission(p_company,'procurement.quotations.manage') is not true then raise exception 'Sem permissão para registrar proposta.'; end if;
 select * into proposal from public.ai_action_proposals where company_id=p_company and id=p_proposal and action_type='procurement_supplier_offer' for update;
 if proposal.id is null then raise exception 'Preparação não encontrada.'; end if;
 if proposal.status='executed' then return proposal.result; end if;
 if proposal.status<>'pending_review' or proposal.expires_at<=now() then raise exception 'Preparação expirada ou encerrada.'; end if;
 if jsonb_typeof(p_reviewed) is distinct from 'object' or octet_length(p_reviewed::text)>500000 or jsonb_typeof(p_reviewed->'items') is distinct from 'array' or jsonb_array_length(p_reviewed->'items') not between 1 and 1000 then raise exception 'Revise os itens da proposta.'; end if;
 v_quotation:=nullif(p_reviewed->>'quotationId','')::uuid;v_supplier:=nullif(p_reviewed->>'supplierId','')::uuid;
 perform 1 from public.procurement_material_quotations where id=v_quotation and company_id=p_company and project_id=proposal.project_id and status='collecting' for update;
 if not found then raise exception 'Selecione uma cotação em coleta da obra deste documento.'; end if;
 select * into existing from public.procurement_material_quotation_offers where quotation_id=v_quotation and supplier_id=v_supplier;
 if existing.id is not null then
  if coalesce((p_reviewed->>'replaceExisting')::boolean,false) is not true then raise exception 'Confirme a substituição da proposta já registrada.'; end if;
  if existing.updated_at is distinct from nullif(p_reviewed->>'expectedOfferUpdatedAt','')::timestamptz then raise exception 'A proposta foi alterada. Reabra o formulário antes de substituir.'; end if;
 elsif nullif(p_reviewed->>'expectedOfferUpdatedAt','') is not null then raise exception 'A proposta mudou. Reabra o formulário.';
 end if;
 for r in select jsonb_array_elements(p_reviewed->'items') loop
  item_id:=nullif(r->>'quotation_item_id','')::uuid;
  if item_id is null or item_id=any(seen) then raise exception 'Selecione um item diferente para cada linha.'; end if;seen:=array_append(seen,item_id);
  if r->>'quantity_offered' is null or (r->>'quantity_offered')::numeric not between 0.000001 and 1000000000000 or r->>'unit_price' is null then raise exception 'Complete quantidade e preço em cada item.'; end if;
  foreach k in array array['unit_price','discount_percent','tax_percent','freight_amount','other_cost_amount'] loop
   value:=coalesce((r->>k)::numeric,0);
   if value not between 0 and 1000000000000 or (k in ('discount_percent','tax_percent') and value>100) then raise exception 'Preço, desconto, imposto ou frete inválido.'; end if;
  end loop;
  if nullif(r->>'delivery_days','') is not null and (r->>'delivery_days')::integer<0 then raise exception 'Prazo de entrega inválido.'; end if;
 end loop;
 if nullif(p_reviewed->>'deliveryDays','') is not null and (p_reviewed->>'deliveryDays')::integer<0 then raise exception 'Prazo de entrega inválido.'; end if;
 v_offer:=public.save_procurement_material_supplier_offer(p_company,proposal.project_id,v_quotation,v_supplier,nullif(p_reviewed->>'proposalNumber',''),nullif(p_reviewed->>'proposalDate','')::date,nullif(p_reviewed->>'validityDate','')::date,nullif(p_reviewed->>'paymentTerms',''),nullif(p_reviewed->>'deliveryDays','')::integer,nullif(p_reviewed->>'freightTerms',''),nullif(p_reviewed->>'warrantyTerms',''),nullif(p_reviewed->>'notes',''),p_reviewed->'items');
 v_result:=jsonb_build_object('offer_id',v_offer,'quotation_id',v_quotation,'supplier_id',v_supplier);
 update public.ai_action_proposals set status='executed',reviewed_payload=p_reviewed,reviewed_by=auth.uid(),reviewed_at=now(),executed_by=auth.uid(),executed_at=now(),result=v_result,last_error=null,updated_at=now() where id=proposal.id;
 return v_result;
end $$;
revoke all on function public.engineering_create_native_budget(uuid,uuid,uuid,uuid,jsonb),public.ai_save_native_supplier_offer(uuid,uuid,jsonb),public.ai_native_proposal_guard() from public,anon,service_role;
grant execute on function public.engineering_create_native_budget(uuid,uuid,uuid,uuid,jsonb),public.ai_save_native_supplier_offer(uuid,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
