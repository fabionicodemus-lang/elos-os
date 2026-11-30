begin;
-- Unknown values are SQL NULL, not invented prices or zero-cost work.
alter table public.commercial_feasibility_unit_types
 alter quantity drop not null, alter private_area_m2 drop not null,
 alter sale_price_m2 drop not null, alter barter_units drop not null;
alter table public.commercial_feasibility_construction_areas
 alter area_m2 drop not null, alter cost_m2 drop not null;

-- Internal primitive: the public RPCs authorize and lock the scoped study first.
create function public.ai_sync_feasibility_rows(p_company uuid,p_study uuid,p_data jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare r jsonb; idx integer:=0;
begin
 if jsonb_typeof(p_data->'unit_types') is distinct from 'array' or jsonb_typeof(p_data->'construction_areas') is distinct from 'array'
 or jsonb_array_length(p_data->'unit_types')>150 or jsonb_array_length(p_data->'construction_areas')>150 then raise exception 'Listas inválidas; limite de 150 linhas.'; end if;
 delete from public.commercial_feasibility_unit_types where company_id=p_company and study_id=p_study;
 delete from public.commercial_feasibility_construction_areas where company_id=p_company and study_id=p_study;
 for r in select value from jsonb_array_elements(p_data->'unit_types') loop
  if coalesce((r->>'sale_price_unit')::numeric,0)<0 then raise exception 'Preço por unidade inválido.'; end if;
  insert into public.commercial_feasibility_unit_types(company_id,study_id,name,quantity,private_area_m2,sale_price_m2,barter_units,sort_order,notes,created_by)
  values(p_company,p_study,coalesce(nullif(trim(r->>'name'),''),'Tipologia '||(idx+1)),(r->>'quantity')::integer,(r->>'private_area_m2')::numeric,
   coalesce((r->>'sale_price_m2')::numeric,(r->>'sale_price_unit')::numeric/nullif((r->>'private_area_m2')::numeric,0)),
   (r->>'barter_units')::integer,idx,r->>'source',coalesce(auth.uid(),(select created_by from public.commercial_feasibility_studies where id=p_study and company_id=p_company)));idx:=idx+1;
 end loop;
 idx:=0;
 for r in select value from jsonb_array_elements(p_data->'construction_areas') loop
  if coalesce((r->>'total_cost')::numeric,0)<0 then raise exception 'Custo total inválido.'; end if;
  insert into public.commercial_feasibility_construction_areas(company_id,study_id,name,area_m2,cost_m2,sort_order,notes,created_by)
  values(p_company,p_study,coalesce(nullif(trim(r->>'name'),''),'Área '||(idx+1)),(r->>'area_m2')::numeric,
   coalesce((r->>'cost_m2')::numeric,(r->>'total_cost')::numeric/nullif((r->>'area_m2')::numeric,0)),idx,r->>'source',coalesce(auth.uid(),(select created_by from public.commercial_feasibility_studies where id=p_study and company_id=p_company)));idx:=idx+1;
 end loop;
end $$;
revoke all on function public.ai_sync_feasibility_rows(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create or replace function public.ai_confirm_feasibility_import(p_company uuid,p_proposal uuid,p_reviewed jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare proposal public.ai_action_proposals; study_id uuid; r jsonb; fields jsonb; k text; cols text; vals text; v_result jsonb; payment_count integer; unit_count integer:=0; area_count integer:=0;
 allowed text[]:=ARRAY['tax_regime','project_type','name','code','city','state','construction_start_date','construction_duration_months','apartment_cost_m2','design_cost_m2','land_cash_amount','iptu_amount','onerous_grant_amount','other_land_amount','commission_pct','tax_rate_pct','marketing_amount','central_office_amount','financial_cost_amount','contingency_pct','preconstruction_months','sales_start_offset_months','sales_velocity_units_month','entry_pct','during_construction_pct','keys_pct','post_keys_pct','post_keys_months','discount_rate_annual_pct','vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value','cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value','notes'];
begin
 if auth.uid() is null or not public.has_company_permission(p_company,'ai.assistant.use') or not public.has_company_permission(p_company,'commercial.incorporation.manage') then raise exception 'Sem permissão para confirmar estudo.'; end if;
 select * into proposal from public.ai_action_proposals where id=p_proposal and company_id=p_company and action_type='commercial_feasibility_import' for update;
 if proposal.id is null then raise exception 'Preparação não encontrada.'; end if;
 if proposal.status='executed' then return proposal.result; end if;
 if proposal.status<>'pending_review' or proposal.expires_at<=now() then raise exception 'Preparação expirada ou já encerrada.'; end if;
 perform 1 from public.projects where id=proposal.project_id and company_id=p_company for share;
 if not found then raise exception 'Empreendimento inválido.'; end if;
 if p_reviewed is null or jsonb_typeof(p_reviewed)<>'object' or octet_length(p_reviewed::text)>250000 or jsonb_typeof(p_reviewed->'study') is distinct from 'object' then raise exception 'Dados de revisão inválidos.'; end if;
 fields:=jsonb_strip_nulls(p_reviewed->'study');
 if nullif(trim(fields->>'name'),'') is null then raise exception 'Informe o nome do estudo.'; end if;
 for k in select jsonb_object_keys(fields) loop
  if not k=any(allowed) then raise exception 'Campo não permitido na importação: %',k; end if;
 end loop;
 -- Never infer a missing payment percentage or an incomplete CUB base.
 select count(*) into payment_count from unnest(array['entry_pct','during_construction_pct','keys_pct','post_keys_pct']) x where fields ? x;
 if payment_count between 1 and 3 then fields:=fields-array['entry_pct','during_construction_pct','keys_pct','post_keys_pct']; end if;
 if not (fields ?& array['vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value']) then fields:=fields-array['vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value']; end if;
 if not (fields ?& array['cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value']) then fields:=fields-array['cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value']; end if;
 select string_agg(format('%I',key),',' order by key),string_agg(format('s.%I',key),',' order by key) into cols,vals from jsonb_each(fields);
 -- Only allowlisted columns are mapped; defaults are simulator assumptions, retained in the review record as missing.
 execute format('insert into public.commercial_feasibility_studies(company_id,created_by,%s) select $1,$2,%s from jsonb_populate_record(null::public.commercial_feasibility_studies,$3) s returning id',cols,vals) into study_id using p_company,auth.uid(),fields;
 if jsonb_typeof(p_reviewed->'unit_types') is distinct from 'array' or jsonb_typeof(p_reviewed->'construction_areas') is distinct from 'array' then raise exception 'Revise as listas de tipologias e áreas.'; end if;
 if jsonb_array_length(p_reviewed->'unit_types')>150 or jsonb_array_length(p_reviewed->'construction_areas')>150 then raise exception 'Limite de 150 linhas por grupo.'; end if;
 perform public.ai_sync_feasibility_rows(p_company,study_id,p_reviewed);
 unit_count:=jsonb_array_length(p_reviewed->'unit_types');
 area_count:=jsonb_array_length(p_reviewed->'construction_areas');
 insert into public.commercial_feasibility_imports(company_id,project_id,study_id,proposal_id,source_file,extracted_payload,reviewed_payload,applied_fields,created_by)
 values(p_company,proposal.project_id,study_id,proposal.id,proposal.preview->>'sourceFile',proposal.payload,p_reviewed,to_jsonb(array(select jsonb_object_keys(fields))),auth.uid());
 v_result:=jsonb_build_object('study_id',study_id,'project_id',proposal.project_id,'status','draft','unit_types',unit_count,'construction_areas',area_count,'href','/comercial/incorporacao/viabilidade/'||study_id);
 update public.ai_action_proposals set status='executed',reviewed_by=auth.uid(),reviewed_at=now(),executed_by=auth.uid(),executed_at=now(),result=v_result,updated_at=now() where id=proposal.id;
 return v_result;
end $$;

alter table public.commercial_feasibility_imports add column revision integer not null default 1, add column legacy_study_snapshot jsonb;
create table public.commercial_feasibility_import_revisions (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
 project_id uuid not null references public.projects(id), study_id uuid not null references public.commercial_feasibility_studies(id),
 revision integer not null, payload jsonb not null, created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(study_id,revision)
);
alter table public.commercial_feasibility_import_revisions enable row level security;
revoke all on public.commercial_feasibility_import_revisions from public,anon,authenticated,service_role;
grant select on public.commercial_feasibility_import_revisions to authenticated;
create policy feasibility_revision_read on public.commercial_feasibility_import_revisions for select to authenticated
using(public.has_company_permission(company_id,'commercial.incorporation.view') or public.has_company_permission(company_id,'commercial.incorporation.manage'));

create function public.ai_revise_feasibility_import(p_company uuid,p_study uuid,p_revision integer,p_reviewed jsonb,p_study_updated_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare origin public.commercial_feasibility_imports; s public.commercial_feasibility_studies; fields jsonb; assignments text; k text;
begin
 if auth.uid() is null or not public.has_company_permission(p_company,'commercial.incorporation.manage') then raise exception 'Sem permissão para revisar estudo.'; end if;
 select * into s from public.commercial_feasibility_studies where id=p_study and company_id=p_company for update;
 if s.id is null or s.status<>'draft' then raise exception 'Estudo não encontrado ou não editável.'; end if;
 select * into origin from public.commercial_feasibility_imports where study_id=p_study and company_id=p_company for update;
 if origin.id is null then raise exception 'Importação não encontrada.'; end if;
 if origin.revision is distinct from p_revision then raise exception 'O estudo foi alterado. Atualize a página antes de salvar.'; end if;
 -- Refuse to replace manual simulator edits made outside the document editor.
 if (p_study_updated_at is not null and s.updated_at is distinct from p_study_updated_at) or (p_study_updated_at is null and s.updated_at>origin.updated_at) or exists(select 1 from public.commercial_feasibility_unit_types where company_id=p_company and study_id=p_study and updated_at>origin.updated_at)
 or exists(select 1 from public.commercial_feasibility_construction_areas where company_id=p_company and study_id=p_study and updated_at>origin.updated_at) then
 raise exception 'Há alterações posteriores no simulador. Confira essas alterações antes de revisar a importação.'; end if;
 if p_reviewed is null or jsonb_typeof(p_reviewed)<>'object' or octet_length(p_reviewed::text)>250000 or jsonb_typeof(p_reviewed->'study') is distinct from 'object'
 or nullif(trim(p_reviewed->'study'->>'name'),'') is null then raise exception 'Dados de revisão inválidos.'; end if;
 insert into public.commercial_feasibility_import_revisions(company_id,project_id,study_id,revision,payload,created_by)
 values(p_company,origin.project_id,p_study,origin.revision,origin.reviewed_payload,auth.uid());
 perform public.ai_sync_feasibility_rows(p_company,p_study,p_reviewed);
 -- The reviewed document remains authoritative. The legacy simulator is not a substitute for missing source assumptions.
 fields:=jsonb_strip_nulls(p_reviewed->'study');
 -- An unchanged extracted field cannot overwrite a later manual edit in the simulator.
 for k in select jsonb_object_keys(fields) loop
  if p_reviewed->'study'->k is not distinct from origin.reviewed_payload->'study'->k then fields:=fields-k; end if;
 end loop;
 for k in select jsonb_object_keys(fields) loop
  if not k=any(ARRAY['tax_regime','project_type','name','code','city','state','construction_start_date','construction_duration_months','apartment_cost_m2','design_cost_m2','land_cash_amount','iptu_amount','onerous_grant_amount','other_land_amount','commission_pct','tax_rate_pct','marketing_amount','central_office_amount','financial_cost_amount','contingency_pct','preconstruction_months','sales_start_offset_months','sales_velocity_units_month','entry_pct','during_construction_pct','keys_pct','post_keys_pct','post_keys_months','discount_rate_annual_pct','vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value','cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value','notes']) then raise exception 'Campo não permitido: %',k; end if;
 end loop;
 if not (fields ?& array['entry_pct','during_construction_pct','keys_pct','post_keys_pct']) then fields:=fields-array['entry_pct','during_construction_pct','keys_pct','post_keys_pct']; end if;
 if not (fields ?& array['vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value']) then fields:=fields-array['vgv_cub_index_name','vgv_cub_reference_month','vgv_cub_base_value']; end if;
 if not (fields ?& array['cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value']) then fields:=fields-array['cost_cub_index_name','cost_cub_reference_month','cost_cub_base_value']; end if;
 select string_agg(format('%I=v.%I',key,key),',') into assignments from jsonb_each(fields);
 if assignments is not null then execute format('update public.commercial_feasibility_studies s set %s,updated_at=now() from jsonb_populate_record(null::public.commercial_feasibility_studies,$3) v where s.id=$1 and s.company_id=$2',assignments) using p_study,p_company,fields; end if;
 update public.commercial_feasibility_imports set reviewed_payload=p_reviewed,applied_fields=(select jsonb_agg(distinct key) from (select jsonb_array_elements_text(origin.applied_fields) key union select jsonb_object_keys(fields)) f),revision=revision+1,updated_at=now() where id=origin.id;
 return jsonb_build_object('study_id',p_study,'revision',origin.revision+1);
end $$;
revoke all on function public.ai_revise_feasibility_import(uuid,uuid,integer,jsonb,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.ai_revise_feasibility_import(uuid,uuid,integer,jsonb,timestamptz) to authenticated;

-- Recover originally skipped collections only when both remain empty.
-- Preserve later study edits and retain their snapshot; never replace their fields.
do $$ declare origin public.commercial_feasibility_imports; begin
 for origin in select i.* from public.commercial_feasibility_imports i join public.commercial_feasibility_studies s on s.id=i.study_id and s.company_id=i.company_id
 where s.status='draft' and exists(select 1 from public.ai_action_proposals p where p.id=i.proposal_id and (p.result->>'unit_types')::integer=0 and (p.result->>'construction_areas')::integer=0)
 and not exists(select 1 from public.commercial_feasibility_unit_types u where u.study_id=i.study_id)
 and not exists(select 1 from public.commercial_feasibility_construction_areas a where a.study_id=i.study_id)
 for update of s,i
 loop
  if exists(select 1 from public.commercial_feasibility_unit_types where study_id=origin.study_id) or exists(select 1 from public.commercial_feasibility_construction_areas where study_id=origin.study_id) then continue; end if;
  update public.commercial_feasibility_imports set legacy_study_snapshot=(select to_jsonb(s) from public.commercial_feasibility_studies s where s.id=origin.study_id and s.company_id=origin.company_id and s.updated_at>origin.created_at) where id=origin.id;
  perform public.ai_sync_feasibility_rows(origin.company_id,origin.study_id,origin.reviewed_payload);
  update public.commercial_feasibility_imports set updated_at=now() where id=origin.id;
 end loop;
end $$;

-- Draft nulls must never pass into an approved economic baseline, even through SQL.
create function public.guard_incomplete_feasibility_conversion() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='converted' and (
 exists(select 1 from public.commercial_feasibility_unit_types where study_id=new.id and company_id=new.company_id and (quantity is null or private_area_m2 is null or sale_price_m2 is null or barter_units is null))
 or exists(select 1 from public.commercial_feasibility_construction_areas where study_id=new.id and company_id=new.company_id and (area_m2 is null or cost_m2 is null))) then raise exception 'Complete as tipologias e os custos antes de aprovar o estudo.'; end if;
 return new;
end $$;
create trigger guard_incomplete_feasibility_conversion before update on public.commercial_feasibility_studies for each row execute function public.guard_incomplete_feasibility_conversion();
revoke all on function public.guard_incomplete_feasibility_conversion() from public,anon,authenticated,service_role;
commit;
