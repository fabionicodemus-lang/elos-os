-- Recomputing three-way matching updates the invoice header itself. Running
-- that calculation from its BEFORE UPDATE trigger raises PostgreSQL 27000.
-- AFTER UPDATE keeps the same atomic veto: an exception rolls back the whole
-- approval, including any newly inserted payable and audit rows.
create or replace trigger finance_invoice_three_way_approval_guard
after update of status on public.finance_electronic_invoices
for each row execute function public.guard_finance_invoice_three_way_approval();
