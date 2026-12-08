-- Represent audited imported compositions once in title-payment history.
-- Credits remain in the bank ledger and credit register, not as another title settlement.
create or replace function public.finance_title_payment_events(p_company_id uuid, p_project_id uuid DEFAULT NULL::uuid, p_title_kind text DEFAULT NULL::text, p_title_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(event_id text, title_kind text, title_id uuid, project_id uuid, occurred_on date, amount numeric, kind text, medium text, account_name text, source_system text, history_dates_complete boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare can_receivable boolean; can_payable boolean; can_reports boolean;
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.'; end if;
  if p_title_kind is not null and p_title_kind not in ('receivable','payable') then raise exception 'Tipo de título inválido.'; end if;
  if cardinality(p_title_ids)>10000 then raise exception 'Consulte até 10.000 títulos por chamada.'; end if;
  can_reports:=coalesce(public.has_company_permission(p_company_id,'cashflow.view'),false) or coalesce(public.has_company_permission(p_company_id,'reports.view'),false);
  can_receivable:=can_reports or coalesce(public.has_company_permission(p_company_id,'receivables.view'),false) or coalesce(public.has_company_permission(p_company_id,'receivables.manage'),false);
  can_payable:=can_reports or coalesce(public.has_company_permission(p_company_id,'payables.view'),false) or coalesce(public.has_company_permission(p_company_id,'payables.manage'),false);
  if not can_receivable and not can_payable then raise exception 'Sem permissão para consultar o histórico financeiro.'; end if;
  if p_project_id is not null and not exists(select 1 from public.projects p where p.id=p_project_id and p.company_id=p_company_id) then raise exception 'Obra não pertence à empresa.'; end if;
  return query
  with titles as materialized (
    select 'receivable'::text k,r.id,r.company_id,r.project_id,r.status,r.paid_at,
      coalesce(r.paid_amount,case when r.status='paid' then coalesce(r.adjusted_amount,r.amount) else 0 end) paid,r.paid_account_name
    from public.receivables r where can_receivable and (p_title_kind is null or p_title_kind='receivable') and r.company_id=p_company_id
      and (p_project_id is null or r.project_id=p_project_id) and (p_title_ids is null or r.id=any(p_title_ids))
    union all
    select 'payable',p.id,p.company_id,p.project_id,p.status,p.paid_at,
      coalesce(p.paid_amount,case when p.status='paid' then p.adjusted_amount else 0 end),p.paid_account_name
    from public.payables p where can_payable and (p_title_kind is null or p_title_kind='payable') and p.company_id=p_company_id
      and (p_project_id is null or p.project_id=p_project_id) and (p_title_ids is null or p.id=any(p_title_ids))
  ), settlements as (
    select t.k,t.id tid,t.company_id,t.project_id,e.id,e.occurred_on,e.amount,e.kind,e.medium,e.account_id,e.entity,e.posting_policy from titles t join public.eobra_source_events e
      on t.k='receivable' and e.receivable_id=t.id and e.company_id=t.company_id and e.project_id=t.project_id
    union all
    select t.k,t.id,t.company_id,t.project_id,e.id,e.occurred_on,e.amount,e.kind,e.medium,e.account_id,e.entity,e.posting_policy from titles t join public.eobra_source_events e
      on t.k='payable' and e.payable_id=t.id and e.company_id=t.company_id and e.project_id=t.project_id
  ), source_history as (
    select 'eobra:'||s.id::text eid,s.k,s.tid,s.project_id pid,s.occurred_on d,
      case when s.kind='reversal' then -s.amount when s.kind='voided_payment' then 0 else s.amount end value,s.kind event_kind,s.medium event_medium,
      coalesce(a.details->>'label',a.details->>'name') account_label,'eobra'::text origin,s.kind<>'voided_payment' dates_complete
    from settlements s
    left join public.eobra_source_accounts a on a.id=s.account_id and a.company_id=s.company_id
    where s.entity='settlement' and s.posting_policy='historical_source_only' and s.kind in ('payment','reversal','voided_payment')
  ), bank_rows as (
    select t.k,t.id tid,t.company_id,t.project_id,b.id bid,b.transaction_date,b.amount,b.bank_account_id,b.source_system,b.source_id from titles t join public.finance_bank_transactions b
      on t.k='receivable' and b.receivable_id=t.id and b.company_id=t.company_id and b.project_id=t.project_id where b.status<>'cancelled'
    union all
    select t.k,t.id,t.company_id,t.project_id,b.id,b.transaction_date,b.amount,b.bank_account_id,b.source_system,b.source_id from titles t join public.finance_bank_transactions b
      on t.k='payable' and b.payable_id=t.id and b.company_id=t.company_id and b.project_id=t.project_id where b.status<>'cancelled'
  ), bank_history as (
    select 'bank:'||r.bid::text,r.k,r.tid,r.project_id,r.transaction_date,r.amount-coalesce(covered.amount,0),'payment'::text,'bank'::text,a.label,'elos_os'::text,true
    from bank_rows r join public.finance_bank_accounts a on a.id=r.bank_account_id and a.company_id=r.company_id
    left join lateral (
      select sum(c.amount) amount from public.finance_imported_bank_components c
      left join public.eobra_source_events e on e.id=c.source_event_id and e.company_id=c.company_id and e.project_id=c.project_id
      left join public.finance_imported_credit_balances cr on cr.id=c.credit_balance_id and cr.company_id=c.company_id and cr.project_id=c.project_id
      where r.source_system='eobra_bank_statement' and c.bank_transaction_id=r.bid
        and c.company_id=r.company_id and c.project_id=r.project_id and c.title_kind=r.k
        and ((e.entity='settlement' and e.kind='payment' and e.posting_policy='historical_source_only'
          and ((r.k='receivable' and e.receivable_id=r.tid) or (r.k='payable' and e.payable_id=r.tid)))
          or (cr.direction=r.k and (
            (r.k='receivable' and exists(select 1 from public.receivables t where t.id=r.tid and t.company_id=r.company_id and t.project_id=r.project_id and t.source_id=cr.source_host||'|receivable|'||cr.source_installment_id))
            or (r.k='payable' and exists(select 1 from public.payables t where t.id=r.tid and t.company_id=r.company_id and t.project_id=r.project_id and t.source_id=cr.source_host||'|payable|'||cr.source_installment_id)))))
    ) covered on true
    where r.amount>coalesce(covered.amount,0)
      and not exists(select 1 from public.eobra_source_events e
      where e.company_id=r.company_id and e.entity='settlement' and e.bank_transaction_id=r.bid)
      -- The source settlement is immutable and cannot store a bank FK.
      -- Match the imported statement's exact source identity, scoped to the
      -- same tenant, project and title. Never deduplicate by date/value alone.
      and not exists(select 1 from public.eobra_source_events e
        where r.source_system='eobra_bank_statement'
          and e.company_id=r.company_id and e.project_id=r.project_id
          and e.entity='settlement' and e.kind='payment'
          and e.posting_policy='historical_source_only' and e.amount=r.amount
          and e.source_host=split_part(r.source_id,'|',1)
          and e.source_id=split_part(r.source_id,'|',2)
          and r.source_id=e.source_host||'|'||e.source_id
          and ((r.k='receivable' and e.receivable_id=r.tid)
            or (r.k='payable' and e.payable_id=r.tid)))
  ), actual_history as materialized (select * from source_history union all select * from bank_history), legacy_history as (
    select 'legacy:'||t.k||':'||t.id::text,t.k,t.id,t.project_id,t.paid_at,t.paid,'payment'::text,'unknown'::text,t.paid_account_name,'legacy_snapshot'::text,true
    from titles t where t.status='paid' and t.paid>0 and t.paid_at is not null
      and not exists(select 1 from actual_history h where h.k=t.k and h.tid=t.id)
  )
  select h.* from (select * from actual_history union all select * from legacy_history) h
  order by h.k,h.tid,h.d,h.eid;
end; $function$;
