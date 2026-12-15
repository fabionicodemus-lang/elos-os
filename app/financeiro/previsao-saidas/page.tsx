import { ForecastReview } from "@/components/forecast-review";
import type { ImportedEstimateReview } from "@/lib/forecast/contract-balances";
import Link from "next/link";
import "../../outflow-forecast.css";
import { AppShell } from "@/components/app-shell";
import { loadProjectForecast, type OpenPurchaseOrder } from "@/lib/forecast/server";
import { buildOutflowForecast, type OutflowLayers } from "@/lib/forecast/outflow.mjs";
import type { UnifiedForecastResult } from "@/lib/forecast/engine.mjs";
import { requireCompanyPermission } from "@/lib/workspace";

type ProjectRow = { id: string; code: string | null; name: string };

const HORIZONS: Record<string, { label: string; months: number | null }> = {
  "6": { label: "6 meses", months: 6 },
  "12": { label: "12 meses", months: 12 },
  "24": { label: "24 meses", months: 24 },
  all: { label: "Até o fim das obras", months: null },
};

const LAYERS: Array<{ key: keyof Omit<OutflowLayers, "total">; label: string; hint: string }> = [
  { key: "launched", label: "Já lançado", hint: "títulos em aberto no contas a pagar" },
  { key: "noInvoice", label: "Sem nota", hint: "saldo de pedidos e contratos ainda sem cobertura no financeiro" },
  { key: "toBuy", label: "Falta comprar", hint: "material previsto pela engenharia" },
  { key: "toHire", label: "Falta contratar", hint: "mão de obra e empreitadas previstas pela engenharia" },
];

function todayIso() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function money(value: number | null | undefined) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(Number(value ?? 0));
}

function compactMoney(value: number) {
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000) return `${value < 0 ? "-" : ""}R$ ${(absolute / 1_000_000).toFixed(2).replace(".", ",")} mi`;
  if (absolute >= 1_000) return `${value < 0 ? "-" : ""}R$ ${Math.round(absolute / 1_000)} mil`;
  return money(value);
}

function share(part: number, total: number) {
  return total > 0 ? `${Math.round(part / total * 100)}%` : "0%";
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
function monthLabel(key: string) {
  const [year, month] = key.split("-");
  return `${MONTHS[Number(month) - 1]}/${year.slice(2)}`;
}

function dateBR(value: string | null | undefined) {
  if (!value) return "—";
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

export default async function OutflowForecastPage({
  searchParams,
}: {
  searchParams: Promise<{ horizonte?: string; obras?: string }>;
}) {
  const params = await searchParams;
  const asOfDate = todayIso();
  const { supabase, company, companyId, projectId } = await requireCompanyPermission("cashflow.view");
  const horizonKey = params.horizonte && HORIZONS[params.horizonte] ? params.horizonte : "12";
  const allProjects = params.obras === "todas" || !projectId;

  // Obras com linha de base (sem cronograma não há previsão da engenharia).
  const { data: baselineRows, error: baselineError } = await supabase
    .from("engineering_schedule_baselines")
    .select("project_id")
    .eq("company_id", companyId)
    .neq("status", "archived");
  const projectIdsWithBaseline = [...new Set((baselineRows ?? []).map((row: { project_id: string }) => row.project_id))];
  const targetIds = allProjects ? projectIdsWithBaseline : projectId ? [projectId] : [];
  const { data: projectRows } = targetIds.length
    ? await supabase.from("projects").select("id, code, name").eq("company_id", companyId).in("id", targetIds).neq("status", "archived").order("name")
    : { data: [] as ProjectRow[] };
  const projects = (projectRows ?? []) as ProjectRow[];

  // Uma obra por vez, para não carregar todas as bases ao mesmo tempo na memória.
  const loaded: Array<{ id: string; name: string; forecast: UnifiedForecastResult | null; openPurchaseOrders: OpenPurchaseOrder[]; importedReviews: ImportedEstimateReview[]; baselineId?: string; errors: string[] }> = [];
  for (const project of projects) {
    const context = await loadProjectForecast({ supabase, companyId, projectId: project.id, asOfDate });
    loaded.push({
      id: project.id,
      name: project.name,
      forecast: context.forecast,
      baselineId: context.baseline?.id,
      importedReviews: context.importedReviews,
      openPurchaseOrders: context.openPurchaseOrders,
      errors: context.errors.length ? [`Parte da base não carregou (${context.errors.length} aviso(s)); os valores podem estar incompletos.`] : [],
    });
  }
  const withoutBaseline = !allProjects && projectId && !projectIdsWithBaseline.includes(projectId);

  const outflow = buildOutflowForecast({ asOfDate, horizonMonths: HORIZONS[horizonKey].months, projects: loaded });
  const maxMonth = Math.max(1, ...outflow.months.map((month) => month.total));
  const estimated = outflow.totals.toBuy + outflow.totals.toHire;
  const scopeLabel = allProjects ? `Todas as obras (${loaded.length})` : loaded[0]?.name ?? "Obra selecionada";
  const query = (next: Record<string, string>) => {
    const merged = { horizonte: horizonKey, ...(allProjects && projectId ? { obras: "todas" } : {}), ...next };
    return `?${new URLSearchParams(Object.entries(merged).filter(([, value]) => value)).toString()}`;
  };
  const hasOverdue = outflow.overdue.launched > 0.5 || outflow.overdue.noInvoice > 0.5;

  return (
    <AppShell
      activeGroup="finance"
      activeItem="outflow-forecast"
      eyebrow="Financeiro · Planejamento"
      title="Previsão de Saídas"
      description={`${company.name} · ${scopeLabel} · quanto vai sair por mês e quanto disso já é certo.`}
      actions={
        <>
          <Link prefetch={false} className="elos-button" href="/financeiro/fluxo-de-caixa">Fluxo de Caixa</Link>
          <Link prefetch={false} className="elos-button" href="/engenharia/previsao-financeira">Previsão da engenharia</Link>
        </>
      }
    >
      {baselineError ? <div className="auth-message error workspace-message">Não foi possível listar as obras: {baselineError.message}</div> : null}

      <section className="outflow-toolbar">
        <nav aria-label="Obras">
          {projectId ? <Link prefetch={false} className={!allProjects ? "active" : ""} href={query({ obras: "" })}>Obra selecionada</Link> : null}
          <Link prefetch={false} className={allProjects ? "active" : ""} href={query({ obras: "todas" })}>Todas as obras</Link>
        </nav>
        <nav aria-label="Período">
          {Object.entries(HORIZONS).map(([key, horizon]) => (
            <Link prefetch={false} key={key} className={key === horizonKey ? "active" : ""} href={query({ horizonte: key })}>{horizon.label}</Link>
          ))}
        </nav>
      </section>

      {withoutBaseline ? (
        <div className="forecast-empty"><strong>Esta obra ainda não tem cronograma (linha de base).</strong><span>Sem cronograma a engenharia não tem como prever o que falta comprar e contratar. Veja “Todas as obras” ou peça à engenharia para criar a linha de base.</span></div>
      ) : null}
      {!loaded.length && !withoutBaseline ? <div className="forecast-empty"><strong>Nenhuma obra com previsão.</strong><span>A previsão aparece quando a obra tem orçamento e cronograma aprovados.</span></div> : null}

      {loaded.length ? (
        <>
          <section className="outflow-kpis">
            <article>
              <span>Este mês · {monthLabel(outflow.currentMonth)}</span>
              <strong>{compactMoney(outflow.thisMonth.total)}</strong>
              <small>{share(outflow.thisMonth.launched, outflow.thisMonth.total)} já lançado no contas a pagar</small>
            </article>
            <article>
              <span>Próximos 3 meses</span>
              <strong>{compactMoney(outflow.nextThreeMonths.total)}</strong>
              <small>{share(outflow.nextThreeMonths.launched + outflow.nextThreeMonths.noInvoice, outflow.nextThreeMonths.total)} já comprado ou contratado</small>
            </article>
            <article>
              <span>Até o fim das obras</span>
              <strong>{compactMoney(outflow.totals.total)}</strong>
              <small>{share(estimated, outflow.totals.total)} ainda é previsão da engenharia</small>
            </article>
            <article className={outflow.cost.deviation > 0.5 ? "danger" : "ok"}>
              <span>Custo final previsto</span>
              <strong>{compactMoney(outflow.cost.projectedCost)}</strong>
              <small>{outflow.cost.deviation >= 0 ? "+" : ""}{outflow.cost.deviationPercent.toFixed(1).replace(".", ",")}% sobre o orçamento de {compactMoney(outflow.cost.budget)}</small>
            </article>
          </section>

          <ForecastReview projects={loaded} allProjects={allProjects} />

          {hasOverdue || outflow.warnings.length ? (
            <section className="outflow-alerts">
              <h2>Pontos de atenção</h2>
              <ul>
                {outflow.overdue.launched > 0.5 ? <li><strong>{money(outflow.overdue.launched)}</strong> em títulos vencidos e não pagos foram somados ao mês atual.</li> : null}
                {outflow.overdue.noInvoice > 0.5 ? <li><strong>{money(outflow.overdue.noInvoice)}</strong> em compras e contratos com prazo já passado e ainda sem nota foram somados ao mês atual{outflow.overdue.purchaseOrders ? ` (${outflow.overdue.purchaseOrders} pedido(s) de compra)` : ""}. Confirme com suprimentos se a nota chegou ou se o pedido deve ser encerrado.</li> : null}
                {outflow.warnings.slice(0, 8).map((warning, index) => <li key={`${warning.code}-${index}`}>{allProjects ? <b>{warning.projectName}: </b> : null}{warning.message}</li>)}
                {outflow.warnings.length > 8 ? <li>e mais {outflow.warnings.length - 8} aviso(s) na Previsão da engenharia.</li> : null}
              </ul>
            </section>
          ) : null}

          <section className="outflow-panel">
            <div className="outflow-heading">
              <div><span>Saídas por mês</span><h2>Quanto mais escuro, mais certo</h2></div>
              <div className="outflow-legend">{LAYERS.map((layer) => <span key={layer.key} title={layer.hint}><i className={layer.key} />{layer.label}</span>)}</div>
            </div>
            <div className="outflow-chart-scroll">
              <div className="outflow-chart" style={{ minWidth: `${Math.max(640, outflow.months.length * 64)}px` }}>
                {outflow.months.map((month) => (
                  <a key={month.key} href={`#mes-${month.key}`} title={`${monthLabel(month.key)} · ${money(month.total)}`}>
                    <small>{compactMoney(month.total)}</small>
                    <div className="outflow-stack" style={{ height: `${Math.max(2, month.total / maxMonth * 100)}%` }}>
                      {LAYERS.map((layer) => <span key={layer.key} className={layer.key} style={{ height: `${month[layer.key] / month.total * 100}%` }} />)}
                    </div>
                    <strong>{monthLabel(month.key)}</strong>
                  </a>
                ))}
              </div>
            </div>
            {outflow.beyond.total > 0.5 ? <p className="outflow-note">Depois do período: {money(outflow.beyond.total)} (escolha “Até o fim das obras” para ver tudo).</p> : null}
          </section>

          <section className="outflow-panel">
            <div className="outflow-heading"><div><span>Mês a mês</span><h2>Clique no mês para ver o que compõe o valor</h2></div></div>
            <div className="outflow-month-head" aria-hidden="true"><span>Mês</span>{LAYERS.map((layer) => <span key={layer.key}>{layer.label}</span>)}<span>Total</span></div>
            {outflow.months.map((month) => {
              const rows = outflow.servicesByMonth[month.key] ?? [];
              const orders = outflow.purchaseOrders.filter((order) => order.monthKey === month.key);
              return (
                <details key={month.key} id={`mes-${month.key}`} className="outflow-month" open={month.key === outflow.currentMonth}>
                  <summary>
                    <span><strong>{monthLabel(month.key)}</strong>{month.overdueLaunched + month.overdueNoInvoice > 0.5 ? <em>inclui {compactMoney(month.overdueLaunched + month.overdueNoInvoice)} atrasado</em> : null}</span>
                    {LAYERS.map((layer) => <span key={layer.key} data-label={layer.label}>{month[layer.key] > 0.5 ? money(month[layer.key]) : "—"}</span>)}
                    <span data-label="Total"><strong>{money(month.total)}</strong></span>
                  </summary>
                  <div className="outflow-month-body">
                    <table className="registry-table outflow-table">
                      <thead><tr>{allProjects ? <th>Obra</th> : null}<th>Serviço</th>{LAYERS.map((layer) => <th key={layer.key}>{layer.label}</th>)}<th>Total</th></tr></thead>
                      <tbody>
                        {rows.slice(0, 20).map((row, index) => (
                          <tr key={`${row.projectName}-${row.code}-${row.name}-${index}`}>
                            {allProjects ? <td>{row.projectName}</td> : null}
                            <td>{row.code ? `${row.code} · ` : ""}{row.name}</td>
                            {LAYERS.map((layer) => <td key={layer.key}>{row[layer.key] > 0.5 ? money(row[layer.key]) : "—"}</td>)}
                            <td><strong>{money(row.total)}</strong></td>
                          </tr>
                        ))}
                        {rows.length > 20 ? <tr><td colSpan={allProjects ? 7 : 6}>e mais {rows.length - 20} serviço(s), somando {money(rows.slice(20).reduce((sum, row) => sum + row.total, 0))}</td></tr> : null}
                      </tbody>
                    </table>
                    {orders.length ? (
                      <div className="outflow-orders">
                        <h3>Pedidos de compra sem nota neste mês</h3>
                        <ul>
                          {orders.map((order) => (
                            <li key={order.id}>
                              <span><strong>{order.orderNumber}</strong> · {order.supplierName}{allProjects ? ` · ${order.projectName}` : ""}</span>
                              <span>pedido {dateBR(order.issueDate)} · vence {dateBR(order.dueDate)}{order.late ? <em> atrasado</em> : null}</span>
                              <strong>{money(order.pendingAmount)}</strong>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                </details>
              );
            })}
            <div className="outflow-month-total">
              <span><strong>Total do período</strong></span>
              {LAYERS.map((layer) => <span key={layer.key} data-label={layer.label}>{money(outflow.months.reduce((sum, month) => sum + month[layer.key], 0))}</span>)}
              <span data-label="Total"><strong>{money(outflow.months.reduce((sum, month) => sum + month.total, 0))}</strong></span>
            </div>
          </section>

          <section className="outflow-panel">
            <div className="outflow-heading"><div><span>Por serviço</span><h2>O que ainda vai sair em cada serviço, até o fim da obra</h2></div><p>{outflow.services.length} serviço(s)</p></div>
            <div className="registry-table-wrap">
              <table className="registry-table outflow-table">
                <thead><tr>{allProjects ? <th>Obra</th> : null}<th>Serviço</th><th>Orçamento</th><th>Já pago</th>{LAYERS.map((layer) => <th key={layer.key}>{layer.label}</th>)}<th>Custo final</th><th>Desvio</th></tr></thead>
                <tbody>
                  {outflow.services.map((service) => (
                    <tr key={`${service.projectId}-${service.id}`} className={service.deviation > 0.5 ? "danger" : ""}>
                      {allProjects ? <td>{service.projectName}</td> : null}
                      <td>{service.code ? `${service.code} · ` : ""}{service.name}</td>
                      <td>{money(service.budget)}</td>
                      <td>{money(service.actual)}</td>
                      {LAYERS.map((layer) => <td key={layer.key}>{service[layer.key] > 0.5 ? money(service[layer.key]) : "—"}</td>)}
                      <td><strong>{money(service.projectedCost)}</strong></td>
                      <td className={service.deviation > 0.5 ? "forecast-danger" : ""}>{service.deviation >= 0 ? "+" : ""}{money(service.deviation)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="outflow-panel outflow-rules">
            <h2>Como a previsão é montada</h2>
            <ul>
              <li><b>Já lançado:</b> títulos em aberto no contas a pagar, no vencimento. Vencido e não pago entra no mês atual.</li>
              <li><b>Sem nota:</b> saldo dos pedidos e contratos. Em cada serviço do contrato, o sistema desconta pagamentos e parcelas em aberto vinculados por medição ou nota. O saldo medido sem cobertura segue o prazo contratual. O restante segue o cronograma. Valores vencidos entram no mês atual.</li>
              <li><b>Falta comprar e falta contratar:</b> o que ainda não foi comprado nem contratado = orçamento − já pago − comprometido, por serviço. A divisão segue o orçamento (material × mão de obra/empreitada) e as datas seguem o cronograma: material 30 dias após o uso e mão de obra 30 dias após a execução.</li>
              <li>Em serviços concluídos pelo cronograma, o saldo do orçamento sem compromissos vai para conferência. A previsão mantém as parcelas, os pedidos, os contratos e os prazos fixos.</li>
              <li>Um valor nunca aparece duas vezes: quando a compra é feita ele passa de “falta comprar” para “sem nota”; quando a nota é lançada, para “já lançado”.</li>
            </ul>
          </section>
        </>
      ) : null}
    </AppShell>
  );
}
