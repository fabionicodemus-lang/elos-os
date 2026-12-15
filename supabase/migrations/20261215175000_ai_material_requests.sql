-- Solicitação de materiais no chat. A aprovação continua no módulo Obra.
begin;

-- Mesmo cadastro de serviços que a tela de solicitações. Um serviço ativo do
-- orçamento base pode ter composição sem ter um levantamento individual.
do $$
declare definition text;
begin
  definition := pg_get_functiondef('public.save_execution_material_request(uuid,uuid,uuid,uuid,date,text,jsonb)'::regprocedure);
  if position('bi.service_id=service.id' in definition)>0 then return; end if;
  if position('not budget_has_services' in definition)=0 then raise exception 'Revisar validação de serviços da solicitação.'; end if;
  execute replace(definition,'not budget_has_services',$patch$not budget_has_services
        or exists (
          select 1 from public.engineering_budget_items bi
          join public.engineering_budgets b on b.id=bi.budget_id
          where bi.company_id=p_company_id and bi.project_id=p_project_id and bi.budget_id=p_budget_id
            and b.company_id=p_company_id and b.project_id=p_project_id and b.is_base and b.status='approved'
            and bi.service_id=service.id and bi.status='active'
        )$patch$);
end $$;

do $$ declare c record; definition text; begin
  for c in select conname,pg_get_constraintdef(oid) def from pg_constraint
    where conrelid='public.ai_action_proposals'::regclass and contype='c'
      and pg_get_constraintdef(oid) like '%procurement_supplier_offer%'
      and pg_get_constraintdef(oid) not like '%execution_material_request%' loop
    execute format('alter table public.ai_action_proposals drop constraint %I',c.conname);
    execute format('alter table public.ai_action_proposals add constraint %I check ((%s) or action_type=''execution_material_request'')',
      c.conname,substring(c.def from 8 for length(c.def)-8));
  end loop;
  definition:=pg_get_functiondef('public.ai_action_required_permission(text)'::regprocedure);
  if position('execution_material_request' in definition)=0 then
    if position('select case p_action_type' in definition)=0 then raise exception 'Registro de ações mudou.'; end if;
    execute replace(definition,'select case p_action_type','select case p_action_type when ''execution_material_request'' then ''execution.material_requests.manage''');
  end if;
end $$;

create unique index if not exists ai_material_one_per_turn on public.ai_action_proposals(company_id,created_by,turn_id)
  where action_type='execution_material_request';

create or replace function public.ai_material_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if new.action_type='execution_material_request' then
    if tg_op='UPDATE' then
      if new.status='executing' then raise exception 'Use o fluxo de solicitação de materiais.'; end if;
      return new;
    end if;
    if new.status<>'pending_review' or new.result is not null or new.reviewed_payload is not null
      or new.executed_by is not null or new.reviewed_by is not null or new.preview<>new.payload
      or new.persona not in ('engenharia','diretoria') or not exists(
        select 1 from public.projects where id=new.project_id and company_id=new.company_id and status<>'archived'
      ) then raise exception 'Prévia de materiais inválida.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists ai_material_guard on public.ai_action_proposals;
create trigger ai_material_guard before insert or update on public.ai_action_proposals for each row execute function public.ai_material_guard();

create or replace function public.ai_submit_material_request(p_proposal uuid,p_company uuid,p_project uuid,p_review jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  draft public.ai_action_proposals%rowtype;
  item jsonb; items jsonb:='[]'; service_id_selected uuid; service_code text; input_key uuid;
  budget uuid; needed date; qty numeric; label text; u text; idx integer:=0;
  saved_request uuid; receipt jsonb; new_count integer:=0;
begin
  if auth.uid() is null or public.has_company_permission(p_company,'ai.assistant.use') is not true
    or public.has_company_permission(p_company,'execution.material_requests.manage') is not true
    then raise exception 'Sem permissão para solicitar materiais.'; end if;
  select * into draft from public.ai_action_proposals where id=p_proposal and company_id=p_company
    and project_id=p_project and created_by=auth.uid() and action_type='execution_material_request' for update;
  if not found then raise exception 'Confira a obra ativa e o autor da solicitação.'; end if;
  if draft.status='executed' then return draft.result; end if;
  if draft.status<>'pending_review' or draft.expires_at<=now() then raise exception 'Prévia expirada ou descartada.'; end if;
  needed:=(p_review->>'neededDate')::date;
  if needed is null or needed<(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Confira a data de necessidade.'; end if;
  budget:=(draft.payload->>'budgetId')::uuid;
  perform 1 from public.engineering_budgets where id=budget and company_id=p_company and project_id=p_project
    and status='approved' and is_base for share;
  if not found then raise exception 'O orçamento base aprovado mudou. Refaça a solicitação.'; end if;
  if jsonb_typeof(draft.payload->'items') is distinct from 'array' or jsonb_array_length(draft.payload->'items') not between 1 and 100
    or jsonb_array_length(p_review->'services') is distinct from jsonb_array_length(draft.payload->'items')
    then raise exception 'Confira os materiais da solicitação.'; end if;

  for item in select value from jsonb_array_elements(draft.payload->'items') loop
    service_id_selected:=(p_review->'services'->>idx)::uuid;
    idx:=idx+1;
    qty:=(item->>'quantity')::numeric;
    label:=trim(item->>'description'); u:=trim(item->>'unit');
    if qty is null or qty<=0 or qty>=1e12 or round(qty,6)<>qty or coalesce(label,'')='' or coalesce(u,'')=''
      then raise exception 'Material, unidade ou quantidade inválida.'; end if;
    select s.code into service_code from public.engineering_services s
      join public.engineering_budget_items bi on bi.service_id=s.id
      where s.id=service_id_selected and s.company_id=p_company and s.status='active'
        and bi.company_id=p_company and bi.project_id=p_project and bi.budget_id=budget and bi.status='active'
        and (item->'choices') ? s.id::text
        and exists(select 1 from jsonb_array_elements(draft.payload->'centers') x
          where x->>'id'=s.id::text and x->>'code'=s.code and x->>'description'=s.description)
      limit 1 for share of s,bi;
    if not found then raise exception 'Confira o serviço do orçamento para %.', label; end if;

    input_key:=(item->>'inputId')::uuid;
    if input_key is null then
      if (p_review->>'createInputs') is distinct from 'true' or public.has_company_permission(p_company,'inputs.manage') is not true
        then raise exception 'Confirme os novos insumos com permissão de cadastro.'; end if;
      -- Serialize new catalog entries for this company, even across projects.
      perform pg_advisory_xact_lock(hashtextextended('ai-inputs/'||p_company::text,0));
      select id into input_key from public.engineering_inputs where company_id=p_company
        and lower(trim(description))=lower(label) and lower(trim(unit))=lower(u) and status='active' and category='material'
        order by id limit 1 for share;
      if not found then
        insert into public.engineering_inputs(company_id,code,description,unit,category,source_system,source_id,status,created_by)
          values(p_company,'MAT-IA-'||upper(left(md5(lower(label)||'/'||lower(u)),12)),label,u,'material','elos_os',
            'ai_'||draft.id::text||'_'||idx::text,'active',auth.uid()) returning id into input_key;
        new_count:=new_count+1;
      end if;
    else
      perform 1 from public.engineering_inputs where id=input_key and company_id=p_company and status='active'
        and category in ('material','equipment','freight','other') and description=label and unit=u and code=item->>'code' for share;
      if not found then raise exception 'O cadastro de % mudou. Refaça a solicitação.',label; end if;
    end if;
    items:=items||jsonb_build_array(jsonb_build_object('input_id',input_key,'quantity',qty,
      'cost_center_service_id',service_id_selected,'cost_center_code',service_code,'notes',item->>'notes'));
  end loop;

  if p_review->>'automatic'='true' then
    perform pg_advisory_xact_lock(hashtextextended('ai-sm/'||p_project::text||auth.uid()::text,0));
    if exists (
      select 1 from public.ai_action_proposals previous
      where previous.company_id=p_company and previous.project_id=p_project and previous.created_by=auth.uid()
        and previous.action_type='execution_material_request' and previous.status='executed'
        and previous.executed_at>now()-interval '10 minutes' and previous.result->>'neededDate'=needed::text
        and previous.reviewed_payload->'items'=items
    ) then raise exception 'Solicitação idêntica enviada há poucos minutos. Confira a lista antes de repetir.'; end if;
  end if;
  saved_request:=public.save_execution_material_request(p_company,p_project,null,budget,needed,draft.payload->>'notes',items);
  select jsonb_build_object('requestId',id,'number',request_number,'status',status,'newInputs',new_count,
    'services',p_review->'services','neededDate',needed) into receipt
    from public.execution_material_requests where id=saved_request and company_id=p_company and project_id=p_project and status='requested';
  if receipt is null then raise exception 'Falha ao registrar solicitação pendente.'; end if;
  update public.ai_action_proposals set status='executed',reviewed_by=auth.uid(),reviewed_at=now(),
    reviewed_payload=p_review||jsonb_build_object('items',items),executed_by=auth.uid(),executed_at=now(),result=receipt where id=draft.id;
  return receipt;
end $$;
revoke all on function public.ai_submit_material_request(uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function public.ai_submit_material_request(uuid,uuid,uuid,jsonb) to authenticated;
commit;
