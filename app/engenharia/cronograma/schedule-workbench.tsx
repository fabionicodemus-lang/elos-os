"use client";

import dynamic from "next/dynamic";
import type { OpenPlan } from "./planning-panel";
import "./planning.css";
import { formatTeams, teamPeaks } from "./schedule-teams";
import { serviceVisual } from "./schedule-visual";
import Link from "next/link";
import type { CalendarMode } from "./schedule-calendar";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import {
  generateScheduleFromTakeoffs,
  approveAllScheduleActivities,
} from "./actions";
import type { CalendarException } from "./schedule-cascade.mjs";
import type { Level } from "./schedule-groups.mjs";
import { ScheduleBoard } from "./schedule-board";
import { FinanceView } from "./schedule-review";
import {
  ScheduleActivityCreateDialog,
  ScheduleBaselineCreateDialog,
  ScheduleImportHtmlDialog,
  type ScheduleActivityData,
  type ScheduleBudgetOption,
  type ScheduleDependencyData,
  type ScheduleLocationOption,
  type ScheduleServiceOption,
} from "./schedule-dialogs";
import { buildScheduleHtml } from "./schedule-portable.mjs";

const PlanningPanel = dynamic(() => import("./planning-panel").then(m => m.PlanningPanel), { ssr:false,loading:()=> <span role="status">Abrindo planejamento…</span> });
export type ScheduleWorkbenchBaseline = {
  id: string;
  budget_id: string;
  code: string;
  name: string;
  version: string;
  start_date: string;
  work_on_saturday: boolean;
  status: "draft" | "review" | "approved" | "archived";
  notes: string | null;
  updated_at: string;
};

export type ScheduleWorkbenchActivity = ScheduleActivityData & {
  packageName?: string; packageColor?: string; milestone?: boolean; restriction?: string;
  baseline_id: string; updated_at: string; baseStart?: string; baseFinish?: string; baseDuration?: number;
  progress?: number; locked?: string | null; measuredToday?: boolean; batchReplan?: boolean;
};
export type ScheduleWorkbenchDependency = ScheduleDependencyData & { baseline_id: string };

const baselineStatusLabels: Record<ScheduleWorkbenchBaseline["status"], string> = {
  draft: "Planejamento aberto",
  review: "Em revisão",
  approved: "Linha de base ativa",
  archived: "Arquivada",
};

function parseDate(value: string) {
  return new Date(`${value.slice(0, 10)}T12:00:00Z`);
}

function isoDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

function addDays(value: Date, days: number) {
  const result = new Date(value);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function startOfWeek(value: Date) {
  const result = new Date(value);
  const day = result.getUTCDay();
  result.setUTCDate(result.getUTCDate() - (day === 0 ? 6 : day - 1));
  return result;
}

function dateBR(value: string | Date | null | undefined) {
  if (!value) return "—";
  const date = typeof value === "string" ? parseDate(value) : value;
  return new Intl.DateTimeFormat("pt-BR").format(date);
}

function downloadBlob(filename: string, blob: Blob) {
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(href);
}

function downloadJson(filename: string, payload: unknown) {
  downloadBlob(filename, new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" }));
}

function buildTimeline(activities: ScheduleWorkbenchActivity[], baseline: ScheduleWorkbenchBaseline | null) {
  const active = activities.filter((activity) => activity.record_status === "active");
  const defaultStart = baseline?.start_date ? parseDate(baseline.start_date) : new Date();
  const minDate = active.reduce((minimum, activity) => {
    const current = parseDate(activity.planned_start);
    return current < minimum ? current : minimum;
  }, defaultStart);
  const maxDate = active.reduce((maximum, activity) => {
    const current = parseDate(activity.planned_finish);
    return current > maximum ? current : maximum;
  }, addDays(defaultStart, 84));
  const start = startOfWeek(minDate);
  const finish = addDays(startOfWeek(maxDate), 6);
  const weeks: Date[] = [];
  for (let current = new Date(start); current <= finish; current = addDays(current, 7)) weeks.push(current);
  return { start, finish, weeks };
}

function TeamView({ activities, services, timeline }: {
  activities: ScheduleWorkbenchActivity[];
  services: ScheduleServiceOption[];
  timeline: ReturnType<typeof buildTimeline>;
}) {
  const serviceMap = new Map(services.map((service) => [service.id, service]));
  const active = activities.filter(activity => activity.record_status === "active");
  const byService = new Map<string, ScheduleWorkbenchActivity[]>();
  for (const task of active) {
    const id = task.service_id ?? "";
    if (!byService.has(id)) byService.set(id, []);
    byService.get(id)!.push(task);
  }
  const rows = [...byService].map(([serviceId, tasks]) => ({
    serviceId, service: serviceMap.get(serviceId), ...teamPeaks(tasks, timeline.weeks),
  })).sort((a, b) => (b.peak - a.peak) || (a.service?.code ?? "").localeCompare(b.service?.code ?? ""));
  // Os máximos de dois serviços podem ocorrer em dias diferentes da mesma semana.
  const total = teamPeaks(active, timeline.weeks);
  const busyIndex = total.peak ? total.weekly.indexOf(total.peak) : -1;

  return (
    <div className="prevision-panel-page">
      <div className="prevision-card prevision-span-12">
        <div className="prevision-big-kpis">
          <div><span>Serviços planejados</span><strong>{rows.filter(row => row.serviceId).length}</strong></div>
          <div><span>Maior pico de um serviço</span><strong>{formatTeams(Math.max(0, ...rows.filter(row => row.serviceId).map(row => row.peak)))} equipes</strong></div>
          <div><span>Semana mais carregada</span><strong>{timeline.weeks[busyIndex] ? dateBR(timeline.weeks[busyIndex]) : "—"}</strong></div>
          <div><span>Total de equipes no pico</span><strong>{formatTeams(total.peak)}</strong></div>
        </div>
      </div>
      <div className="prevision-card prevision-span-12">
        <h2>Dimensionamento semanal de equipes</h2>
        <div className="prevision-teams-wrap">
          <table>
            <thead><tr><th>Serviço</th>{timeline.weeks.map((week) => <th key={isoDate(week)}>{dateBR(week)}</th>)}</tr></thead>
            <tbody>
              <tr><td><strong>Pico simultâneo da obra</strong><span>Maior efetivo no mesmo dia</span></td>
                {total.weekly.map((value, index) => <td key={index}><strong>{value ? formatTeams(value) : "—"}</strong></td>)}
              </tr>
              {rows.map((row) => (
              <tr key={row.serviceId}><td><strong>{serviceVisual(row.service).abbreviation}</strong><span>{row.service?.description ?? "Sem serviço"}</span></td>
                {row.weekly.map((value, index) => <td key={`${row.serviceId}-${index}`} className={value > 0 ? "active" : ""}>{value ? formatTeams(value) : "—"}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SchedulePrevisionWorkbench({
  today, version, canMove, canCreate, exceptions, initialService, calendarMode, incomplete,
  projectId, projectName,
  baselines,
  selectedBaseline,
  budgets,
  activities,
  dependencies,
  services,
  locations,
  canManage,
  defaultStartDate = null,
}: {
  calendarMode: CalendarMode; incomplete: boolean;
  canCreate: boolean; today: string; version: string; canMove: boolean; exceptions: CalendarException[]; initialService: string;
  projectId:string; projectName: string;
  baselines: ScheduleWorkbenchBaseline[];
  selectedBaseline: ScheduleWorkbenchBaseline | null;
  budgets: ScheduleBudgetOption[];
  activities: ScheduleWorkbenchActivity[];
  dependencies: ScheduleWorkbenchDependency[];
  services: ScheduleServiceOption[];
  locations: ScheduleLocationOption[];
  canManage: boolean;
  defaultStartDate?: string | null;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"gantt" | "lob" | "teams" | "finance" | "calendar">("lob");
  const [month, setMonth] = useState<string>();
  const [level, setLevel] = useState<Level>("front");
  const [service, setService] = useState(initialService);
  const activeActivities = activities;
  const serviceMap = useMemo(() => new Map(services.map(item => [item.id, item])), [services]);
  const timeline = useMemo(() => buildTimeline(activeActivities, selectedBaseline), [activeActivities, selectedBaseline]);
  const activityVisual = (activity: ScheduleWorkbenchActivity) => serviceVisual(serviceMap.get(activity.service_id ?? ""), activity.name);
  const base = selectedBaseline;
  const [panel,openPanel]=useState<OpenPlan|null>(null);
  const target=budgets.find(b=>b.id===base?.budget_id)??budgets[0]??{id:"",code:"",version:"",name:""};
  const tools=canCreate&&!incomplete&&!!projectId;

  const planning = canManage && base?.status !== "approved" && base?.status !== "archived";

  const activityCodeById = useMemo(() => new Map(activities.map((activity) => [activity.id, activity.code])), [activities]);

  function exportHtml() {
    const model = {
      meta: {
        baselineId: selectedBaseline?.id ?? null,
        baselineCode: selectedBaseline?.code ?? null,
        baselineVersion: selectedBaseline?.version ?? null,
        budgetId: selectedBaseline?.budget_id ?? null,
        projectName,
        workOnSaturday: selectedBaseline?.work_on_saturday ?? false,
        startDate: selectedBaseline?.start_date ?? null,
        exportedAt: new Date().toISOString(),
      },
      locations: locations.map((location) => ({ id: location.id, code: location.code, name: location.name })),
      services: services.map((service) => ({ id: service.id, code: service.code, description: service.description })),
      activities: activeActivities.map((activity) => {
        const visual = activityVisual(activity);
        return {
          code: activity.code,
          name: activity.name,
          serviceId: activity.service_id,
          locationId: activity.location_id,
          plannedStart: activity.baseStart ?? activity.planned_start,
          plannedFinish: activity.baseFinish ?? activity.planned_finish,
          durationDays: activity.baseDuration ?? activity.duration_days,
          teamCount: activity.team_count,
          productivity: activity.productivity_per_team_day,
          quantity: activity.quantity_snapshot,
          plannedCost: activity.planned_cost,
          planningStatus: activity.planning_status,
          color: visual.color,
          textColor: visual.textColor,
          abbr: visual.abbreviation,
        };
      }),
      dependencies: dependencies
        .map((dependency) => ({
          predecessorCode: activityCodeById.get(dependency.predecessor_id) ?? "",
          successorCode: activityCodeById.get(dependency.successor_id) ?? "",
          relationType: dependency.relation_type,
          lagDays: dependency.lag_days,
        }))
        .filter((dependency) => dependency.predecessorCode && dependency.successorCode),
    };
    downloadBlob(`cronograma-${selectedBaseline?.code ?? "elos"}.html`, new Blob([buildScheduleHtml(model)], { type: "text/html;charset=utf-8" }));
  }

  function viewService(id: string) {
    setService(id);
    setTab("gantt");
  }

  return (
    <section className="prevision-workbench">
      <header className="prevision-appbar sb-nav">
        <nav aria-label="Visões do cronograma">
          {(["gantt", "lob", "teams", "finance", "calendar"] as const).map((item, index) => (
            <button key={item} type="button" className={tab === item ? "active" : ""} aria-pressed={tab === item}
              onClick={() => { setMonth(undefined); setTab(item); }}>{["Gantt", "Linha de balanço", "Equipes", "Previsão financeira", "Calendário"][index]}</button>
          ))}
        </nav>
        {base && <details className="sb-actions">
          <summary>Mais ações</summary>
          <div>
            {canCreate && <ScheduleBaselineCreateDialog budgets={budgets} defaultStartDate={defaultStartDate} />}
            {planning && !activities.length && <form action={generateScheduleFromTakeoffs}>
              <input type="hidden" name="baseline_id" value={base.id} /><button type="submit">Gerar do orçamento</button>
            </form>}
            {planning && <ScheduleImportHtmlDialog baselineId={base.id} />}
            {planning && activities.some(a => a.planning_status !== "approved") && <form action={approveAllScheduleActivities}>
              <input type="hidden" name="baseline_id" value={base.id} />
              <ConfirmSubmitButton label="Aprovar atividades" confirmLabel="Confirmar aprovação" title="Clique novamente para aprovar as atividades." />
            </form>}
            <Link prefetch={false} href="/engenharia/levantamento">Cadastrar pavimentos</Link>
            {!incomplete && <>
              <button type="button" onClick={exportHtml}>Exportar base HTML</button>
              <button type="button" onClick={() => downloadJson(`cronograma-${base.code}.json`, {
                baseline: base, activities: activities.map(a => ({ ...a, planned_start: a.baseStart ?? a.planned_start,
                  planned_finish: a.baseFinish ?? a.planned_finish, duration_days: a.baseDuration ?? a.duration_days })),
                dependencies, locations, services,
              })}>Exportar base JSON</button>
            </>}
            {(tab === "gantt" || tab === "lob") && <button type="button" onClick={() => {
              document.body.classList.add("printing-prevision-gantt");
              window.print();
              document.body.classList.remove("printing-prevision-gantt");
            }}>Imprimir A1</button>}
          </div>
        </details>}
      </header>
      {tools && <div className="pt-tools" role="group" aria-label="Funcionalidades de planejamento">
        <button type="button" title="Habilitar edição do cronograma" onClick={()=>openPanel({tab:-1})}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3"/></svg>
          Habilitar edição</button>
        <button type="button" onClick={()=>openPanel({tab:1})}>Lotes</button>
        <button type="button" onClick={()=>openPanel({tab:0})}>Pacotes de trabalho</button>
        <button type="button" onClick={()=>openPanel({tab:2})}>+ Criar atividade</button>
        <button type="button" onClick={()=>openPanel({tab:4})}>Copiar</button>
        <button type="button" onClick={()=>openPanel({tab:5})}>Importar</button>
        <button type="button" className="pg-access" onClick={()=>openPanel({tab:8})}>☰ Funcionalidades</button>
      </div>}
      {tools && panel && <PlanningPanel {...{projectName,base,version,activities,dependencies,locations,services,exceptions,today}} project={projectId} budget={target} settings={panel} close={()=>openPanel(null)}/>}
      {base ? <>
        <div className="sb-reference">
          <select aria-label="Linha de base" value={base.id} onChange={e => { router.push(`?baseline=${e.target.value}`); }}>
            {baselines.map(b => <option key={b.id} value={b.id}>{b.code} · {b.version}</option>)}
          </select>
          <span className={base.status}>{baselineStatusLabels[base.status]}</span>
          <div>
            {planning && <ScheduleActivityCreateDialog baselineId={base.id} services={services} locations={locations} activities={activities} />}
            {base.status === "approved" && <Link prefetch={false} href={`/execucao/cronograma?baseline=${base.id}`}>Medições</Link>}
            <Link prefetch={false} href={`/engenharia/previsao-financeira?baseline=${base.id}`}>Previsão completa</Link>
          </div>
        </div>
        {(tab === "gantt" || tab === "lob") && <ScheduleBoard
          {...{ base, today, level, setLevel, version, canMove, canManage, calendarMode, exceptions, activities, dependencies, services, locations, service, setService, projectName }}
          onPackage={tools?(keys=>openPanel({tab:9,keys})):undefined}
          balance={tab === "lob"} pickMonth={value => { setMonth(value); setTab("finance"); }} />}
        {tab === "teams" && <TeamView activities={activities} services={services} timeline={timeline} />}
        {tab === "finance" && <FinanceView month={month} baseline={base.id} activities={activities} openService={viewService} />}
        {tab === "calendar" && <section className="prevision-panel-page">
          <div className="prevision-card prevision-span-12">
            <h2>Calendário da obra</h2>
            <p className="prevision-note">De segunda a {base.work_on_saturday ? "sábado" : "sexta"}.</p>
            {calendarMode === "unavailable" ? <p>Não foi possível consultar as exceções. Recarregue a página antes de editar.</p>
              : calendarMode === "weekly" ? <p>O cronograma usa a jornada semanal desta revisão. Feriados e recessos não são descontados automaticamente.</p>
              : <>
              <Link prefetch={false} className="elos-button" href="/engenharia/calendario">Abrir calendário da obra</Link>
              {exceptions.length ? <table className="prevision-table"><thead><tr><th>Data</th><th>Descrição</th><th>Jornada</th></tr></thead>
                <tbody>{exceptions.map(row => <tr key={row.exception_date}><td>{dateBR(row.exception_date)}</td><td>{row.name}</td>
                  <td>{row.exception_type === "working" ? "Trabalho excepcional" : "Não trabalhado"}</td></tr>)}</tbody></table>
                : <p>Sem exceções cadastradas.</p>}
            </>}
          </div>
        </section>}
      </> : <div className="prevision-empty-state"><strong>Nenhuma linha de base cadastrada.</strong>
        <span>Use Funcionalidades para cadastrar lotes e pacotes ou importe um cronograma.</span>
        {canCreate && <ScheduleBaselineCreateDialog budgets={budgets} defaultStartDate={defaultStartDate} />}
      </div>}
    </section>
  );
}
