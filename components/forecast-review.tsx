import Link from "next/link";
import type { UnifiedForecastResult } from "@/lib/forecast/engine.mjs";
import type { ImportedEstimateReview } from "@/lib/forecast/contract-balances";
import "./forecast-review.css";

const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const date = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

type ReviewProject = {
  id: string;
  name: string;
  forecast: UnifiedForecastResult | null;
  importedReviews?: ImportedEstimateReview[];
  baselineId?: string;
};

export function ForecastReview({ projects, allProjects = false }: { projects: ReviewProject[]; allProjects?: boolean }) {
  const rows = projects.flatMap(project => (project.forecast?.services ?? [])
    .filter(item => item.reviewBalance > 0).map(item => ({ project, item })))
    .sort((a, b) => b.item.reviewBalance - a.item.reviewBalance);
  const total = projects.reduce((sum, p) => sum + (p.forecast?.totals.reviewBalance ?? 0), 0);
  const imports = projects.flatMap(project => (project.importedReviews ?? []).map(entry => ({ project, entry })));
  if (!rows.length && !imports.length) return null;
  return (
    <section className="fc-review" aria-label="Conferência da previsão">
      {rows.length > 0 && (
        <details id="saldos-concluidos">
          <summary>
            <div><strong>Saldos a conferir</strong><span>{rows.length === 1 ? "1 serviço concluído" : `${rows.length} serviços concluídos`} · fora das saídas previstas</span></div>
            <b>{reais.format(total)}</b>
          </summary>
          <p>Todas as atividades destes serviços atingiram 100%. Confira as apropriações antes de considerar o saldo uma economia. Contas em aberto, pedidos e contratos pendentes continuam na previsão.</p>
          <div className="registry-table-wrap">
            <table className="registry-table">
              <thead><tr><th>Serviço</th><th>Conclusão</th><th>Orçamento</th><th>Já pago</th><th>Contas em aberto</th><th>Pedidos e contratos¹</th><th>A conferir</th></tr></thead>
              <tbody>{rows.map(({ project, item }) => (
                <tr key={project.id + ":" + item.id}>
                  <td>{allProjects && <small>{project.name}</small>}
                    <strong>{item.code && item.code + " · "}{item.name}</strong>
                    {!allProjects && project.baselineId && <Link prefetch={false} href={`/engenharia/cronograma?baseline=${project.baselineId}&service=${item.id}`}>Ver no cronograma</Link>}
                  </td>
                  <td data-label="Conclusão">{item.completedOn ? date(item.completedOn) : "100% medido"}</td>
                  <td data-label="Orçamento">{reais.format(item.budgetAmount)}</td>
                  <td data-label="Já pago">{reais.format(item.actual)}</td>
                  <td data-label="Contas em aberto">{reais.format(item.committedPayable)}</td>
                  <td data-label="Pedidos e contratos¹">{reais.format(item.committedFuture)}</td>
                  <td data-label="A conferir"><strong>{reais.format(item.reviewBalance)}</strong></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p>¹ Apenas o saldo sem cobertura por títulos. Se a medição baixar de 100%, a previsão volta a distribuir o saldo pelo cronograma.</p>
        </details>
      )}
      {imports.map(({ project, entry }) => (
        <div className="fc-import" key={project.id + ":" + entry.supplierId + ":" + entry.document}>
          <div><strong>{allProjects && project.name + " · "}{entry.document} · {entry.count} {entry.count === 1 ? "parcela importada" : "parcelas importadas"} · {reais.format(entry.amount)}</strong>
            <span>Há uma nota cancelada com o mesmo número e fornecedor. O saldo continua em “Já lançado”, com vencimento de {date(entry.start)} a {date(entry.end)}.</span>
          </div>
          {!allProjects && <Link prefetch={false} className="elos-button" href={"/financeiro/contas-a-pagar?" + new URLSearchParams({
            q: entry.document, status: "open", supplier: entry.supplierId, period: "custom", from: entry.start, to: entry.end,
          })}>Conferir parcelas</Link>}
        </div>
      ))}
    </section>
  );
}
