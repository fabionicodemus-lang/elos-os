import type { DashboardBudget } from "@/lib/dashboard-budget.mjs";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

export type DashboardRisk = {
  id: string;
  severity: "high" | "medium" | "low";
  title: string;
  description: string;
  href?: string;
};

export type PhysicalMonth = {
  key: string;
  label: string;
  planned: number;
  actual: number | null;
  reprogrammed?: number | null;
  current?: boolean;
};

export type CashFlowMonth = {
  key: string;
  label: string;
  received: number;
  receivable: number;
  paid: number;
  payable: number;
  cumulative: number;
};

export type StageProgressRow = {
  key: string;
  label: string;
  planned: number;
  actual: number;
};

function clamp(value: number) {
  return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
}

function compactMoney(value: number) {
  const absolute = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (absolute >= 1_000_000_000) return `${sign}R$ ${(absolute / 1_000_000_000).toFixed(1).replace(".", ",")} bi`;
  if (absolute >= 1_000_000) return `${sign}R$ ${(absolute / 1_000_000).toFixed(1).replace(".", ",")} mi`;
  if (absolute >= 1_000) return `${sign}R$ ${(absolute / 1_000).toFixed(0)} mil`;
  return `${sign}R$ ${absolute.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
}

export function ModelKpi({
  icon,
  tone,
  label,
  value,
  detail,
  href,
}: {
  icon: string;
  tone: "green" | "blue" | "amber" | "red" | "purple";
  label: string;
  value: ReactNode;
  detail: ReactNode;
  href?: string;
}) {
  const content = <>
    <div className="v20-kpi-top"><span className={`v20-kpi-icon ${tone}`}>{icon}</span><span className="v20-kpi-label">{label}</span></div>
    <div className="v20-kpi-value">{value}</div>
    <div className="v20-kpi-foot">{detail}</div>
  </>;

  return href
    ? <Link prefetch={false} className="v20-kpi v20-span2" href={href}>{content}</Link>
    : <article className="v20-kpi v20-span2">{content}</article>;
}

export function ModelCard({
  title,
  subtitle,
  href,
  linkLabel,
  span,
  children,
}: {
  title: string;
  subtitle: string;
  href?: string;
  linkLabel?: string;
  span: 3 | 4 | 5 | 8 | 12;
  children: ReactNode;
}) {
  return <section className={`v20-card v20-span${span}`}>
    <header className="v20-card-head">
      <div><h3>{title}</h3><small>{subtitle}</small></div>
      {href ? <Link prefetch={false} className="v20-link" href={href}>{linkLabel ?? "Abrir módulo"}</Link> : null}
    </header>
    {children}
  </section>;
}

export function PhysicalCurve({ rows }: { rows: PhysicalMonth[] }) {
  if (!rows.length) return <div className="v20-empty">O gráfico aparecerá quando houver uma linha de base com atividades.</div>;

  const width = Math.max(410, rows.length * 34 + 86);
  const height = 220;
  const left = 86;
  const right = 0;
  const top = 18;
  const bottom = 30;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const monthWidth = plotWidth / rows.length;
  const x = (index: number) => left + monthWidth * (index + 0.5);
  const y = (value: number) => top + plotHeight * (1 - clamp(value) / 100);
  const plannedPoints = rows.map((row, index) => `${x(index).toFixed(1)},${y(row.planned).toFixed(1)}`).join(" ");
  const actualRows = rows.map((row, index) => ({ row, index })).filter((item) => item.row.actual !== null);
  const actualPoints = actualRows.map(({ row, index }) => `${x(index).toFixed(1)},${y(Number(row.actual)).toFixed(1)}`).join(" ");
  const reprogrammedRows = rows.map((row, index) => ({ row, index })).filter(item => item.row.reprogrammed != null);
  const reprogrammedPoints = reprogrammedRows.map(({ row, index }) => `${x(index).toFixed(1)},${y(Number(row.reprogrammed)).toFixed(1)}`).join(" ");
  const currentIndex = rows.findIndex((row) => row.current);

  return <>
    <div className="v20-curve-scroll">
      <div className="v20-curve-content" style={{ minWidth: width }}>
        <div className="v20-curve-chart">
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Curva S de avanço físico previsto, realizado e reprogramado">
            {[0, 25, 50, 75, 100].map((value) => <g key={value}>
              <line x1={left} y1={y(value)} x2={width - right} y2={y(value)} className="v20-chart-grid-line" />
              <text x={left - 7} y={y(value) + 3} textAnchor="end" className="v20-chart-axis-label">{value}%</text>
            </g>)}
            {currentIndex >= 0 ? <line x1={x(currentIndex)} y1={top} x2={x(currentIndex)} y2={height - bottom} className="v20-chart-today-line" /> : null}
            <polyline points={plannedPoints} className="v20-curve-planned" />
            {reprogrammedPoints ? <polyline points={reprogrammedPoints} className="v20-curve-reprogrammed" /> : null}
            {actualPoints ? <polyline points={actualPoints} className="v20-curve-actual" /> : null}
            {reprogrammedRows.filter(({ row }) => !row.current).map(({ row, index }) => <circle key={row.key} cx={x(index)} cy={y(Number(row.reprogrammed))} r="2.8" className="v20-curve-reprogrammed-point"><title>{row.label} · reprogramado {Number(row.reprogrammed).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</title></circle>)}
            {actualRows.map(({ row, index }) => <circle key={row.key} cx={x(index)} cy={y(Number(row.actual))} r="3.2" className="v20-curve-point"><title>{row.label} · realizado {Number(row.actual).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</title></circle>)}
            {rows.map((row, index) => <text key={row.key} x={x(index)} y={height - 8} textAnchor="middle" className="v20-chart-month-label"><title>{row.label}</title>{row.label.replace(/\s+de\s+/g, "/").replace(/\./g, "")}</text>)}
          </svg>
        </div>
        <table className="v20-curve-table" aria-label="Percentuais mensais de avanço físico">
          <colgroup>
            <col style={{ width: `${left / width * 100}%` }} />
            {rows.map(row => <col key={row.key} style={{ width: `${monthWidth / width * 100}%` }} />)}
          </colgroup>
          <tbody>
            <tr><th scope="row">Previsto</th>{rows.map((row) => <td key={row.key} className={row.current ? "today" : ""}>{row.planned.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</td>)}</tr>
            <tr><th scope="row">Realizado</th>{rows.map((row) => <td key={row.key} className={row.current ? "today" : ""}>{row.actual === null ? "—" : `${row.actual.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`}</td>)}</tr>
            <tr className="v20-reprogrammed-row"><th scope="row">Reprogramado</th>{rows.map((row) => <td key={row.key} className={row.current ? "today" : ""}>{row.reprogrammed == null ? "—" : `${row.reprogrammed.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`}</td>)}</tr>
          </tbody>
        </table>
      </div>
    </div>
    <div className="v20-legend"><span><i />Realizado</span><span><i className="planned" />Previsto</span><span><i className="reprogrammed" />Reprogramado</span><span><i className="today" />Posição atual</span></div>
  </>;
}

export function CashFlowChart({ rows, money }: { rows: CashFlowMonth[]; money: (value: number) => string }) {
  if (!rows.length) return <div className="v20-empty">Cadastre contas a pagar e a receber para visualizar o fluxo.</div>;

  const width = Math.max(680, rows.length * 108 + 80);
  const height = 270;
  const left = 48;
  const right = 20;
  const mid = 128;
  const topRoom = 93;
  const bottomRoom = 83;
  const maxFlow = Math.max(1, ...rows.flatMap((row) => [row.received + row.receivable, row.paid + row.payable]));
  const maxCumulative = Math.max(1, ...rows.map((row) => Math.abs(row.cumulative)));
  const groupWidth = (width - left - right) / rows.length;
  const barWidth = Math.min(25, groupWidth * 0.48);
  const x = (index: number) => left + groupWidth * index + groupWidth / 2;
  const cumulativeY = (value: number) => mid - value / maxCumulative * 67;
  const linePoints = rows.map((row, index) => `${x(index).toFixed(1)},${cumulativeY(row.cumulative).toFixed(1)}`).join(" ");

  return <>
    <div className="v20-legend">
      <span><i style={{ borderColor: "#0f8b72" }} />Recebido</span>
      <span><i style={{ borderColor: "#83c5bc" }} />A receber</span>
      <span><i style={{ borderColor: "#bf4b4b" }} />Realizado</span>
      <span><i style={{ borderColor: "#e2a44e" }} />A realizar</span>
      <span><i style={{ borderColor: "#20333d" }} />Saldo acumulado</span>
    </div>
    <div className="v20-cash-scroll">
      <div className="v20-cash-svg" style={{ minWidth: width }}>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Fluxo de caixa mensal">
          <line x1={left} y1={mid} x2={width - right} y2={mid} className="v20-cash-axis" />
          <text x={left - 7} y={mid - 6} textAnchor="end" className="v20-chart-axis-label">Entradas</text>
          <text x={left - 7} y={mid + 15} textAnchor="end" className="v20-chart-axis-label">Saídas</text>
          {rows.map((row, index) => {
            const receivedHeight = row.received / maxFlow * topRoom;
            const receivableHeight = row.receivable / maxFlow * topRoom;
            const paidHeight = row.paid / maxFlow * bottomRoom;
            const payableHeight = row.payable / maxFlow * bottomRoom;
            const xx = x(index);
            return <g key={row.key}>
              <rect x={xx - barWidth / 2} y={mid - receivedHeight} width={barWidth} height={receivedHeight} rx="3" className="v20-bar-received"><title>{`${row.label} · recebido: ${money(row.received)}`}</title></rect>
              <rect x={xx - barWidth / 2} y={mid - receivedHeight - receivableHeight} width={barWidth} height={receivableHeight} rx="3" className="v20-bar-receivable"><title>{`${row.label} · a receber: ${money(row.receivable)}`}</title></rect>
              <rect x={xx - barWidth / 2} y={mid} width={barWidth} height={paidHeight} rx="3" className="v20-bar-paid"><title>{`${row.label} · realizado: ${money(row.paid)}`}</title></rect>
              <rect x={xx - barWidth / 2} y={mid + paidHeight} width={barWidth} height={payableHeight} rx="3" className="v20-bar-payable"><title>{`${row.label} · a realizar: ${money(row.payable)}`}</title></rect>
              <text x={xx} y={height - 11} textAnchor="middle" className="v20-chart-month-label">{row.label}</text>
            </g>;
          })}
          <polyline points={linePoints} className="v20-cumulative-line" />
          {rows.map((row, index) => <circle key={row.key} cx={x(index)} cy={cumulativeY(row.cumulative)} r="3.2" className="v20-cumulative-point"><title>{`${row.label} · saldo acumulado: ${money(row.cumulative)}`}</title></circle>)}
          {rows.map((row, index) => {
            const receivedHeight = row.received / maxFlow * topRoom;
            const receivableHeight = row.receivable / maxFlow * topRoom;
            const paidHeight = row.paid / maxFlow * bottomRoom;
            const payableHeight = row.payable / maxFlow * bottomRoom;
            const labels = [
              { key: "received", name: "Recebido", value: row.received, anchor: mid - receivedHeight / 2, color: "#086852" },
              { key: "receivable", name: "A receber", value: row.receivable, anchor: mid - receivedHeight - receivableHeight / 2, color: "#34766d" },
              { key: "paid", name: "Realizado", value: row.paid, anchor: mid + paidHeight / 2, color: "#a63636" },
              { key: "payable", name: "A realizar", value: row.payable, anchor: mid + paidHeight + payableHeight / 2, color: "#986016" },
              { key: "cumulative", name: "Saldo acumulado", value: row.cumulative, anchor: cumulativeY(row.cumulative), color: "#20333d" },
            ].filter(label => label.value !== 0 || label.key === "cumulative")
              .map(label => ({ ...label, y: label.anchor + (label.key === "cumulative" ? -12 : 3) }))
              .sort((a, b) => a.y - b.y);
            // Reserve a separate text row for every nonzero segment, even when a bar is tiny.
            const gap = 18;
            for (let i = 0; i < labels.length; i++) {
              labels[i].y = Math.max(labels[i].y, i ? labels[i - 1].y + gap : 18);
            }
            for (let i = labels.length - 1; i >= 0; i--) {
              labels[i].y = Math.min(labels[i].y, i < labels.length - 1 ? labels[i + 1].y - gap : height - 37);
            }
            return <g key={`values-${row.key}`} className="v20-cash-values">
              {labels.map(label => <g key={label.key}>
                {Math.abs(label.y - (label.anchor + (label.key === "cumulative" ? -12 : 3))) > 6 ? <path d={`M ${x(index) + barWidth / 2 + 2} ${label.anchor} h 27 V ${label.y - 3} h -5`} fill="none" stroke={label.color} className="v20-cash-value-guide" /> : null}
                <text x={x(index)} y={label.y} textAnchor="middle" className={`v20-cash-value ${label.key === "cumulative" ? "balance" : ""}`} fill={label.color}>
                  <title>{`${row.label} · ${label.name}: ${money(label.value)}`}</title>
                  {new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 2 }).format(label.value)}
                </text>
              </g>)}
            </g>;
          })}
        </svg>
      </div>
    </div>
    <p className="v20-cash-value-note">Valores em reais, abreviados em mil, mi ou bi. Passe o mouse sobre cada valor para ver o total exato.</p>
  </>;
}

export function CommercialSummary({
  sold,
  total,
  available,
  reserved,
  barter,
  vgvSold,
  vgvAvailable,
  money,
}: {
  sold: number;
  total: number;
  available: number;
  reserved: number;
  barter: number;
  vgvSold: number;
  vgvAvailable: number;
  money: (value: number) => string;
}) {
  if (!total) return <div className="v20-empty">Cadastre as unidades privativas para acompanhar vendas e VGV.</div>;
  const ratio = clamp(sold / total * 100);
  const style = { background: `conic-gradient(#0f8b72 0 ${ratio}%,#dfe6e8 ${ratio}% 100%)` } as CSSProperties;

  return <div className="v20-commercial">
    <div className="v20-donut" style={style}><div className="v20-donut-center"><b>{Math.round(ratio)}%</b><small>vendido</small></div></div>
    <div className="v20-stat-list">
      <div className="v20-stat"><span>Unidades</span><b>{sold} / {total}</b></div>
      <div className="v20-stat"><span>Disponíveis para venda</span><b>{available} un.</b></div>
      <div className="v20-stat"><span>Reservadas</span><b>{reserved} un.</b></div>
      <div className="v20-stat"><span>Permutas</span><b>{barter} un.</b></div>
      <div className="v20-stat"><span>VGV vendido</span><b>{money(vgvSold)}</b></div>
      <div className="v20-stat"><span>VGV disponível</span><b>{money(vgvAvailable)}</b></div>
    </div>
  </div>;
}

export function StageProgress({ rows }: { rows: StageProgressRow[] }) {
  return rows.length ? <div className="v20-stage-list">{rows.map((row) => <div className="v20-stage" key={row.key}>
    <div className="v20-stage-top"><span>{row.label}</span><b className={row.actual + 2 < row.planned ? "v20-down" : ""}>{row.actual.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</b></div>
    <div className="v20-rail"><div className="v20-fill" style={{ width: `${clamp(row.actual)}%` }} /><div className="v20-marker" style={{ left: `${clamp(row.planned)}%` }} title={`Previsto ${row.planned.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`} /></div>
  </div>)}</div> : <div className="v20-empty">As etapas aparecerão quando o cronograma tiver atividades e medições.</div>;
}

export function BudgetSummary({ summary, unavailable, projectSelected, money }: {
  summary: DashboardBudget | null; unavailable: boolean; projectSelected: boolean; money: (value: number) => string;
}) {
  if (!summary) return <div className="v20-empty" role="status">{unavailable ? "Orçamento temporariamente indisponível. Atualize a página para tentar novamente." : !projectSelected ? "Selecione um empreendimento para acompanhar seu orçamento total." : "Orçamento não disponível."}</div>;
  const value = (amount: number | null) => amount === null ? "—" : money(amount);
  const { total, paid, committed, remaining } = summary;
  const denominator = Math.max(total ?? 0, (paid ?? 0) + (committed ?? 0), 1);
  const paidPct = (paid ?? 0) / denominator * 100;
  const committedPct = (committed ?? 0) / denominator * 100;
  const remainingPct = Math.max(0, remaining ?? 0) / denominator * 100;
  return <>
    <div className="v20-budget-total"><span>Orçamento total</span><strong>{value(total)}</strong></div>
    <div className="v20-budget-table-scroll">
      <table className="v20-budget-table" aria-label="Orçamento, pago e comprometido por grupo">
        <thead><tr><th scope="col">Grupo</th><th scope="col">Orçado</th><th scope="col">Pago</th><th scope="col">Comprometido<br />a pagar</th><th scope="col">Saldo</th></tr></thead>
        <tbody>{summary.rows.map(row => <tr key={row.key}><th scope="row">{row.label}</th><td>{value(row.budget)}</td><td>{value(row.paid)}</td><td>{value(row.committed)}</td><td className={row.balance !== null && row.balance < 0 ? "v20-down" : ""}>{value(row.balance)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">Total</th><td>{value(total)}</td><td>{value(paid)}</td><td>{value(committed)}</td><td className={remaining !== null && remaining < 0 ? "v20-down" : ""}>{value(remaining)}</td></tr></tfoot>
      </table>
    </div>
    {total !== null && paid !== null && committed !== null ? <>
      <div className="v20-budget-stack" aria-label="Distribuição do orçamento total">
        <i className="paid" style={{ width: `${paidPct}%` }}>{paidPct > 8 ? `${Math.round(paidPct)}%` : ""}</i>
        <i className="committed" style={{ width: `${committedPct}%` }}>{committedPct > 8 ? `${Math.round(committedPct)}%` : ""}</i>
        <i className="remaining" style={{ width: `${remainingPct}%` }}>{remainingPct > 8 ? `${Math.round(remainingPct)}%` : ""}</i>
      </div>
      <div className="v20-legend"><span><i style={{ borderColor: "#0f8b72" }} />Pago</span><span><i style={{ borderColor: "#d79a2b" }} />Comprometido a pagar</span><span><i style={{ borderColor: "#cbd4d8" }} />Saldo disponível</span></div>
    </> : null}
    <p className="v20-budget-note">Demais custos: terreno, projetos, outorga, vendas, impostos, administração e outros. Comprometido: saldo dos títulos lançados a pagar. Saldo: orçado menos pago e comprometido.</p>
    {summary.warnings.map(warning => <p className="v20-budget-note v20-flat" key={warning}>{warning}</p>)}
  </>;
}

export function CriticalPoints({ risks }: { risks: DashboardRisk[] }) {
  const rows = risks.length ? risks : [{ id: "healthy", severity: "low" as const, title: "Nenhum ponto crítico automático", description: "Os indicadores atuais não apontam desvios relevantes ou pendências vencidas." }];
  return <div>{rows.slice(0, 4).map((risk) => {
    const content = <div className={`v20-risk ${risk.severity}`}>
      <div className="v20-risk-head"><b>{risk.title}</b><span className="v20-risk-tag">{risk.severity === "high" ? "Alto" : risk.severity === "medium" ? "Atenção" : "Ok"}</span></div>
      <p>{risk.description}</p>
    </div>;
    return risk.href ? <Link prefetch={false} className="v20-risk-link" key={risk.id} href={risk.href}>{content}</Link> : <div key={risk.id}>{content}</div>;
  })}</div>;
}

export function compactDashboardMoney(value: number) {
  return compactMoney(value);
}
