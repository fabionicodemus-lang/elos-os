"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ScheduleSummary } from "@/lib/forecast/schedule-summary.mjs";
import "./schedule-forecast.css";

const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const monthFmt = new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" });
export const money = (value: number) => reais.format(value);
export const monthName = (key: string) => monthFmt.format(new Date(key + "-01T12:00:00Z")).replace(". de ", "/");
export const modes = { schedule: "Cronograma", payment_plan: "Parcelas", fixed_term: "Prazo fixo" };

export function ScheduleForecast({ data, baseline, scheduled, openService, initialMonth }: {
  initialMonth?: string;
  data: ScheduleSummary; baseline: string; scheduled: string[]; openService?: (id: string) => void;
}) {
  const { months, services } = data;
  const current = data.asOf.slice(0, 7);
  const [selected, select] = useState(() => (months.find(m => m.key === initialMonth) ?? months.find(m => m.key >= current) ?? months.at(-1))?.key);
  const [mode, setMode] = useState("all");
  const [query, setQuery] = useState("");
  const track = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (track.current && active.current) {
      track.current.scrollLeft = active.current.offsetLeft - track.current.clientWidth / 3;
    }
  }, [selected]);
  const month = months.find(m => m.key === selected);
  const max = Math.max(1, ...months.map(m => m.projected));
  const ids = new Set(scheduled);
  const rows = services.flatMap(s => {
    const value = s.monthly.find(m => m.key === selected);
    if (!value || (mode !== "all" && s.financialMode !== mode)) return [];
    if (!(`${s.code} ${s.name}`).toLowerCase().includes(query.trim().toLowerCase())) return [];
    return [{ ...s, ...value }];
  }).sort((a, b) => b.projected - a.projected);
  if (!month) return <div className="prevision-empty">Sem valores distribuídos nesta linha de base.</div>;
  return <section className="forecast-monthly-panel sf-panel">
    <header>
      <div><span>Composição mensal · R$</span><h2>Previsão por mês de pagamento</h2></div>
      <div className="sf-legend"><span>Realizado</span><span>Comprometido</span><span>A comprometer</span></div>
    </header>
    <div className="sf-track" ref={track} aria-label="Selecionar mês da previsão">
      {months.map(m => <button type="button" key={m.key} ref={selected === m.key ? active : undefined}
        aria-pressed={selected === m.key} onClick={() => select(m.key)} title={`${monthName(m.key)} · ${money(m.projected)}`}>
        <b>{compact.format(m.projected)}</b>
        <span>{(["actual", "committed", "toCommit"] as const).map(key =>
          <i key={key} style={{ height: Math.max(0, 100 * m[key] / max) + "%" }} />)}</span>
        <strong>{monthName(m.key)}</strong>
      </button>)}
    </div>
    <div className="sf-values">
      <div><span>Total de {monthName(month.key)}</span><strong>{money(month.projected)}</strong></div>
      <div><span>Realizado</span><strong>{money(month.actual)}</strong></div>
      <div><span>Comprometido</span><strong>{money(month.committed)}</strong></div>
      <div><span>A comprometer</span><strong>{money(month.toCommit)}</strong></div>
    </div>
    <p>O fluxo de caixa recebe {money(month.engineeringProjected)} de projeção da Engenharia. Os títulos em aberto entram em Contas a Pagar.</p>
    <header>
      <h3>Serviços de {monthName(month.key)}</h3>
      <div className="sf-fields">
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar serviço" aria-label="Buscar serviço no mês" />
        <select aria-label="Origem da previsão" value={mode} onChange={e => setMode(e.target.value)}>
          <option value="all">Todas as origens</option>
          {Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
    </header>
    <div className="registry-table-wrap sf-services">
      <table className="registry-table">
        <thead><tr><th>Serviço</th><th>Origem</th><th>Realizado</th><th>Comprometido</th><th>A comprometer</th><th>Total do mês</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <td>
            <strong>{row.code} {row.name}</strong>
            {ids.has(row.id) ? openService
              ? <button type="button" onClick={() => openService(row.id)}>Ver no cronograma →</button>
              : <Link prefetch={false} href={`/engenharia/cronograma?baseline=${baseline}&service=${row.id}`}>Ver no cronograma →</Link>
              : row.financialMode === "schedule" && row.toCommit > 0 ? <small>Sem atividade vinculada</small> : null}
          </td>
          <td>{modes[row.financialMode]}</td>
          <td>{money(row.actual)}</td><td>{money(row.committed)}</td><td>{money(row.toCommit)}</td><td><b>{money(row.projected)}</b></td>
        </tr>)}</tbody>
      </table>
      {!rows.length && <p>Nenhum serviço com valor neste mês e filtro.</p>}
    </div>
    {(mode !== "all" || query.trim()) && <p>Subtotal dos {rows.length} serviços filtrados · {money(rows.reduce((total, row) => total + row.projected, 0))}</p>}
  </section>;
}
