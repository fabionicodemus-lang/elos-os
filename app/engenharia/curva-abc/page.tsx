import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { requireCompanyPermission } from "@/lib/workspace";
import { abcSummary, classifyAbc } from "@/lib/preconstruction/abc.mjs";
import "../../preconstruction-95.css";
import { ReportDocument } from "@/components/report/report-document";
import { ReportPrintButton } from "@/components/report/report-print-button";
import { buildAbcSpec } from "@/lib/reports/builders/engineering-cost.mjs";
import { loadReportBranding } from "@/lib/reports/branding";
import { todayInBrazil } from "@/lib/reports/format.mjs";

type Budget = { id: string; code: string; version: string; name: string; status: string; is_base: boolean; updated_at: string };
type ServiceRow = { budget_item_id: string; code: string | null; description: string; unit: string; quantity: number; unit_direct_cost: number; total_direct_cost: number };
type InputRow = { input_id: string; code: string; description: string; unit: string; category: string; planned_quantity: number; weighted_unit_price: number; total_cost: number };
type DisplayRow = {
  id: string;
  label: string;
  code: string | null;
  unit: string;
  quantity: number;
  unitPrice: number;
  value: number;
  rank: number;
  percentage: number;
  accumulatedPercentage: number;
  classification: "A" | "B" | "C";
};

function money(value: number) { return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(Number(value || 0)); }
function decimal(value: number, digits = 1) { return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: digits }).format(Number(value || 0)); }

export default async function AbcPage({ searchParams }: { searchParams: Promise<{ budget?: string; tab?: string }> }) {
  const params = await searchParams;
  const { supabase, company, companyId, projectId } = await requireCompanyPermission("budgets.view");
  const budgetsResult = projectId
    ? await supabase.from("engineering_budgets").select("id, code, version, name, status, is_base, updated_at").eq("company_id", companyId).eq("project_id", projectId).neq("status", "archived").order("updated_at", { ascending: false }).limit(200)
    : { data: [], error: null };
  const budgets = (budgetsResult.data ?? []) as Budget[];
  const budget = budgets.find((item) => item.id === params.budget)
    ?? budgets.find((item) => item.is_base && item.status === "approved")
    ?? budgets.find((item) => item.status === "approved")
    ?? budgets[0]
    ?? null;
  const tab = params.tab === "inputs" ? "inputs" : "services";

  const [servicesResult, inputsResult] = budget ? await Promise.all([
    supabase.from("engineering_budget_abc_services").select("budget_item_id, code, description, unit, quantity, unit_direct_cost, total_direct_cost").eq("company_id", companyId).eq("budget_id", budget.id),
    supabase.from("engineering_budget_abc_inputs").select("input_id, code, description, unit, category, planned_quantity, weighted_unit_price, total_cost").eq("company_id", companyId).eq("budget_id", budget.id),
  ]) : [{ data: [], error: null }, { data: [], error: null }];

  const serviceRows: DisplayRow[] = classifyAbc(((servicesResult.data ?? []) as ServiceRow[]).map((row) => ({
    id: row.budget_item_id,
    label: row.description,
    code: row.code,
    unit: row.unit,
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_direct_cost),
    value: Number(row.total_direct_cost),
  }))).map((row) => ({ ...row }));
  const inputRows: DisplayRow[] = classifyAbc(((inputsResult.data ?? []) as InputRow[]).map((row) => ({
    id: row.input_id,
    label: row.description,
    code: row.code,
    unit: row.unit,
    quantity: Number(row.planned_quantity),
    unitPrice: Number(row.weighted_unit_price),
    value: Number(row.total_cost),
  }))).map((row) => ({ ...row }));
  const currentRows: DisplayRow[] = tab === "inputs" ? inputRows : serviceRows;
  const summary = abcSummary(currentRows);
  const total = currentRows.reduce((sum, row) => sum + Number(row.value), 0);
  const schemaMissing = Boolean(servicesResult.error || inputsResult.error);
  const reportToday = todayInBrazil();
  const projectResult = projectId ? await supabase.from("projects").select("name,code").eq("company_id", companyId).eq("id", projectId).maybeSingle() : { data: null };
  const reportProject = projectResult.data as { name: string; code: string | null } | null;
  const printSpec = budget && !schemaMissing ? buildAbcSpec({
    scopeLabel: reportProject ? [reportProject.code, reportProject.name].filter(Boolean).join(" · ") : "Obra", today: reportToday,
    budgetLabel: `${budget.code} · ${budget.version} · ${budget.name}`, kind: tab, rows: currentRows, summary,
  }) : null;
  const printBranding = printSpec ? await loadReportBranding(supabase, companyId, company.name, projectId, reportToday) : null;

  return (
    <AppShell activeGroup="engineering" activeItem="abc" eyebrow="Engenharia · Orçamento" title="Curva ABC"
      description={`${company.name} · serviços e insumos ordenados por impacto financeiro.`}
      actions={<><ReportPrintButton fileName={printSpec?.fileName ?? "Curva ABC"} disabled={!printSpec} /><Link prefetch={false} className="elos-button" href="/engenharia/preobra">Painel Pré-Obra</Link>{budget ? <Link prefetch={false} className="elos-button" href={`/engenharia/orcamentos/${budget.id}`}>Abrir orçamento</Link> : null}</>}>
      {printSpec && printBranding ? <ReportDocument spec={printSpec} branding={printBranding} /> : null}
      {!projectId ? <div className="pre95-empty">Selecione uma obra.</div> : null}
      {projectId && !budget ? <div className="pre95-empty">A obra ainda não possui orçamento.</div> : null}
      {schemaMissing ? <div className="auth-message error workspace-message">A Curva ABC exige a migration do pacote Pré-Obra 9.5.</div> : null}
      {budget ? <>
        <section className="pre95-selector">
          <div><span>Revisão analisada</span><strong>{budget.code} · {budget.version} · {budget.name}</strong></div>
          <form method="get"><select name="budget" defaultValue={budget.id}>{budgets.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.version} · {item.name}{item.is_base ? " · BASE" : ""}</option>)}</select><input type="hidden" name="tab" value={tab} /><button type="submit">Abrir</button></form>
        </section>

        <nav className="pre95-tabs"><Link prefetch={false} className={tab === "services" ? "active" : ""} href={`?budget=${budget.id}&tab=services`}>ABC de serviços</Link><Link prefetch={false} className={tab === "inputs" ? "active" : ""} href={`?budget=${budget.id}&tab=inputs`}>ABC de insumos</Link></nav>

        <section className="pre95-summary">
          <article><span>Valor analisado</span><strong>{money(total)}</strong><small>{currentRows.length} item(ns)</small></article>
          <article className="abc-a"><span>Classe A</span><strong>{summary.A.count}</strong><small>{money(summary.A.value)}</small></article>
          <article className="abc-b"><span>Classe B</span><strong>{summary.B.count}</strong><small>{money(summary.B.value)}</small></article>
          <article className="abc-c"><span>Classe C</span><strong>{summary.C.count}</strong><small>{money(summary.C.value)}</small></article>
        </section>

        <section className="pre95-card">
          <div className="pre95-heading"><div><span>Priorização 80 / 15 / 5</span><h2>{tab === "inputs" ? "Insumos que concentram o custo" : "Serviços que concentram o orçamento"}</h2></div><p>A = até ~80% acumulado · B = até ~95% · C = restante.</p></div>
          <div className="registry-table-wrap"><table className="registry-table"><thead><tr><th>#</th><th>Classe</th><th>Código</th><th>{tab === "inputs" ? "Insumo" : "Serviço"}</th><th>Qtd.</th><th>Un.</th><th>Unitário</th><th>Valor</th><th>%</th><th>% acum.</th></tr></thead><tbody>
            {currentRows.map((row) => <tr key={row.id} className={`abc-row abc-${row.classification.toLowerCase()}`}><td>{row.rank}</td><td><strong className={`abc-badge abc-${row.classification.toLowerCase()}`}>{row.classification}</strong></td><td><strong>{String(row.code ?? "—")}</strong></td><td>{row.label}</td><td>{decimal(row.quantity, 3)}</td><td>{row.unit}</td><td>{money(row.unitPrice)}</td><td><strong>{money(row.value)}</strong></td><td>{decimal(row.percentage, 2)}%</td><td>{decimal(row.accumulatedPercentage, 2)}%</td></tr>)}
            {!currentRows.length ? <tr><td colSpan={10}>Nenhum item disponível para classificar.</td></tr> : null}
          </tbody></table></div>
        </section>
      </> : null}
    </AppShell>
  );
}