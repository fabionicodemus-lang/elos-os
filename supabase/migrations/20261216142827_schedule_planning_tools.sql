-- Versão independente. Não altera a programação, os custos ou as medições da origem.
alter table public.engineering_schedule_baselines add column if not exists planning_model jsonb;

create or replace function public.create_schedule_scenario(
 p_company uuid, p_project uuid, p_budget uuid, p_code text, p_name text, p_version text,
 p_start date, p_saturday boolean, p_data jsonb
) returns uuid language plpgsql security invoker set search_path = pg_catalog,public as $$
declare
 actor uuid := auth.uid();
 rev uuid;
 n int;
 lots jsonb := p_data->'lots';
 activities jsonb := p_data->'rows';
 links jsonb := p_data->'edges';
 levels jsonb := p_data->'levels';
begin
 if actor is null or public.has_company_permission(p_company,'schedule.manage') is not true
    or public.has_company_permission(p_company,'schedule.view') is not true
    or not exists(select from public.projects where company_id=p_company and id=p_project)
    or not exists(select from public.engineering_budgets where company_id=p_company and project_id=p_project
       and id=p_budget and status='approved' and is_base)
 then raise exception 'Confira a obra, as permissões e o orçamento base aprovado.'; end if;
 if p_data is null or jsonb_typeof(activities) is distinct from 'array' or jsonb_typeof(links) is distinct from 'array'
    or jsonb_typeof(lots) is distinct from 'array' or jsonb_typeof(levels) is distinct from 'object'
    or jsonb_typeof(p_data->'layout') is distinct from 'object' or jsonb_typeof(p_data->'layout'->'packs') is distinct from 'array'
    or jsonb_array_length(activities)>12000 or jsonb_array_length(links)>60000 or jsonb_array_length(lots)>2500
    or octet_length(p_data::text)>12582912 or nullif(trim(p_name),'') is null or nullif(trim(p_code),'') is null
    or nullif(trim(p_version),'') is null or p_start is null then raise exception 'Versão inválida ou acima do limite.';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project::text,0));
 if jsonb_array_length(coalesce(p_data->'catalog','[]'::jsonb))>0 then
   if public.has_company_permission(p_company,'services.manage') is not true then raise exception 'Sem permissão para criar serviços no catálogo.'; end if;
   if exists(select from jsonb_to_recordset(p_data->'catalog') s(code text,description text,unit text) where
    nullif(trim(s.code),'') is null or nullif(trim(s.description),'') is null or nullif(trim(s.unit),'') is null)
    then raise exception 'Informe código, nome e unidade dos novos serviços.';end if;
   insert into public.engineering_services(id,company_id,code,description,unit,default_method,status,source_system,source_id,created_by)
    select s.id,p_company,upper(trim(s.code)),trim(s.description),trim(s.unit),'unit','active','elos_os','manual_'||s.id::text,actor
    from jsonb_to_recordset(p_data->'catalog') s(id uuid,code text,description text,unit text);
 end if;
 if exists(select from jsonb_to_recordset(lots) as l(id text,name text,code text)
    left join public.engineering_takeoff_locations t on t.company_id=p_company and t.project_id=p_project and t.id=nullif(l.id,'')::uuid and t.status='active'
    where nullif(trim(l.name),'') is null or nullif(trim(l.code),'') is null or (nullif(l.id,'') is not null and (t.id is null or l.name not in (t.name,t.name||' · '||t.code) or t.code<>l.code)))
    or exists(select from jsonb_array_elements(lots) l group by l->>'name' having count(*)>1)
 then raise exception 'Lote divergente. Atualize os pavimentos da obra.';end if;
 if exists(select from jsonb_array_elements(lots) l where coalesce(l->>'id','')='') then
   if not (coalesce(public.has_company_permission(p_company,'projects.manage'),false) or coalesce(public.has_company_permission(p_company,'takeoffs.manage'),false))
   then raise exception 'Sem permissão para criar lotes. Use pavimentos cadastrados.';end if;
   insert into public.engineering_takeoff_locations(company_id,project_id,code,name,location_type,sort_order,created_by)
   select p_company,p_project,l->>'code',l->>'name','floor',ord::int,actor
   from jsonb_array_elements(lots) with ordinality as el(l,ord) where coalesce(l->>'id','')='';
 end if;
 select coalesce(jsonb_agg(l || jsonb_build_object('id',t.id) order by ord),'[]') into lots
 from jsonb_array_elements(lots) with ordinality el(l,ord)
 join public.engineering_takeoff_locations t on t.company_id=p_company and t.project_id=p_project and t.status='active' and t.code=l->>'code' and (l->>'name'=t.name or (l->>'id'=t.id::text and l->>'name'=(t.name||' · '||t.code)));
 if jsonb_array_length(lots)<>jsonb_array_length(p_data->'lots') then raise exception 'Lotes indisponíveis.';end if;
 if exists(select from jsonb_to_recordset(activities) a(key text,name text,lot text,service text,start date,"end" date,days int,cost numeric,qty numeric)
  left join public.engineering_services s on s.company_id=p_company and s.id=nullif(a.service,'')::uuid and s.status='active'
  left join jsonb_to_recordset(lots) l(id uuid,name text) on l.name=a.lot
  where (nullif(a.lot,'') is not null and l.id is null) or (nullif(a.service,'') is not null and s.id is null)
   or (s.id is null and a.cost>0) or a."end"<a.start or a.days not between 1 and 3650 or nullif(trim(a.key),'') is null or nullif(trim(a.name),'') is null)
 then raise exception 'Confira as datas e os vínculos dos serviços com a obra.';end if;
 if exists(with assigned as (
   select nullif(service,'')::uuid id,sum(round(cost,2)) total,sum(round(qty,6)) qty
   from jsonb_to_recordset(activities) a(service text,cost numeric,qty numeric) where nullif(service,'') is not null group by 1
 ), budget as (
   select service_id id,sum(total_direct_cost) val,sum(quantity) qty from public.engineering_budget_items
   where company_id=p_company and project_id=p_project and budget_id=p_budget and status='active' group by 1
 ) select from assigned a left join budget b using(id) where a.total>coalesce(round(b.val,2),0)+0.01 or (b.id is not null and a.qty>round(b.qty,6)+0.000001) or (a.total>0 and b.id is null))
 or (select coalesce(sum(round((r->>'cost')::numeric,2)),0) from jsonb_array_elements(activities) r)>
    (select round(coalesce(sum(total_direct_cost),0),2) from public.engineering_budget_items where company_id=p_company and project_id=p_project and budget_id=p_budget and status='active')
 then raise exception 'O rateio excede o custo ou a quantidade do orçamento. Revise os serviços.';end if;
 if exists(select from jsonb_array_elements(links) e
  where ((levels->>(e->>'from'))::integer < (levels->>(e->>'to'))::integer) is not true or abs((e->>'lag')::bigint)>3650)
 then raise exception 'Dependências inválidas ou circulares.';end if;

 insert into public.engineering_schedule_baselines(company_id,project_id,budget_id,code,name,version,start_date,work_on_saturday,status,created_by,notes,planning_model)
 values(p_company,p_project,p_budget,trim(p_code),trim(p_name),trim(p_version),p_start,p_saturday,'draft',actor,
 'Planejamento por pacotes. Cópia sem medições. Confira o rateio antes da aprovação.',(p_data->'layout')||jsonb_build_object('lots',lots)) returning id into rev;

 insert into public.engineering_schedule_activities(company_id,project_id,baseline_id,service_id,location_id,code,name,unit_snapshot,quantity_snapshot,productivity_per_team_day,team_count,duration_days,planned_start,planned_finish,planned_cost,sort_order,planning_status,source,notes,record_status,created_by)
 select p_company,p_project,rev,nullif(r->>'service','')::uuid,l.id,r->>'key',r->>'name',r->>'unit',(r->>'qty')::numeric,(r->>'prod')::numeric,(r->>'team')::numeric,(r->>'days')::int,(r->>'start')::date,(r->>'end')::date,(r->>'cost')::numeric,ord::integer,'draft','manual',nullif(r->>'notes',''),'active',actor
 from jsonb_array_elements(activities) with ordinality el(r,ord)
 left join jsonb_to_recordset(lots) l(id uuid,name text) on l.name=r->>'lot';
 get diagnostics n=row_count;
 if n<>jsonb_array_length(activities) then raise exception 'Falha ao gravar as atividades.';end if;

 insert into public.engineering_schedule_dependencies(company_id,project_id,baseline_id,predecessor_id,successor_id,relation_type,lag_days,created_by)
 select p_company,p_project,rev,a.id,b.id,e->>'type',(e->>'lag')::int,actor from jsonb_array_elements(links) e
 join public.engineering_schedule_activities a on a.baseline_id=rev and a.company_id=p_company and a.project_id=p_project and a.code=e->>'from'
 join public.engineering_schedule_activities b on b.baseline_id=rev and b.company_id=p_company and b.project_id=p_project and b.code=e->>'to';
 get diagnostics n=row_count;
 if n<>jsonb_array_length(links) then raise exception 'Vínculo sem atividade correspondente.';end if;
 return rev;
end $$;
revoke all on function public.create_schedule_scenario(uuid,uuid,uuid,text,text,text,date,boolean,jsonb) from public,anon;
grant execute on function public.create_schedule_scenario(uuid,uuid,uuid,text,text,text,date,boolean,jsonb) to authenticated;
