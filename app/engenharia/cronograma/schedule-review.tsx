import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { money, monthName, modes, ScheduleForecast } from "@/components/schedule-forecast";
import { moveScheduleActivity, scheduleForecast } from "./actions";
import { ScheduleActivityEditDialog } from "./schedule-dialogs";
import { planMove, type ScheduleMove } from "./schedule-plan";
import type { BoardProps } from "./schedule-board";
import type { ScheduleWorkbenchActivity } from "./schedule-workbench";

type Response = Awaited<ReturnType<typeof scheduleForecast>>;
type Preview = { version: string; move: ScheduleMove };

function useForecast(baseline: string, preview?: Preview) {
  const [result, setResult] = useState<Response & { request?: Preview }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(async () => {
      try {
        const res = await scheduleForecast(baseline, preview);
        if (live) setResult({ ...res, request: preview });
      } catch {
        if (live) setResult({ error: "Erro ao consultar a previsão.", data: null, request: preview });
      }
    }, preview ? 350 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [baseline, preview, attempt]);
  if (!result || result.request !== preview) return { status: <p role="status">Calculando previsão…</p> };
  if (!result.data) return { status: <p role="alert">{result.error} <button type="button" onClick={() => {
    setResult(undefined); retry(attempt + 1);
  }}>Tentar novamente</button></p> };
  return { data: result.data };
}

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

export function ForecastBand({ baseline, px, start, service, pick }: {
  baseline: string; px: number; start: number; service: string; pick: (month: string) => void;
}) {
  const { data, status } = useForecast(baseline);
  const selected = service ? data?.services.find(row => row.id === service) : null;
  const months = service ? selected?.monthly ?? [] : data?.months ?? [];
  const peak = Math.max(...months.map(m => m.projected), 1);
  return <div className="sb-band">
    <div className="sb-label"><strong>{selected ? selected.code || selected.name : service ? "Serviço" : "Total da obra"}</strong>
      <small>Previsão mensal · R$</small></div>
    <div className="sb-band-chart">
      {status || (!months.length ? <p>Sem valores previstos.</p> : months.map(m => {
        const first = new Date(m.key + "-01T00:00:00Z");
        const last = new Date(first);
        last.setUTCMonth(last.getUTCMonth() + 1);
        const left = (first.getTime() / 86400000 - start) * px;
        const width = (last.getTime() - first.getTime()) / 86400000 * px;
        return <button key={m.key} style={{ left, width }} type="button" onClick={() => pick(m.key)}
          title={`${monthName(m.key)} · ${money(m.projected)} · Ver composição da obra`}>
          <i style={{ height: Math.max(0, m.projected / peak) * 100 + "%" }} />
          <span>{width > 56 ? compact.format(m.projected) : ""}</span>
        </button>;
      }))}
    </div>
  </div>;
}

export function FinanceView({ baseline, activities, openService, month }: {
  month?: string;
  baseline: string; activities: ScheduleWorkbenchActivity[]; openService: (id: string) => void;
}) {
  const { data, status } = useForecast(baseline);
  return <div className="sb-finance">
    {status}
    {data && <>
      <div className="sb-subtitle">
        <strong>Custo final projetado · {money(data.totals.projectedCost)}</strong>
        <span>Prazo padrão da obra · {data.defaultDays} dias</span>
      </div>
      {!!data.warnings.length && <details><summary>{data.warnings.length === 1 ? "1 aviso da previsão" : `${data.warnings.length} avisos da previsão`}</summary>
        <ul>{data.warnings.map((text, i) => <li key={i}>{text}</li>)}</ul></details>}
      <ScheduleForecast data={data} baseline={baseline} scheduled={activities.flatMap(a => a.service_id ? [a.service_id] : [])}
        openService={openService} initialMonth={month} />
    </>}
  </div>;
}

function Impact({ baseline, preview, serviceId }: { baseline: string; preview: Preview; serviceId: string | null }) {
  const { data, status } = useForecast(baseline, preview);
  if (!data) return status;
  const rows = data.months.filter(m => m.delta);
  const rounding = Math.abs(rows.reduce((sum, m) => sum + Math.round(m.delta * 100), 0) - Math.round(data.totalDelta * 100)) / 100;
  const service = data.services.find(item => item.id === serviceId);
  return <>
    <div className="sb-subtitle">
      <strong>Impacto mensal na obra</strong>
      <span>{service ? modes[service.financialMode] : "Sem vínculo na previsão"}</span>
    </div>
    {service && service.financialMode !== "schedule" &&
      <p>Este serviço segue {service.financialMode === "payment_plan" ? "as parcelas do contrato" : "um prazo fixo"}. As sucessoras podem ter outra regra.</p>}
    {!rows.length ? <p>Sem mudança no total de cada mês. Pagamentos já feitos e títulos lançados mantêm as datas.</p> :
      <div className="sb-deltas">
        <table><thead><tr><th>Mês</th><th>Atual</th><th>Simulado</th><th>Diferença</th></tr></thead>
          <tbody>{rows.map(m => <tr key={m.key}><td>{monthName(m.key)}</td><td>{money(m.previous)}</td>
            <td>{money(m.projected)}</td><td className={m.delta > 0 ? "sb-plus" : "sb-minus"}>{m.delta > 0 ? "+" : ""}{money(m.delta)}</td>
          </tr>)}</tbody></table>
      </div>}
    {!!rows.length && <p><strong>{data.totalDelta === 0 ? "Custo total da obra preservado" : `Variação do custo total de ${money(data.totalDelta)}`}</strong>
      {rounding > 0 && <> · O arredondamento por mês gera uma diferença de {money(rounding)} na soma exibida.</>}
    </p>}
    {!!data.warnings.length && <details><summary>{data.warnings.length === 1 ? "1 aviso da previsão" : `${data.warnings.length} avisos da previsão`}</summary>
      {data.warnings.map((warning, i) => <p key={i}>{warning}</p>)}</details>}
  </>;
}

export const dateBR = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

export function ScheduleReview({ grid, initial, close, saved }: {
  grid: BoardProps; initial: ScheduleMove; close: () => void; saved: () => void;
}) {
  const { activities, base, dependencies, services, locations, version, canMove, canManage } = grid;
  const task = activities.find(a => a.id === initial.movedId)!;
  const editable = canMove && !task.locked;
  const dialog = useRef<HTMLDialogElement>(null);
  const [move, setMove] = useState(initial);
  const [saving, start] = useTransition();
  const [error, setError] = useState("");
  const plan = planMove(grid, base, move);
  const preview = useMemo(() => ({ move, version }), [move, version]);
  const updated = plan.changes.find(a => a.id === task.id);
  const timeline = new Map(plan.changes.map(a => [a.id, a.plannedFinish]));
  const end = activities.reduce((last, a) => {
    const finish = timeline.get(a.id) ?? a.planned_finish;
    return finish > last ? finish : last;
  }, "");
  const execution = base.status === "approved";
  const incoming = dependencies.filter(d => d.successor_id === task.id);
  const byId = new Map(activities.map(a => [a.id, a]));
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function save() {
    if (!editable || !updated || plan.error || saving) return;
    start(async () => {
      try {
        const result = await moveScheduleActivity({ baselineId: base.id, ...preview });
        if (result.error) setError(result.error);
        else saved();
      } catch {
        setError("Não foi possível confirmar a gravação. Recarregue a página e confira as datas.");
      }
    });
  }
  return <dialog className="sb-review" aria-labelledby="sb-edit-title" ref={dialog}
    onCancel={e => { e.preventDefault(); if (!saving) close(); }}>
    <header>
      <div><span>{task.code} · {locations.find(l => l.id === task.location_id)?.name ?? "Geral da obra"}</span>
        <h2 id="sb-edit-title">{task.name}</h2></div>
      <button type="button" onClick={close} disabled={saving} aria-label="Fechar">×</button>
    </header>
    <section>
      <div className="sb-subtitle"><strong>{money(Number(task.planned_cost))} planejados</strong>
        <span>{execution ? `${Number(task.progress ?? 0).toLocaleString("pt-BR")}% executado` : "Linha de base em elaboração"}</span></div>
      <p>{execution ? "Base aprovada" : "Datas salvas"} · {dateBR(task.baseStart ?? task.planned_start)} a {dateBR(task.baseFinish ?? task.planned_finish)}
        {execution && <> · Atual de {dateBR(task.planned_start)} a {dateBR(task.planned_finish)}</>}</p>
      {!!incoming.length && <details>
        <summary>{incoming.length === 1 ? "1 predecessora" : `${incoming.length} predecessoras`}</summary>
        {incoming.map(d => {
          const predecessor = byId.get(d.predecessor_id);
          return <p key={d.predecessor_id}>{predecessor?.code ?? "—"} · {predecessor?.name ?? "Atividade indisponível"} ({d.relation_type} {d.lag_days}d)</p>;
        })}
      </details>}
      {editable && grid.calendarMode === "weekly" && <p>Jornada de segunda a {base.work_on_saturday ? "sábado" : "sexta"}, sem desconto automático de feriados ou recessos.</p>}
      <fieldset disabled={!editable || saving}>
        <label>Início<input type="date" min="2000-01-01" max="2099-12-31" value={move.newStart}
          onChange={e => setMove({ ...move, newStart: e.target.value })} /></label>
        {grid.calendarMode !== "unavailable" && <label>Dias úteis<input type="number" min="1" max="7300" value={move.newDuration || ""}
          onChange={e => setMove({ ...move, newDuration: Number(e.target.value) })} /></label>}
        <label>Término<output>{dateBR(updated?.plannedFinish ?? task.planned_finish)}</output></label>
      </fieldset>
      {editable && execution && <label className="sb-check"><input type="checkbox" checked={move.cascade} disabled={saving}
        onChange={e => setMove({ ...move, cascade: e.target.checked })} />Reprogramar sucessoras vinculadas</label>}
      {editable && !execution && <p>O calendário e as dependências da obra são aplicados automaticamente.</p>}
      {task.locked && <p>{task.locked}</p>}
      {editable && updated && !plan.error && <>
        {updated.plannedStart !== move.newStart && <p>Início ajustado para {dateBR(updated.plannedStart)} pelo calendário da obra.</p>}
        <details><summary>{plan.changes.length === 1 ? "1 atividade afetada" : `${plan.changes.length} atividades afetadas`} · Fim da obra em {dateBR(end)}</summary>
          {plan.changes.map(c => <p key={c.id}>{byId.get(c.id)?.code} · {dateBR(c.plannedStart)} a {dateBR(c.plannedFinish)}</p>)}
        </details>
        <Impact baseline={base.id} preview={preview} serviceId={task.service_id} />
        {execution && <p>Ao salvar, a reprogramação de {dateBR(grid.today)} fica no histórico de execução. A base aprovada, os custos e o avanço são preservados.</p>}
      </>}
      {(plan.error || error) && <p role="alert">{plan.error || error}</p>}
    </section>
    <footer>
      {canManage && !execution && !updated && <ScheduleActivityEditDialog baselineId={base.id}
        activity={task} services={services} activities={activities} locations={locations} dependency={incoming[0] ?? null} />}
      <button type="button" disabled={saving} onClick={close}>{editable ? "Cancelar" : "Fechar"}</button>
      {editable && <button type="button" className="sb-primary" disabled={saving || !updated || !!plan.error} onClick={save}>
        {saving ? "Salvando…" : execution ? "Salvar reprogramação" : "Salvar datas"}</button>}
    </footer>
  </dialog>;
}
