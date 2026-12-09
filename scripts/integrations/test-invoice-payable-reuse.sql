-- Run only inside this rollback transaction, with test.company_id,
-- test.project_id and test.actor_id set locally by the test harness.
begin;
do $test$
declare
  v_company uuid:=current_setting('test.company_id')::uuid;
  v_project uuid:=current_setting('test.project_id')::uuid;
  v_actor uuid:=current_setting('test.actor_id')::uuid;
  v_invoice public.finance_electronic_invoices%rowtype;
  v_payable public.payables%rowtype;
  v_input public.engineering_inputs%rowtype;
  v_invoice_id uuid;
  v_item_id uuid;
  v_installment_id uuid;
  v_sequence integer;
  v_count bigint;
  v_before text;
  v_result text;
  v_mode integer;
  v_blocked boolean;
begin
  perform set_config('request.jwt.claim.sub',v_actor::text,true);
  if not public.has_company_permission(v_company,'finance.invoices.approve') then
    raise exception 'Test actor lacks the existing approval permission';
  end if;
  select i.* into v_invoice
  from public.finance_electronic_invoices i
  join public.finance_electronic_invoice_installments t on t.invoice_id=i.id
  join public.payables p on p.id=t.payable_id and p.supplier_id=i.supplier_id
  where i.company_id=v_company and i.project_id=v_project
    and p.status='paid' and p.amount>0
  limit 1;
  if v_invoice.id is null then raise exception 'No paid, already linked fixture source';end if;
  select p.* into v_payable from public.payables p
  join public.finance_electronic_invoice_installments t on t.payable_id=p.id
  where t.invoice_id=v_invoice.id and p.status='paid' and p.supplier_id=v_invoice.supplier_id
  limit 1;
  select i.* into v_input from public.engineering_inputs i
  join public.finance_electronic_invoice_items t on t.input_id=i.id
  where t.invoice_id=v_invoice.id limit 1;
  if v_input.id is null then raise exception 'No existing input fixture source';end if;
  select count(*) into v_count from public.payables where company_id=v_company and project_id=v_project;
  v_before:=md5(to_jsonb(v_payable)::text);

  for v_mode in 1..3 loop
    v_invoice_id:=gen_random_uuid();v_item_id:=gen_random_uuid();v_installment_id:=gen_random_uuid();
    select coalesce(max(sequence_no),0)+1 into v_sequence from public.finance_electronic_invoices where project_id=v_project;
    insert into public.finance_electronic_invoices(
      id,company_id,project_id,supplier_id,sequence_no,registry_number,status,validation_status,
      access_key,model,series,invoice_number,issue_date,issuer_tax_id,issuer_name,
      recipient_tax_id,recipient_name,products_amount,invoice_total,payment_total,item_count,
      xml_storage_path,xml_file_name,xml_hash,imported_by
    ) values(
      v_invoice_id,v_company,v_project,v_payable.supplier_id,v_sequence,'TEST-ROLLBACK-'||v_invoice_id,
      'review','attention',('99'||translate(substr(replace(v_invoice_id::text,'-',''),1,30),'abcdef','123456')||lpad(v_sequence::text,12,'0')),
      '55','TEST','ROLLBACK-'||v_mode,current_date,v_invoice.issuer_tax_id,v_invoice.issuer_name,
      v_invoice.recipient_tax_id,v_invoice.recipient_name,v_payable.amount,v_payable.amount,v_payable.amount,1,
      'test-rollback/'||v_invoice_id||'.xml','test-rollback.xml',md5(v_invoice_id::text)||md5(v_item_id::text),v_actor
    );
    insert into public.finance_electronic_invoice_items(
      id,company_id,project_id,invoice_id,line_number,description,unit_snapshot,
      quantity,unit_price,gross_amount,total_amount,input_id,mapping_status
    ) values(v_item_id,v_company,v_project,v_invoice_id,1,'ROLLBACK fixture',v_input.unit,1,
      v_payable.amount,v_payable.amount,v_payable.amount,v_input.id,'matched');
    insert into public.finance_electronic_invoice_installments(
      id,company_id,project_id,invoice_id,sequence_no,installment_label,due_date,amount,payable_id
    ) values(v_installment_id,v_company,v_project,v_invoice_id,1,'001',v_payable.due_date,
      v_payable.amount,case when v_mode=1 then v_payable.id else null end);

    -- Explicit waivers apply only to these synthetic, uncommitted test fixtures.
    -- Production invoice policies and settings are never changed.
    if v_mode<>3 then
    update public.finance_electronic_invoice_divergences set status='waived',
      resolution_notes='Synthetic rollback-only regression fixture',resolved_by=v_actor,resolved_at=now()
    where invoice_id=v_invoice_id and status='open';
    end if;
    if v_mode=3 then
      v_blocked:=false;
      -- Reach the trigger through a direct status change, proving the guard
      -- remains effective even outside the approval RPC.
      begin
        update public.finance_electronic_invoices set status='approved' where id=v_invoice_id;
      exception when raise_exception then
        if sqlerrm not like 'A NF-e está bloqueada pela conferência%' then raise;end if;
        v_blocked:=true;
      end;
      if not v_blocked then raise exception 'Unwaived three-way mismatch was accepted';end if;
      if (select status from public.finance_electronic_invoices where id=v_invoice_id)<>'review' then
        raise exception 'Blocked invoice status was not rolled back';end if;
      if (select count(*) from public.payables where company_id=v_company and project_id=v_project)<>v_count+1 then
        raise exception 'Blocked approval changed the financial count';end if;
      continue;
    end if;
    v_result:=public.approve_finance_electronic_invoice(v_company,v_project,v_invoice_id,'Rollback-only regression fixture');
    if v_result<>'approved' then raise exception 'Approval did not complete';end if;

    if v_mode=1 then
      if (select payable_id from public.finance_electronic_invoice_installments where id=v_installment_id)<>v_payable.id then
        raise exception 'Existing paid title was replaced';end if;
      if (select count(*) from public.payables where company_id=v_company and project_id=v_project)<>v_count then
        raise exception 'Approving an already linked title created a duplicate expense';end if;
    else
      if (select count(*) from public.payables where company_id=v_company and project_id=v_project)<>v_count+1 then
        raise exception 'Normal approval no longer creates exactly one new title';end if;
      if (select payable_id from public.finance_electronic_invoice_installments where id=v_installment_id) is null then
        raise exception 'Normal approval failed to link the new title';end if;
    end if;
    if (select md5(to_jsonb(p)::text) from public.payables p where id=v_payable.id)<>v_before then
      raise exception 'Existing payment, balance or metadata changed';end if;
  end loop;
end;
$test$;
select 'PASS: linked paid title reused; ordinary approval creates one title; original payment unchanged; unwaived mismatch still blocked' as result;
rollback;
