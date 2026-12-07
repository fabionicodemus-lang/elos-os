begin;

-- Derive incorporation budgets from the immutable approved snapshot.
create or replace function public.apply_feasibility_development_budget(p_project_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid; v_study uuid; v_model jsonb; v_outorga numeric := 0; v_affected int; v_metrics jsonb; s record; v_service uuid; v_amount numeric; v_count int := 0; v_total numeric := 0;
begin
  select company_id into v_company from public.projects where id = p_project_id;
  if v_company is null then raise exception 'Obra não encontrada.'; end if;
  if auth.uid() is null or not public.has_company_permission(v_company, 'commercial.incorporation.manage') then
    raise exception 'Sem permissão para gerar os centros de custo de incorporação.';
  end if;

  select baseline_study_id, baseline_metrics into v_study, v_metrics
  from public.commercial_development_profiles where company_id = v_company and project_id = p_project_id;
  if v_study is null then raise exception 'A obra não tem estudo de viabilidade aprovado (baseline).'; end if;

  select f.model into v_model from public.commercial_feasibility_studies f
  where f.id = v_study and f.company_id = v_company and f.status in ('approved', 'converted');
  if not found then raise exception 'Estudo aprovado não encontrado nesta construtora.'; end if;

  -- The approved land metric includes outorga. Split that amount, never add it twice.
  if v_model->>'version' = '2' then
    select coalesce(sum(round(case when e->>'kind' = 'pct'
      then coalesce((v_metrics->>'available_vgv')::numeric, 0) * (e->>'value')::numeric / 100
      else (e->>'value')::numeric end, 2)), 0) into v_outorga
    from jsonb_array_elements(coalesce(v_model->'expenses', '[]'::jsonb)) e
    where e->>'category' = 'land' and e->>'name' ~* '(^|[^[:alnum:]])outorga([^[:alnum:]]|$)';
  else
    select coalesce(f.onerous_grant_amount, 0) into v_outorga
    from public.commercial_feasibility_studies f where f.id = v_study and f.company_id = v_company;
  end if;
  if v_metrics ? 'land_cost' and v_outorga > (v_metrics->>'land_cost')::numeric then
    raise exception 'Outorga excede o custo de terreno aprovado. Revise a classificação do estudo.';
  end if;

  for s in
    select x.code, x.description, x.category, x.sort_order,
      case x.category
        when 'land' then coalesce((v_metrics->>'land_cost')::numeric - v_outorga, coalesce(f.land_cash_amount, 0) + coalesce(f.iptu_amount, 0) + coalesce(f.other_land_amount, 0))
        when 'onerous_grant' then v_outorga
        when 'design' then coalesce((v_metrics->>'design_cost')::numeric, 0)
        when 'commission' then coalesce((v_metrics->>'commission_cost')::numeric, 0)
        when 'marketing' then coalesce((v_metrics->>'marketing_cost')::numeric, f.marketing_amount, 0)
        when 'taxes' then coalesce((v_metrics->>'tax_cost')::numeric, 0)
        when 'central_office' then coalesce((v_metrics->>'central_office_cost')::numeric, f.central_office_amount, 0)
        when 'financial' then coalesce((v_metrics->>'financial_cost')::numeric, f.financial_cost_amount, 0)
        else 0 end amount
    from (values
      ('INC.01', 'Terreno, ITBI, registro e IPTU', 'land', 1),
      ('INC.02', 'Outorga onerosa', 'onerous_grant', 2),
      ('INC.03', 'Projetos e aprovações', 'design', 3),
      ('INC.04', 'Comissões e corretagem', 'commission', 4),
      ('INC.05', 'Marketing e vendas', 'marketing', 5),
      ('INC.06', 'Impostos da incorporação (RET/PIS/COFINS)', 'taxes', 6),
      ('INC.07', 'Administração central', 'central_office', 7),
      ('INC.08', 'Custo financeiro', 'financial', 8),
      ('INC.09', 'Distratos (devoluções a clientes)', 'cancellations', 9)
    ) x(code, description, category, sort_order)
    cross join public.commercial_feasibility_studies f
    where f.id = v_study and f.company_id = v_company
    order by x.sort_order
  loop
    select id into v_service from public.engineering_services where company_id = v_company and code = s.code;
    if v_service is null then
      insert into public.engineering_services(company_id, code, description, unit, group_code, default_method, notes, status, development_cost_category, created_by)
      values (v_company, s.code, s.description, 'vb', 'INC', 'unit',
        'Centro de custo de incorporação (fora do orçamento de obra).', 'active', s.category, auth.uid())
      returning id into v_service;
    else
      update public.engineering_services set development_cost_category = s.category, updated_at = now()
      where id = v_service and development_cost_category is distinct from s.category;
    end if;

    v_amount := round(greatest(s.amount, 0), 2);
    insert into public.development_cost_budgets(company_id, project_id, service_id, budget_amount, source, source_study_id, created_by, updated_by)
    values (v_company, p_project_id, v_service, v_amount, 'feasibility', v_study, auth.uid(), auth.uid())
    on conflict (project_id, service_id) do update
      set budget_amount = excluded.budget_amount, source_study_id = excluded.source_study_id, updated_by = excluded.updated_by, updated_at = now()
      where development_cost_budgets.source = 'feasibility';
    get diagnostics v_affected = row_count;
    v_count := v_count + v_affected;
    v_total := v_total + case when v_affected > 0 then v_amount else 0 end;
  end loop;

  return jsonb_build_object('centros', v_count, 'orcado', v_total);
end;
$$;

revoke all on function public.apply_feasibility_development_budget(uuid) from public, anon, service_role;
grant execute on function public.apply_feasibility_development_budget(uuid) to authenticated;

commit;
