-- Reuse linked financial titles without recreating or rewriting their balances.
-- Invoked only by the permission-checked invoice approval function under its owner.
create or replace function public.finance_existing_invoice_payable(
  p_company_id uuid, p_project_id uuid, p_invoice_id uuid, p_installment_id uuid
) returns uuid
language plpgsql
security invoker
set search_path to public
as $function$
declare
  v_payable_id uuid;
begin
  select p.id into v_payable_id
  from public.finance_electronic_invoice_installments t
  join public.finance_electronic_invoices i
    on i.id=t.invoice_id and i.company_id=t.company_id and i.project_id=t.project_id
  join public.payables p
    on p.id=t.payable_id and p.company_id=t.company_id and p.project_id=t.project_id
  where t.id=p_installment_id and t.invoice_id=p_invoice_id
    and t.company_id=p_company_id and t.project_id=p_project_id
    and p.supplier_id=i.supplier_id
    and p.amount=t.amount and p.due_date=t.due_date
    and p.status in ('open','paid')
  for update of p;

  if v_payable_id is null then
    raise exception 'A conta já vinculada à parcela não corresponde à empresa, obra, fornecedor, valor ou vencimento da nota. Concilie o vínculo financeiro antes de aprovar.';
  end if;
  return v_payable_id;
end;
$function$;

revoke all on function public.finance_existing_invoice_payable(uuid,uuid,uuid,uuid) from public,anon,authenticated;
comment on function public.finance_existing_invoice_payable(uuid,uuid,uuid,uuid) is
  'Internal validation used by invoice approval to reuse an exact existing payable without changing its payment or balance. No direct client execution.';

CREATE OR REPLACE FUNCTION public.approve_finance_electronic_invoice(p_company_id uuid, p_project_id uuid, p_invoice_id uuid, p_notes text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare inv public.finance_electronic_invoices%rowtype; installment public.finance_electronic_invoice_installments%rowtype; v_payable_id uuid; begin
  if not public.has_company_permission(p_company_id,'finance.invoices.approve') then raise exception 'Sem permissão para aprovar notas eletrônicas.'; end if;
  select * into inv from public.finance_electronic_invoices where id=p_invoice_id and company_id=p_company_id and project_id=p_project_id for update;
  if inv.id is null or inv.status not in('review','rejected') then raise exception 'Nota não disponível para aprovação.'; end if;
  perform public.refresh_finance_electronic_invoice(inv.id);
  select * into inv from public.finance_electronic_invoices where id=inv.id;
  if exists(select 1 from public.finance_electronic_invoice_items where invoice_id=inv.id and input_id is null) then raise exception 'Vincule todos os produtos ao cadastro de insumos.'; end if;
  if exists(select 1 from public.finance_electronic_invoice_divergences where invoice_id=inv.id and status='open' and severity in('high','critical')) then raise exception 'Resolva ou dispense as divergências de alta severidade antes da aprovação.'; end if;
  if abs(inv.payment_total-inv.invoice_total)>0.02 then raise exception 'A soma das parcelas não coincide com o valor da NF-e.'; end if;
  for installment in select * from public.finance_electronic_invoice_installments where invoice_id=inv.id order by sequence_no loop
    if installment.payable_id is not null then
      v_payable_id:=public.finance_existing_invoice_payable(p_company_id,p_project_id,inv.id,installment.id);
    else
    insert into public.payables(company_id,project_id,supplier_id,document,fiscal_class,payment_method,due_date,amount,status,installment_label,notes,origin,source_system,source_id,created_by)
    values(p_company_id,p_project_id,inv.supplier_id,concat(inv.invoice_number,'/',coalesce(inv.series,'-')),'NF-e',installment.payment_method,installment.due_date,installment.amount,'open',concat(installment.sequence_no,' / ',(select count(*) from public.finance_electronic_invoice_installments where invoice_id=inv.id)),concat_ws(E'\n','NF-e '||inv.access_key,case when inv.order_id is not null then 'Pedido vinculado' end,case when inv.receipt_id is not null then 'Recebimento vinculado' end),'xml','elos_os','nfe:'||inv.id::text||':'||installment.id::text,auth.uid())
    on conflict(company_id,source_system,source_id) do update set due_date=excluded.due_date,amount=excluded.amount,payment_method=excluded.payment_method,document=excluded.document
    returning id into v_payable_id;
    end if;
    update public.finance_electronic_invoice_installments set payable_id=v_payable_id,updated_at=now() where id=installment.id;
  end loop;
  update public.finance_electronic_invoices set status='approved',validation_status='ready',approved_by=auth.uid(),approved_at=now(),approval_notes=nullif(trim(coalesce(p_notes,'')),''),rejection_reason=null,rejected_by=null,rejected_at=null,updated_at=now() where id=inv.id;
  if inv.receipt_id is not null then
    update public.procurement_material_receipts set invoice_number=inv.invoice_number,invoice_series=inv.series,invoice_access_key=inv.access_key,invoice_date=inv.issue_date,invoice_amount=inv.invoice_total,updated_at=now() where id=inv.receipt_id;
  end if;
  if inv.order_id is not null then perform public.refresh_procurement_purchase_order(inv.order_id); end if;
  insert into public.finance_electronic_invoice_audit(company_id,project_id,invoice_id,action,previous_status,new_status,reason,changed_by)
  values(p_company_id,p_project_id,inv.id,'approved',inv.status,'approved',nullif(trim(coalesce(p_notes,'')),''),auth.uid());
  return 'approved';
end; $function$


