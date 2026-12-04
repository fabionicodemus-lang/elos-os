begin;
-- Native module forms keep the extracted document immutable and record the reviewed values.
alter table public.ai_action_proposals add column if not exists reviewed_payload jsonb;
do $$ declare c record; definition text; begin
 for c in select conname,pg_get_constraintdef(oid) def from pg_constraint where conrelid='public.ai_action_proposals'::regclass and contype='c' and pg_get_constraintdef(oid) like '%action_type%' and pg_get_constraintdef(oid) not like '%commercial_sale_create%' loop
  execute format('alter table public.ai_action_proposals drop constraint %I',c.conname);
  execute format('alter table public.ai_action_proposals add constraint %I check ((%s) or action_type=''commercial_sale_create'')',c.conname,substring(c.def from 8 for length(c.def)-8));
 end loop;
 definition:=pg_get_functiondef('public.ai_action_required_permission(text)'::regprocedure);
 if position('commercial_sale_create' in definition)=0 then
  if position('select case p_action_type' in definition)=0 then raise exception 'Registro de ações mudou.'; end if;
  execute replace(definition,'select case p_action_type','select case p_action_type when ''commercial_sale_create'' then ''sales.manage''');
 end if;
end $$;

create or replace function public.ai_native_proposal_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.action_type in ('commercial_sale_create','execution_contract_measurement') then
  if new.project_id is null or not exists(select 1 from public.projects where id=new.project_id and company_id=new.company_id) then raise exception 'Empreendimento inválido para o documento.'; end if;
  if tg_op='INSERT' and (new.status<>'pending_review' or new.result is not null or new.reviewed_payload is not null or new.reviewed_by is not null or new.executed_by is not null or new.executed_at is not null) then raise exception 'O documento precisa começar aguardando revisão.'; end if;
 end if;return new;
end $$;
drop trigger if exists ai_native_proposal_guard on public.ai_action_proposals;
create trigger ai_native_proposal_guard before insert or update on public.ai_action_proposals for each row execute function public.ai_native_proposal_guard();

create or replace function public.ai_save_native_measurement(p_company uuid,p_proposal uuid,p_reviewed jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare proposal public.ai_action_proposals; v_id uuid; v_result jsonb;
begin
 if auth.uid() is null or not public.has_company_permission(p_company,'ai.assistant.use') or not public.has_company_permission(p_company,'execution.measurements.manage') then raise exception 'Sem permissão para salvar a medição.'; end if;
 select * into proposal from public.ai_action_proposals where company_id=p_company and id=p_proposal and action_type='execution_contract_measurement' for update;
 if proposal.id is null then raise exception 'Preparação não encontrada.'; end if;
 if proposal.status='executed' then return proposal.result; end if;
 if proposal.status<>'pending_review' or proposal.expires_at<=now() then raise exception 'Preparação expirada ou encerrada.'; end if;
 if p_reviewed is null or jsonb_typeof(p_reviewed)<>'object' or octet_length(p_reviewed::text)>250000 then raise exception 'Dados inválidos.'; end if;
 select public.save_execution_contract_measurement(p_company,proposal.project_id,null,(p_reviewed->>'contractId')::uuid,(p_reviewed->>'periodStart')::date,(p_reviewed->>'periodEnd')::date,
 coalesce((p_reviewed->>'taxWithholding')::numeric,0),coalesce((p_reviewed->>'advanceDeduction')::numeric,0),coalesce((p_reviewed->>'otherDiscount')::numeric,0),p_reviewed->>'notes',p_reviewed->>'contractorNotes',p_reviewed->'items',false) into v_id;
 v_result:=jsonb_build_object('measurement_id',v_id,'project_id',proposal.project_id,'href','/execucao/medicoes-contratos?proposta_ia='||proposal.id);
 update public.ai_action_proposals set reviewed_payload=p_reviewed,status='executed',reviewed_by=auth.uid(),reviewed_at=now(),executed_by=auth.uid(),executed_at=now(),result=v_result,updated_at=now() where id=proposal.id;
 return v_result;
end $$;

create or replace function public.commercial_save_feasibility_draft(p_company uuid,p_study uuid,p_data jsonb,p_expected timestamptz,p_entity uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.commercial_feasibility_studies; fields jsonb; k text; cols text; vals text; assignments text; v_id uuid;
 allowed text[]:=ARRAY['tax_regime','project_type','name','code','city','state','construction_start_date','construction_duration_months','apartment_cost_m2','design_cost_m2','land_cash_amount','iptu_amount','onerous_grant_amount','other_land_amount','commission_pct','tax_rate_pct','marketing_amount','central_office_amount','financial_cost_amount','contingency_pct','preconstruction_months','sales_start_offset_months','sales_velocity_units_month','entry_pct','during_construction_pct','keys_pct','post_keys_pct','post_keys_months','discount_rate_annual_pct','vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value','cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value','notes'];
begin
 if auth.uid() is null or not public.has_company_permission(p_company,'commercial.incorporation.manage') then raise exception 'Sem permissão para salvar estudo.'; end if;
 if p_entity is not null and not exists(select 1 from public.legal_entities where id=p_entity and company_id=p_company) then raise exception 'Incorporadora/SPE inválida.'; end if;
 if p_data is null or octet_length(p_data::text)>250000 or jsonb_typeof(p_data->'study') is distinct from 'object' or nullif(trim(p_data->'study'->>'name'),'') is null then raise exception 'Informe o nome do estudo.'; end if;
 fields:=jsonb_strip_nulls(p_data->'study');
 for k in select jsonb_object_keys(fields) loop if not k=any(allowed) then raise exception 'Campo não permitido: %',k; end if;end loop;
 -- Grouped assumptions are saved only when complete; document imports use their dedicated revision RPC.
 if not(fields ?& array['entry_pct','during_construction_pct','keys_pct','post_keys_pct']) then fields:=fields-array['entry_pct','during_construction_pct','keys_pct','post_keys_pct']; end if;
 if not(fields ?& array['vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value']) then fields:=fields-array['vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value']; end if;
 if not(fields ?& array['cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value']) then fields:=fields-array['cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value']; end if;
 if p_study is null then
  select string_agg(format('%I',key),',' order by key),string_agg(format('v.%I',key),',' order by key) into cols,vals from jsonb_each(fields);
  execute format('insert into public.commercial_feasibility_studies(company_id,created_by,legal_entity_id,%s) select $1,$2,$3,%s from jsonb_populate_record(null::public.commercial_feasibility_studies,$4) v returning id',cols,vals) into v_id using p_company,auth.uid(),p_entity,fields;
 else
  select * into s from public.commercial_feasibility_studies where id=p_study and company_id=p_company and deleted_at is null for update;
  if s.id is null or s.status<>'draft' or s.approved_at is not null or s.approved_by is not null or s.converted_project_id is not null then raise exception 'Estudo indisponível para edição.'; end if;
  if p_expected is null or s.updated_at is distinct from p_expected then raise exception 'O estudo foi alterado. Reabra antes de salvar.'; end if;
  if exists(select 1 from public.commercial_feasibility_imports where study_id=s.id) then raise exception 'Revise o documento pelo formulário do estudo.'; end if;
  select string_agg(format('%I=v.%I',key,key),',') into assignments from jsonb_each(fields);
  execute format('update public.commercial_feasibility_studies s set %s,legal_entity_id=$4,updated_at=now() from jsonb_populate_record(null::public.commercial_feasibility_studies,$3) v where s.id=$1 and s.company_id=$2',assignments) using s.id,p_company,fields,p_entity;
  v_id:=s.id;
 end if;
 perform public.ai_sync_feasibility_rows(p_company,v_id,p_data);
 return jsonb_build_object('study_id',v_id);
end $$;

create or replace function public.commercial_create_native_sale(p_company uuid,p_project uuid,p_request uuid,p_proposal uuid,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare proposal public.ai_action_proposals; s public.sales; v_sale uuid; v_client uuid; v_main_client uuid; v_unit uuid; v_main_unit uuid; v_policy uuid;
 r jsonb; cfg jsonb; buyer_ids uuid[]:='{}'; unit_ids uuid[]:='{}'; i integer:=0; total numeric; sale_total numeric; commission numeric; sale_date date; v_result jsonb; identity_key text; role_name text;
begin
 if auth.uid() is null or not public.has_company_permission(p_company,'sales.manage') or not public.has_company_permission(p_company,'receivables.manage') then raise exception 'Sem permissão para cadastrar venda e parcelas.'; end if;
 if p_request is null or p_project is null or not exists(select 1 from public.projects where id=p_project and company_id=p_company) then raise exception 'Empreendimento inválido.'; end if;
 if p_proposal is not null then
  if not public.has_company_permission(p_company,'ai.assistant.use') then raise exception 'Sem permissão para usar o documento.'; end if;
  select * into proposal from public.ai_action_proposals where company_id=p_company and project_id=p_project and id=p_proposal and action_type='commercial_sale_create' for update;
  if proposal.id is null then raise exception 'Preparação não encontrada.'; end if;
  if proposal.status='executed' then return proposal.result; end if;
  if proposal.status<>'pending_review' or proposal.expires_at<=now() then raise exception 'Preparação expirada ou encerrada.'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_company::text||coalesce(p_proposal,p_request)::text,0));
 select * into s from public.sales where company_id=p_company and source_system='manual' and source_id='native:'||coalesce(p_proposal,p_request)::text;
 if s.id is not null then return jsonb_build_object('sale_id',s.id); end if;
 if p_data is null or jsonb_typeof(p_data)<>'object' or octet_length(p_data::text)>500000 then raise exception 'Dados da venda inválidos.'; end if;
 if jsonb_typeof(p_data->'buyers') is distinct from 'array' or jsonb_array_length(p_data->'buyers') not between 1 and 20
 or jsonb_typeof(p_data->'units') is distinct from 'array' or jsonb_array_length(p_data->'units') not between 1 and 30
 or jsonb_typeof(p_data->'installments') is distinct from 'array' or jsonb_array_length(p_data->'installments') not between 1 and 600 then raise exception 'Informe compradores, unidades e todas as parcelas.'; end if;
 sale_total:=(p_data->>'total_amount')::numeric;sale_date:=nullif(p_data->>'sale_date','')::date;commission:=coalesce((p_data->>'commission_pct')::numeric,0);
 if sale_total is null or sale_total<=0 or sale_total>1000000000000 or sale_date is null or commission not between 0 and 100 or nullif(trim(p_data->>'number'),'') is null then raise exception 'Revise número, data, valor da venda e comissão.'; end if;
 select sum(round((value->>'amount')::numeric,2)) into total from jsonb_array_elements(p_data->'installments');
 if total is null or total<>round(sale_total,2) then raise exception 'A soma das parcelas deve corresponder ao valor do contrato.'; end if;
 if exists(select 1 from public.sales where company_id=p_company and project_id=p_project and status='active' and (number=trim(p_data->>'number') or (nullif(trim(p_data->>'contract_number'),'') is not null and contract_number=trim(p_data->>'contract_number')))) then raise exception 'Já existe uma venda ativa com esse número ou contrato. Confira o cadastro existente.'; end if;
 -- Lock all unit claims in a deterministic order before changing clients or financial records.
 for v_unit in select nullif(value->>'unit_id','')::uuid from jsonb_array_elements(p_data->'units') order by 1 loop
  if v_unit is null or v_unit=any(unit_ids) then raise exception 'Selecione unidades distintas.'; end if;
  perform 1 from public.units where id=v_unit and company_id=p_company and project_id=p_project and status='available' for update;
  if not found then raise exception 'Unidade indisponível ou fora do empreendimento.'; end if;
  unit_ids:=array_append(unit_ids,v_unit);
 end loop;
 v_main_unit:=(p_data->'units'->0->>'unit_id')::uuid;
 for r in select value from jsonb_array_elements(p_data->'buyers') loop
  v_client:=nullif(r->>'client_id','')::uuid;
  if coalesce((r->>'create_new')::boolean,false) then
   if v_client is not null or not public.has_company_permission(p_company,'clients.manage') then raise exception 'Sem permissão para cadastrar cliente.'; end if;
   if nullif(trim(r->>'name'),'') is null or r->>'person_type' is null or r->>'person_type' not in ('PF','PJ','OTHER') then raise exception 'Informe nome e tipo de pessoa do novo cliente.'; end if;
   identity_key:=regexp_replace(upper(coalesce(r->>'tax_id','')),'[^A-Z0-9]','','g');
   if identity_key<>'' then
    perform pg_advisory_xact_lock(hashtextextended(p_company::text||identity_key,0));
    if exists(select 1 from public.clients where company_id=p_company and regexp_replace(upper(coalesce(tax_id,'')),'[^A-Z0-9]','','g')=identity_key) then raise exception 'Já existe cliente com esta identificação. Selecione o cadastro existente.'; end if;
   end if;
   insert into public.clients(company_id,name,person_type,tax_id,email,phone,address,city,state,created_by)
   values(p_company,trim(r->>'name'),r->>'person_type',nullif(r->>'tax_id',''),nullif(r->>'email',''),nullif(r->>'phone',''),nullif(r->>'address',''),nullif(r->>'city',''),nullif(r->>'state',''),auth.uid()) returning id into v_client;
  else
   perform 1 from public.clients where id=v_client and company_id=p_company and status='active' for share;
   if not found then raise exception 'Selecione o cliente da construtora ou escolha cadastrar novo.'; end if;
  end if;
  if v_client=any(buyer_ids) then raise exception 'O mesmo participante está repetido.'; end if;
  buyer_ids:=array_append(buyer_ids,v_client);
 end loop;
 v_main_client:=buyer_ids[1];
 insert into public.sales(company_id,project_id,unit_id,client_id,number,contract_number,sale_date,total_amount,commission_pct,commission_amount,broker_name,payment_plan_available,notes,source_system,source_id,created_by)
 values(p_company,p_project,v_main_unit,v_main_client,trim(p_data->>'number'),nullif(trim(p_data->>'contract_number'),''),sale_date,round(sale_total,2),commission,round(sale_total*commission/100,2),nullif(p_data->>'broker_name',''),true,p_data->>'notes','manual','native:'||coalesce(p_proposal,p_request)::text,auth.uid()) returning id into v_sale;
 i:=0;
 for r in select value from jsonb_array_elements(p_data->'buyers') loop
  i:=i+1;role_name:=case when i=1 then 'buyer' else coalesce(nullif(r->>'role',''),'co_buyer') end;
  insert into public.commercial_sale_parties(company_id,project_id,sale_id,client_id,role,ownership_percent,is_primary,joined_at,created_by)
  values(p_company,p_project,v_sale,buyer_ids[i],role_name,(r->>'ownership_percent')::numeric,i=1,sale_date,auth.uid());
 end loop;
 for r in select value from jsonb_array_elements(p_data->'units') loop
  insert into public.commercial_sale_units(company_id,project_id,sale_id,unit_id,is_primary,allocated_amount,source_system,created_by)
  values(p_company,p_project,v_sale,(r->>'unit_id')::uuid,(r->>'unit_id')::uuid=v_main_unit,(r->>'allocated_amount')::numeric,'manual',auth.uid());
  update public.units set status='sold',updated_at=now() where id=(r->>'unit_id')::uuid and company_id=p_company and project_id=p_project;
 end loop;
 cfg:=p_data->'adjustment';
 if cfg->>'mode' is null or cfg->>'mode' not in ('pending','none','phased') then raise exception 'Confira a correção do contrato ou escolha deixar pendente.'; end if;
 if cfg->>'mode'='phased' and (nullif(cfg->>'base_month','') is null or nullif(cfg->>'keys_month','') is null or cfg->>'pre_interval' is null or cfg->>'post_interval' is null or cfg->>'pre_lag' is null or cfg->>'post_lag' is null or cfg->>'start_month' is null or cfg->>'limit_rule' is null or cfg->>'limit_rule' not in ('current_month','due_month') or (nullif(cfg->>'pre_index_id','') is null and nullif(cfg->>'post_index_id','') is null)) then raise exception 'Complete índices, competências, periodicidade e início da correção.'; end if;
 select adjustment_policy_id into v_policy from public.sales where id=v_sale;
 if cfg->>'mode'='pending' then
  insert into public.contract_adjustment_versions(company_id,project_id,sale_id,mode,base_month,reason,created_by)
  values(p_company,p_project,v_sale,'pending',date_trunc('month',sale_date)::date,coalesce(nullif(cfg->>'reason',''),'Condições contratuais pendentes de definição.'),auth.uid()) returning id into v_policy;
  update public.sales set adjustment_policy_id=v_policy where id=v_sale;
 else
  if cfg->>'mode'='none' then cfg:=cfg||jsonb_build_object('base_month',date_trunc('month',sale_date)::date,'limit_rule','current_month');end if;
  cfg:=cfg||jsonb_build_object('reason',coalesce(nullif(cfg->>'reason',''),'Condições conferidas no cadastro da venda.'));
  perform public.save_contract_adjustment(p_company,v_sale,cfg,false,v_policy);
 end if;
 i:=0;
 for r in select value from jsonb_array_elements(p_data->'installments') loop
  i:=i+1;
  if (r->>'amount')::numeric is null or (r->>'amount')::numeric<=0 or nullif(r->>'due_date','') is null or nullif(trim(r->>'description'),'') is null or coalesce((r->>'interest_rate_monthly')::numeric,0)<0 then raise exception 'Revise vencimento, descrição, valor e juros de cada parcela.'; end if;
  insert into public.receivables(company_id,project_id,sale_id,client_id,unit_id,category,description,sequence_number,sequence_total,due_date,amount,interest_rate_monthly,notes,source_system,source_id,created_by)
  values(p_company,p_project,v_sale,v_main_client,v_main_unit,r->>'category',r->>'description',i,jsonb_array_length(p_data->'installments'),(r->>'due_date')::date,round((r->>'amount')::numeric,2),(r->>'interest_rate_monthly')::numeric,r->>'notes','manual','native:'||coalesce(p_proposal,p_request)::text||':'||i,auth.uid());
 end loop;
 v_result:=jsonb_build_object('sale_id',v_sale,'project_id',p_project,'href','/comercial/vendas/'||v_sale);
 if p_proposal is not null then
  update public.ai_action_proposals set reviewed_payload=p_data,status='executed',reviewed_by=auth.uid(),reviewed_at=now(),executed_by=auth.uid(),executed_at=now(),result=v_result,updated_at=now() where id=p_proposal;
 end if;
 return v_result;
end $$;
revoke all on function public.ai_native_proposal_guard(),public.ai_save_native_measurement(uuid,uuid,jsonb),public.commercial_save_feasibility_draft(uuid,uuid,jsonb,timestamptz,uuid),public.commercial_create_native_sale(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.ai_save_native_measurement(uuid,uuid,jsonb),public.commercial_save_feasibility_draft(uuid,uuid,jsonb,timestamptz,uuid),public.commercial_create_native_sale(uuid,uuid,uuid,uuid,jsonb) to authenticated;
-- Editing one member of a complete payment/CUB group must save the whole reviewed
-- group. Unchanged groups still preserve later manual adjustments.
do $$ declare definition text; keys text[]; old_rule text; new_rule text; array_sql text; begin
 definition:=pg_get_functiondef('public.ai_revise_feasibility_import(uuid,uuid,integer,jsonb,timestamptz)'::regprocedure);
 if position('native_complete_group' in definition)=0 then
  foreach keys slice 1 in array array[
   array['entry_pct','during_construction_pct','keys_pct','post_keys_pct'],
   array['vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value',null],
   array['cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value',null]
  ] loop
   keys:=array_remove(keys,null);
   array_sql:='array['||(select string_agg(quote_literal(k),',') from unnest(keys) k)||']';
   old_rule:='if not (fields ?& '||array_sql||') then fields:=fields-'||array_sql||'; end if;';
   new_rule:='/* native_complete_group */ if jsonb_strip_nulls(p_reviewed->''study'') ?& '||array_sql||' and exists(select 1 from unnest('||array_sql||') as native_group(field) where p_reviewed->''study''->native_group.field is distinct from origin.reviewed_payload->''study''->native_group.field) then fields:=fields||(select jsonb_object_agg(key,value) from jsonb_each(p_reviewed->''study'') where key=any('||array_sql||')); else fields:=fields-'||array_sql||'; end if;';
   if position(old_rule in definition)=0 then raise exception 'Revisão do estudo mudou; conferir premissas agrupadas.'; end if;
   definition:=replace(definition,old_rule,new_rule);
  end loop;
  execute definition;
 end if;
end $$;

commit;
