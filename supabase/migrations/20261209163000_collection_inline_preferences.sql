-- Preferences are scoped to the company, project and client, not the bank account.
create table public.finance_collection_client_preferences (
  company_id uuid not null references public.companies(id),
  project_id uuid not null references public.projects(id),
  client_id uuid not null references public.clients(id),
  channel_mode text not null check (channel_mode in ('default','both','email','whatsapp','none')),
  updated_by uuid references auth.users(id), updated_at timestamptz not null default now(),
  primary key(company_id,project_id,client_id)
);
create table public.finance_collection_detail_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  project_id uuid not null references public.projects(id),
  receivable_id uuid not null references public.receivables(id),
  client_id uuid references public.clients(id),
  kind text not null check (kind in ('channels','amount')),
  before_values jsonb not null, after_values jsonb not null, reason text not null,
  created_by uuid references auth.users(id), created_at timestamptz not null default now()
);
alter table public.finance_collection_client_preferences enable row level security;
alter table public.finance_collection_detail_events enable row level security;
create policy collection_client_pref_read on public.finance_collection_client_preferences for select to authenticated using (public.has_company_permission(company_id,'receivables.view'));
create policy collection_detail_event_read on public.finance_collection_detail_events for select to authenticated using (public.has_company_permission(company_id,'receivables.view'));
revoke all on public.finance_collection_client_preferences,public.finance_collection_detail_events from public,anon,authenticated;
grant select on public.finance_collection_client_preferences,public.finance_collection_detail_events to authenticated;

create function finance_private.collection_channel_allowed(p_company uuid,p_project uuid,p_client uuid,p_channel text)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select channel_mode in ('default','both',p_channel) from public.finance_collection_client_preferences
 where company_id=p_company and project_id=p_project and client_id=p_client),true)
$$;
revoke all on function finance_private.collection_channel_allowed(uuid,uuid,uuid,text) from public,anon,authenticated;

create function finance_private.collection_save_channels(p_company uuid,p_receivable uuid,p_mode text)
returns void language plpgsql security definer set search_path='' as $$
declare r public.receivables; previous text;
begin
 perform finance_private.collection_permission(p_company,'receivables.manage');
 select * into r from public.receivables where id=p_receivable and company_id=p_company;
 if r.id is null or r.client_id is null or p_mode is null or p_mode not in ('default','both','email','whatsapp','none') then
  raise exception 'Cliente ou opção de envio inválida.';
 end if;
 perform 1 from public.clients where id=r.client_id and company_id=p_company for update;
 if not found then raise exception 'Cliente indisponível.'; end if;
 select channel_mode into previous from public.finance_collection_client_preferences where company_id=p_company and project_id=r.project_id and client_id=r.client_id;
 insert into public.finance_collection_client_preferences(company_id,project_id,client_id,channel_mode,updated_by)
 values(p_company,r.project_id,r.client_id,p_mode,auth.uid())
 on conflict(company_id,project_id,client_id) do update set channel_mode=excluded.channel_mode,updated_by=auth.uid(),updated_at=now();
 insert into public.finance_collection_detail_events(company_id,project_id,receivable_id,client_id,kind,before_values,after_values,reason,created_by)
 values(p_company,r.project_id,r.id,r.client_id,'channels',jsonb_build_object('mode',coalesce(previous,'default')),jsonb_build_object('mode',p_mode),'Preferência de envio do cliente na obra',auth.uid());
end $$;
create function public.collection_save_channels(p_company uuid,p_receivable uuid,p_mode text)
returns void language sql security invoker set search_path='' as $$select finance_private.collection_save_channels(p_company,p_receivable,p_mode)$$;
revoke all on function public.collection_save_channels(uuid,uuid,text),finance_private.collection_save_channels(uuid,uuid,text) from public,anon;
grant execute on function public.collection_save_channels(uuid,uuid,text),finance_private.collection_save_channels(uuid,uuid,text) to authenticated;

-- Verify pending deliveries again at claim time. Provider homologation and recipient validation remain mandatory.
do $$
declare d text; anchor text;
begin
 d:=pg_get_functiondef('public.collection_schedule(uuid)'::regprocedure);
 anchor:='where ch.enabled and nullif';
 if strpos(d,anchor)=0 then raise exception 'Revisar agendamento de cobrança'; end if;
 execute replace(d,anchor,'where ch.enabled and finance_private.collection_channel_allowed(c.company_id,c.project_id,r.client_id,ch.channel) and nullif');
 d:=pg_get_functiondef('public.collection_claim_message(uuid)'::regprocedure);
 anchor:='if (m.channel=''email'' and not f.email_verified)';
 if strpos(d,anchor)=0 then raise exception 'Revisar liberação da mensagem'; end if;
 execute replace(d,anchor,$patch$
 if not finance_private.collection_channel_allowed(c.company_id,c.project_id,(select r.client_id from public.receivables r where r.id=c.receivable_id),m.channel) then
   -- Keep pending while disabled; no send or blind retry. A stale reminder is still rejected below on reenabling.
   return null;
 end if;
 if (m.channel='email' and not f.email_verified)$patch$);
end $$;

-- Manual amounts are limited to an open title without a live bank charge.
-- Retain the nominal, the contractual correction and prior receipts.
create function finance_private.collection_adjust_amount(p_company uuid,p_receivable uuid,p_late_fee numeric,p_discount numeric,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare r public.receivables; changed public.receivables; total numeric;
begin
 perform finance_private.collection_permission(p_company,'receivables.manage');
 select * into r from public.receivables where id=p_receivable and company_id=p_company for update;
 if r.id is null or r.status<>'open' or length(trim(coalesce(p_reason,'')))<5 or length(p_reason)>500 then raise exception 'Parcela aberta e justificativa de 5 a 500 caracteres obrigatórias.'; end if;
 if p_late_fee is null or p_discount is null or p_late_fee<0 or p_discount<0 or p_late_fee>999999999999.99 or p_discount>999999999999.99 or round(p_late_fee,2)<>p_late_fee or round(p_discount,2)<>p_discount then raise exception 'Informe multa e desconto em reais, com até duas casas decimais.'; end if;
 if p_late_fee>coalesce(r.late_fee_amount,0) and r.due_date >= (now() at time zone 'America/Sao_Paulo')::date then raise exception 'Não aplicar multa antes de existir atraso.'; end if;
 if exists(select 1 from public.finance_collections where receivable_id=r.id and status<>'cancelled') then raise exception 'Cancele a cobrança anterior e confirme a baixa bancária antes de mudar o valor.'; end if;
 if r.source_system in ('eobra','eobra_snapshot') and not exists(select 1 from public.finance_collection_import_reviews where receivable_id=r.id) then raise exception 'Conferir boleto existente no eObra antes de alterar o valor.'; end if;
 if coalesce(r.adjusted_amount,r.amount)<>r.amount+coalesce(r.installment_interest_amount,0)+coalesce(r.correction_amount,0)+coalesce(r.late_fee_amount,0)+coalesce(r.other_accrual_amount,0)-coalesce(r.discount_amount,0) then raise exception 'Componentes financeiros divergentes; revise o título antes de alterar.'; end if;
 total:=r.amount+coalesce(r.installment_interest_amount,0)+coalesce(r.correction_amount,0)+p_late_fee+coalesce(r.other_accrual_amount,0)-p_discount;
 if total<=coalesce(r.paid_amount,0) then raise exception 'O saldo após desconto deve ser positivo; quitação exige procedimento próprio.'; end if;
 if p_late_fee=coalesce(r.late_fee_amount,0) and p_discount=coalesce(r.discount_amount,0) then return; end if;
 update public.receivables set late_fee_amount=p_late_fee,discount_amount=p_discount,adjusted_amount=total,updated_at=now()
 where id=r.id and company_id=p_company returning * into changed;
 if changed.amount is distinct from r.amount or changed.correction_amount is distinct from r.correction_amount or changed.correction_reference_month is distinct from r.correction_reference_month or changed.correction_reference_value is distinct from r.correction_reference_value or changed.paid_amount is distinct from r.paid_amount or changed.adjusted_amount is distinct from total then
  raise exception 'Atualização alteraria a correção ou o saldo validado; confira o reajuste antes de editar.';
 end if;
 insert into public.finance_collection_detail_events(company_id,project_id,receivable_id,client_id,kind,before_values,after_values,reason,created_by)
 values(p_company,r.project_id,r.id,r.client_id,'amount',jsonb_build_object('late_fee',r.late_fee_amount,'discount',r.discount_amount,'total',r.adjusted_amount),jsonb_build_object('late_fee',p_late_fee,'discount',p_discount,'total',total),trim(p_reason),auth.uid());
end $$;
create function public.collection_adjust_amount(p_company uuid,p_receivable uuid,p_late_fee numeric,p_discount numeric,p_reason text)
returns void language sql security invoker set search_path='' as $$select finance_private.collection_adjust_amount(p_company,p_receivable,p_late_fee,p_discount,p_reason)$$;
revoke all on function public.collection_adjust_amount(uuid,uuid,numeric,numeric,text),finance_private.collection_adjust_amount(uuid,uuid,numeric,numeric,text) from public,anon;
grant execute on function public.collection_adjust_amount(uuid,uuid,numeric,numeric,text),finance_private.collection_adjust_amount(uuid,uuid,numeric,numeric,text) to authenticated;
