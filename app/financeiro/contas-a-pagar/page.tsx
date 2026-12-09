import { randomUUID } from "node:crypto";
import { titleFinancialValues } from "@/lib/finance/title-balances.mjs";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { DateRangeFilter } from "@/components/date-range-filter";
import { cancelPayable, markPayablePaid } from "./actions";
import { PayableCreateForm } from "./payable-create-form";
import { PayableRow } from "./payable-row";
import "./payable-details.css";
import { resolveDateRange } from "@/lib/date-range";
import { requireCompanyPermission } from "@/lib/workspace";
import { loadCompleteFinanceRows } from "@/lib/finance/payment-history";
import { ReportDocument } from "@/components/report/report-document";
import { ReportPrintButton } from "@/components/report/report-print-button";
import { ReportAutoPrint } from "@/components/report/report-auto-print";
import { buildLedgerSpec } from "@/lib/reports/builders/ledger.mjs";
import { loadReportBranding } from "@/lib/reports/branding";
import { isPrintMode, reportHref } from "@/lib/reports/print-url.mjs";
import { dateBR as reportDate, reportFileName, todayInBrazil } from "@/lib/reports/format.mjs";

type Supplier = {
  id: string;
  legal_name: string;
  trade_name: string | null;
  tax_id: string | null;
};

type Payable = {
  id: string;
  document: string | null;
  due_date: string;
  amount: number;
  adjusted_amount: number;
  status: "open" | "paid" | "cancelled";
  installment_label: string | null;
  notes: string | null;
  paid_at: string | null;
  paid_amount: number | null;
  paid_account_name: string | null;
  source_system: string | null;
  source_category: string | null;
  beneficiary_name: string | null;
  beneficiary_tax_id: string | null;
  suppliers: Supplier | Supplier[] | null;
};

type Summary = {
  total_count: number;
  open_count: number;
  paid_count: number;
  cancelled_count: number;
  total_amount: number;
  open_amount: number;
  paid_amount: number;
};

const PAGE_SIZE = 50;

function relatedOne<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? value[0] ?? null : value;
}

function money(value: number | null | undefined) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value ?? 0));
}

function dateBR(value: string | null) {
  if (!value) return "—";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function sourceLabel(payable: Payable) {
  if (payable.source_system === "koper_flow") return "KOPER";
  if (payable.source_system === "elos_hr") {
    if (payable.source_category === "salary") return "RH · Salário";
    if (payable.source_category === "benefit") return "RH · Benefício";
    if (payable.source_category === "withholding") return "RH · Retenção";
    return "RH · Encargo";
  }
  return "";
}

export default async function PayablesPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    status?: string;
    supplier?: string;
    period?: string;
    from?: string;
    to?: string;
    page?: string;
    error?: string;
    success?: string;
    imprimir?: string;
  }>;
}) {
  const params = await searchParams;
  const printMode = isPrintMode(params);
  const { supabase, company, companyId, projectId, roleKey } = await requireCompanyPermission("payables.view");
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const fromRow = (page - 1) * PAGE_SIZE;
  const toRow = fromRow + PAGE_SIZE - 1;
  const queryText = (params.q ?? "").trim();
  const status = ["open", "paid", "cancelled"].includes(params.status ?? "") ? params.status! : "";
  const supplierId = params.supplier ?? "";
  const dateRange = resolveDateRange(params.period || (params.from || params.to ? "custom" : "current_month"), params.from, params.to);
  const dateFrom = dateRange.from;
  const dateTo = dateRange.to;

  const projectQuery = projectId
    ? supabase.from("projects").select("id, name, code").eq("id", projectId).maybeSingle()
    : Promise.resolve({ data: null, error: null });

  const suppliersQuery = supabase
    .from("suppliers")
    .select("id, legal_name, trade_name, tax_id")
    .eq("company_id", companyId)
    .eq("status", "active")
    .order("legal_name")
    .limit(1200);

  const filteredQuery = (count: boolean) => {
  let listQuery = supabase
    .from("payables")
    .select("id, document, due_date, amount, adjusted_amount, status, installment_label, notes, paid_at, paid_amount, paid_account_name, source_system, source_category, beneficiary_name, beneficiary_tax_id, suppliers(id, legal_name, trade_name, tax_id)", count ? { count: "exact" } : undefined)
    .eq("company_id", companyId)
    .order("due_date", { ascending: true })
    .order("id");

  if (projectId) listQuery = listQuery.eq("project_id", projectId);
  if (status) listQuery = listQuery.eq("status", status);
  if (supplierId) listQuery = listQuery.eq("supplier_id", supplierId);
  if (dateFrom) listQuery = listQuery.gte("due_date", dateFrom);
  if (dateTo) listQuery = listQuery.lte("due_date", dateTo);
  // Atalho "Contas a Pagar da Folha" (?q=RH): o texto "RH" não fica gravado em
  // nenhuma coluna pesquisável, então filtramos pela origem da folha.
  if (queryText.toUpperCase() === "RH") {
    listQuery = listQuery.eq("origin", "hr_payroll");
  } else if (queryText) {
    const safe = queryText.replace(/[,%()]/g, " ").trim();
    listQuery = listQuery.or(`document.ilike.%${safe}%,notes.ilike.%${safe}%,installment_label.ilike.%${safe}%,beneficiary_name.ilike.%${safe}%,beneficiary_tax_id.ilike.%${safe}%`);
  }
  return listQuery;
  };
  const listQuery = filteredQuery(true).range(fromRow, toRow);
  const [projectResult, suppliersResult, listResult, summaryResult, manageResult, paymentAccountsResult, printRowsResult] = await Promise.all([
    projectQuery,
    suppliersQuery,
    listQuery,
    supabase.rpc("payables_summary", { p_company_id: companyId, p_project_id: projectId }),
    supabase.rpc("has_company_permission", { target_company_id: companyId, target_permission: "payables.manage" }),
    supabase.from("finance_bank_accounts").select("id,label").eq("company_id",companyId).eq("status","active").order("label").limit(500),
    printMode ? loadCompleteFinanceRows(filteredQuery(false)).catch((error: Error) => ({ data: null, error })) : Promise.resolve(null),
  ]);

  const schemaMissing = listResult.error?.code === "42P01" || listResult.error?.message.includes("payables");
  const payables = (listResult.data ?? []) as unknown as Payable[];
  const suppliers = (suppliersResult.data ?? []) as Supplier[];
  const paymentAccounts = (paymentAccountsResult.data ?? []) as Array<{ id: string; label: string }>;
  const summary = (summaryResult.data ?? {
    total_count: 0,
    open_count: 0,
    paid_count: 0,
    cancelled_count: 0,
    total_amount: 0,
    open_amount: 0,
    paid_amount: 0,
  }) as Summary;
  const canManage = manageResult.data === true || roleKey === "owner" || roleKey === "admin";
  const totalPages = Math.max(1, Math.ceil((listResult.count ?? 0) / PAGE_SIZE));
  const project = projectResult.data;
  const today = new Date().toISOString().slice(0, 10);
  const context = project ? `${project.code ? `${project.code} · ` : ""}${project.name}` : "Todas as obras";
  const reportToday = todayInBrazil();
  const scopeLabel = project ? [project.code, project.name].filter(Boolean).join(" · ") : "Todas as obras";
  const statusLabels: Record<string, string> = { open: "em aberto", paid: "pagas", cancelled: "canceladas" };
  const selectedSupplier = suppliers.find((item) => item.id === supplierId);
  const filtersLabel = [
    status ? `situação: ${statusLabels[status]}` : "",
    selectedSupplier ? `fornecedor: ${selectedSupplier.trade_name || selectedSupplier.legal_name}` : "",
    dateFrom || dateTo ? `vencimentos ${dateFrom ? `de ${reportDate(dateFrom)}` : ""}${dateTo ? ` até ${reportDate(dateTo)}` : ""}`.trim() : "",
    queryText ? `busca: "${queryText}"` : "",
  ].filter(Boolean).join(" · ");
  const printRows = (printRowsResult?.data ?? null) as Payable[] | null;
  const printSpec = printRows ? buildLedgerSpec({
    direction: "out", today: reportToday, scopeLabel, filtersLabel,
    rows: printRows.map((row) => {
      const supplier = relatedOne(row.suppliers), values = titleFinancialValues(row);
      const name = supplier?.trade_name || supplier?.legal_name || row.beneficiary_name || "Fornecedor não identificado";
      return {
        id: row.id, partyId: supplier?.id ?? row.beneficiary_tax_id ?? name, party: name, partyNote: null,
        reference: [row.document, row.installment_label].filter(Boolean).join(" · ") || "Conta a pagar",
        detail: [sourceLabel(row), row.notes].filter(Boolean).join(" · ").slice(0, 90) || undefined, dueDate: row.due_date,
        original: values.original, updated: values.updated, paid: values.paid, remaining: values.remaining, status: row.status, partial: values.partial,
        paidAt: row.paid_at, account: row.paid_account_name,
      };
    }),
  }) : null;
  const printBranding = printSpec ? await loadReportBranding(supabase, companyId, company.name, projectId, reportToday) : null;
  const pageParams = { q: queryText, status, supplier: supplierId, period: dateRange.preset, from: dateFrom, to: dateTo };
  const paginationQuery = `q=${encodeURIComponent(queryText)}&status=${status}&supplier=${supplierId}&period=${dateRange.preset}&from=${dateFrom}&to=${dateTo}`;

  return (
    <AppShell
      activeGroup="finance"
      activeItem="payables"
      eyebrow="Financeiro"
      title="Contas a Pagar"
      description={`${company.name} · ${context} · compromissos, pagamentos, fornecedores e folha de pagamento.`}
      actions={<>
        <ReportPrintButton fileName={reportFileName("Contas a pagar", scopeLabel, reportToday)} href={reportHref("/financeiro/contas-a-pagar", pageParams)} />
        <Link prefetch={false} className="elos-button" href="/rh/folha">Abrir RH</Link>
        <Link prefetch={false} className="elos-button" href="/cadastros/fornecedores">Abrir fornecedores</Link>
      </>}
    >
      {params.error ? <div className="auth-message error workspace-message">{params.error}</div> : null}
      {params.success ? <div className="auth-message success workspace-message">{params.success}</div> : null}

      {printSpec && printBranding ? <ReportDocument spec={printSpec} branding={printBranding} /> : null}
      {printSpec ? <ReportAutoPrint fileName={printSpec.fileName} returnHref={reportHref("/financeiro/contas-a-pagar", pageParams, false)} /> : null}
      {printRowsResult?.error ? <div className="auth-message error workspace-message">Não foi possível montar o relatório completo: {printRowsResult.error.message}</div> : null}
      {schemaMissing ? (
        <section className="setup-panel">
          <span>Banco de dados pendente</span>
          <h2>Instale a estrutura de contas a pagar</h2>
          <p>Execute as migrations financeiras e a migration <code>20260801_0069_hr_payroll.sql</code>.</p>
        </section>
      ) : (
        <>
          <section className="finance-summary-grid">
            <article><span>Total lançado</span><strong>{money(summary.total_amount)}</strong><small>{summary.total_count} títulos</small></article>
            <article><span>Em aberto</span><strong>{money(summary.open_amount)}</strong><small>{summary.open_count} títulos</small></article>
            <article><span>Pago</span><strong>{money(summary.paid_amount)}</strong><small>{summary.paid_count} títulos</small></article>
            <article><span>Cancelados</span><strong>{summary.cancelled_count}</strong><small>títulos</small></article>
          </section>

          <section className="registry-toolbar">
            <form className="finance-filter" method="get">
              <input name="q" defaultValue={queryText} placeholder="Documento, favorecido, parcela ou observação" />
              <select name="status" defaultValue={status}>
                <option value="">Todos os status</option>
                <option value="open">Em aberto</option>
                <option value="paid">Pago</option>
                <option value="cancelled">Cancelado</option>
              </select>
              <select name="supplier" defaultValue={supplierId}>
                <option value="">Todos os fornecedores</option>
                {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.trade_name || supplier.legal_name}</option>)}
              </select>
              <DateRangeFilter key={`${dateRange.preset}:${dateFrom}:${dateTo}`} defaultPreset={dateRange.preset} defaultFrom={dateFrom} defaultTo={dateTo} />
              <button type="submit">Filtrar</button>
              <Link prefetch={false} href="/financeiro/contas-a-pagar">Limpar</Link>
            </form>

            {canManage && projectId ? (
              <details className="registry-create">
                <summary>+ Nova conta a pagar</summary>
                <PayableCreateForm suppliers={suppliers} />
              </details>
            ) : null}
          </section>

          <section className="registry-table-panel">
            <div className="section-heading">
              <div><span>Lançamentos</span><h2>Contas encontradas</h2></div>
              <p>{listResult.count ?? 0} título(s) no filtro atual.</p>
            </div>
            <div className="registry-table-wrap">
              <table className="registry-table finance-table">
                <thead><tr><th>Favorecido</th><th>Documento</th><th>Vencimento</th><th>Valor</th><th>Status</th><th>Pagamento</th><th>Ação</th></tr></thead>
                <tbody>
                  {payables.map((payable) => {
                    const supplier = relatedOne(payable.suppliers);
                    const beneficiaryName = payable.beneficiary_name || supplier?.trade_name || supplier?.legal_name || "Favorecido";
                    const beneficiaryTaxId = payable.beneficiary_tax_id || supplier?.tax_id;
                    const origin = sourceLabel(payable);
                    const values = titleFinancialValues(payable);
                    return (
                      <PayableRow key={`${companyId}:${projectId}:${payable.id}:${payable.status}:${payable.paid_amount}:${payable.adjusted_amount}`} payableId={payable.id} companyId={companyId} projectId={projectId} label={`${payable.document || "Conta a pagar"} · ${beneficiaryName}`} party={<><strong>{beneficiaryName}</strong><small>{beneficiaryTaxId}</small></>}>
                        <td><span>{payable.document || "—"}</span><small>{[payable.installment_label, origin].filter(Boolean).join(" · ")}</small></td>
                        <td>{dateBR(payable.due_date)}</td>
                        <td><strong>{money(values.updated)}</strong><small>Original: {money(values.original)}</small><small>Saldo exigível: {money(values.remaining)}</small>{payable.status === "cancelled" ? <small>Saldo histórico: {money(values.historical_balance)}</small> : null}</td>
                        <td><span className={`status-badge ${payable.status}`}>{payable.status === "open" ? values.partial ? "Parcial" : "Em aberto" : payable.status === "paid" ? "Pago" : "Cancelado"}</span></td>
                        <td><span>{payable.paid_at ? dateBR(payable.paid_at) : "—"}</span><small>{values.paid > 0 ? `${money(values.paid)}${payable.paid_account_name ? ` · ${payable.paid_account_name}` : ""}` : ""}</small></td>
                        <td>
                          {canManage && payable.status === "open" ? (
                            <div className="payable-actions">
                              <details>
                                <summary>Baixar</summary>
                                <form action={markPayablePaid}>
                                  <input type="hidden" name="payment_request_id" value={randomUUID()} />
                                  <input type="hidden" name="payable_id" value={payable.id} />
                                  <label>Data<input name="paid_at" type="date" defaultValue={today} required /></label>
                                  <label>Valor<input name="paid_amount" defaultValue={values.remaining.toFixed(2)} required /></label>
                                  <label>Conta bancária<select name="bank_account_id" required defaultValue=""><option value="">Selecione a conta</option>{paymentAccounts.map(account => <option key={account.id} value={account.id}>{account.label}</option>)}</select></label>
                                  <button className="auth-primary" type="submit">Confirmar</button>
                                </form>
                              </details>
                              <form action={cancelPayable}><input type="hidden" name="payable_id" value={payable.id} /><button className="table-action" type="submit">Cancelar</button></form>
                            </div>
                          ) : <span>—</span>}
                        </td>
                      </PayableRow>
                    );
                  })}
                  {payables.length === 0 ? <tr><td className="empty-table" colSpan={7}>Nenhuma conta encontrada.</td></tr> : null}
                </tbody>
              </table>
            </div>

            <div className="registry-pagination">
              <span>Página {page} de {totalPages}</span>
              <div>
                {page > 1 ? <Link prefetch={false} href={`?${paginationQuery}&page=${page - 1}`}>Anterior</Link> : null}
                {page < totalPages ? <Link prefetch={false} href={`?${paginationQuery}&page=${page + 1}`}>Próxima</Link> : null}
              </div>
            </div>
          </section>
        </>
      )}
    </AppShell>
  );
}
