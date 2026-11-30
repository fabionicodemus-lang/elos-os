begin;

-- Existing installations may already have these columns. Preserve recorded values.
alter table public.companies add column if not exists ai_monthly_usd_limit numeric(10,2) not null default 20 check(ai_monthly_usd_limit>=0);
alter table public.ai_usage_log add column if not exists estimated_cost_usd numeric(14,6) check(estimated_cost_usd>=0);

-- Historical calls without a stored cost: estimate using the standard rates
-- currently used by the app. Never overwrite the original token history.
create function public.ai_usage_estimate(p_model text,p_input bigint,p_cached bigint,p_output bigint,p_recorded numeric)
returns numeric language sql immutable set search_path='' as $$
 select case when p_recorded>0 then p_recorded else round((
 greatest(p_input-least(p_cached,p_input),0) *
 case p_model when 'gpt-6-luna' then .1 when 'gpt-6.1-terra' then 1 when 'gpt-6.2-sol' then 2 when 'gpt-6.1-sol' then 2 when 'gpt-6-sol' then 2 when 'gpt-6.2-astra' then 8 else 10 end
 + least(p_cached,p_input) *
 case p_model when 'gpt-6-luna' then .01 when 'gpt-6.1-terra' then .05 when 'gpt-6.2-sol' then .1 when 'gpt-6.1-sol' then .1 when 'gpt-6-sol' then .2 when 'gpt-6.2-astra' then .4 else 1 end
 + p_output *
 case p_model when 'gpt-6-luna' then .5 when 'gpt-6.1-terra' then 5 when 'gpt-6.2-sol' then 10 when 'gpt-6.1-sol' then 10 when 'gpt-6-sol' then 10 when 'gpt-6.2-astra' then 40 else 50 end
 )/1000000,6) end;
$$;
revoke all on function public.ai_usage_estimate(text,bigint,bigint,bigint,numeric) from public,anon,authenticated,service_role;

-- New RPC keeps the previous token-only contract available for older deployments.
create function public.ai_usage_totals_with_cost(p_company_id uuid,p_user_id uuid)
returns table(user_tokens_today bigint,company_tokens_month bigint,company_cost_usd_month numeric,company_usd_limit numeric)
language plpgsql stable security definer set search_path='' as $$
begin
 -- Callable only by the trusted server after workspace authorization.
 return query
 select coalesce(sum(u.total_tokens) filter(where u.created_by=p_user_id and u.created_at>=date_trunc('day',now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'),0)::bigint,
 coalesce(sum(u.total_tokens),0)::bigint,
 coalesce(sum(public.ai_usage_estimate(u.model,u.input_tokens,u.cached_input_tokens,u.output_tokens,u.estimated_cost_usd)),0)::numeric,
 c.ai_monthly_usd_limit::numeric
 from public.companies c
 left join public.ai_usage_log u on u.company_id=c.id and u.created_at>=date_trunc('month',now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'
 where c.id=p_company_id group by c.ai_monthly_usd_limit;
end $$;
revoke all on function public.ai_usage_totals_with_cost(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ai_usage_totals_with_cost(uuid,uuid) to service_role;
grant insert on public.ai_usage_log to service_role;

-- Aggregate-only reporting, exclusively for platform admins.
create function public.ai_usage_company_report(p_month date,p_company_id uuid default null,p_offset integer default 0,p_limit integer default 25)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; start_at timestamptz; end_at timestamptz;
begin
 if auth.uid() is null or public.is_platform_admin() is distinct from true then
  raise exception 'Sem acesso ao relatório de consumo.' using errcode='42501'; end if;
 if p_month is null or extract(day from p_month)<>1 or p_month<date '2020-01-01' or p_month>date_trunc('month',now() at time zone 'America/Sao_Paulo')::date then
   raise exception 'Competência inválida.';
 end if;
 start_at:=p_month::timestamp at time zone 'America/Sao_Paulo';
 end_at:=(p_month+interval '1 month') at time zone 'America/Sao_Paulo';
 with scoped as (
  select c.id,c.name,c.ai_monthly_usd_limit from public.companies c where p_company_id is null or c.id=p_company_id
 ), model_totals as (
  select u.company_id,u.model,count(*) as requests,sum(u.model_calls)::bigint as calls,
   sum(u.input_tokens)::bigint as input_tokens,sum(u.cached_input_tokens)::bigint as cached_tokens,sum(u.output_tokens)::bigint as output_tokens,sum(u.total_tokens)::bigint as tokens,
   count(*) filter(where u.status<>'ok') as failures,
   count(*) filter(where coalesce(u.estimated_cost_usd,0)=0 and u.total_tokens>0) as reconstructed,
   sum(public.ai_usage_estimate(u.model,u.input_tokens,u.cached_input_tokens,u.output_tokens,u.estimated_cost_usd)) as usd
  from public.ai_usage_log u join scoped c on c.id=u.company_id
  where u.created_at>=start_at and u.created_at<end_at group by u.company_id,u.model
 ), company_totals as (
  select c.id,c.name,c.ai_monthly_usd_limit as usd_limit,
   coalesce(sum(m.requests),0) as requests,coalesce(sum(m.calls),0) as calls,coalesce(sum(m.input_tokens),0) as input_tokens,coalesce(sum(m.cached_tokens),0) as cached_tokens,
   coalesce(sum(m.output_tokens),0) as output_tokens,coalesce(sum(m.tokens),0) as tokens,coalesce(sum(m.failures),0) as failures,coalesce(sum(m.usd),0) as usd,
   coalesce(sum(m.reconstructed),0) as reconstructed,
   coalesce(jsonb_agg(to_jsonb(m)-'company_id' order by m.usd desc,m.model) filter(where m.model is not null),'[]'::jsonb) as models
  from scoped c left join model_totals m on m.company_id=c.id group by c.id,c.name,c.ai_monthly_usd_limit
 ), page as (
  select * from company_totals order by usd desc,name,id offset greatest(coalesce(p_offset,0),0) limit least(greatest(coalesce(p_limit,25),1),50)
 )
 select jsonb_build_object('count',(select count(*) from company_totals),
   'totals',(select jsonb_build_object('usd',coalesce(sum(usd),0),'tokens',coalesce(sum(tokens),0),'requests',coalesce(sum(requests),0),'calls',coalesce(sum(calls),0),'reconstructed',coalesce(sum(reconstructed),0)) from company_totals),
   'companies',coalesce((select jsonb_agg(to_jsonb(page) order by usd desc,name,id) from page),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function public.ai_usage_company_report(date,uuid,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.ai_usage_company_report(date,uuid,integer,integer) to authenticated;
commit;
