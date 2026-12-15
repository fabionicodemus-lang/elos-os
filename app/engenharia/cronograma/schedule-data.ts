import { createHash } from "node:crypto";
import { fetchAllRows } from "@/lib/supabase-pagination";
import { calendarMode } from "./schedule-calendar";
import { workdayCount, type CalendarException } from "./schedule-cascade.mjs";
import type { ScheduleWorkbenchActivity, ScheduleWorkbenchDependency } from "./schedule-workbench";

type Database = Awaited<ReturnType<typeof import("@/lib/workspace").requireCompanyPermission>>["supabase"];
type Measurement = {
  id: string; activity_id: string; measurement_date: string; updated_at: string; voided_at: string | null;
  current_start: string; current_finish: string; actual_start: string | null; actual_finish: string | null;
  progress_percent: number; actual_cost: number; actual_quantity: number; team_count: number | null; notes: string | null;
};
type Base = { id: string; status: string; work_on_saturday: boolean };

export const replanNote = "Reprogramação pelo cronograma. Avanço e custos preservados.";

export function scheduleToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

// A página, a simulação e a gravação usam a mesma revisão da mesma obra.
// Quantidades, notas e custos da medição permanecem no servidor.
export async function loadScheduleData(db: Database, company: string, project: string, base: Base, today: string) {
  const execution = base.status === "approved";
  const [tasks, links, calendar, history] = await Promise.all([
    fetchAllRows<ScheduleWorkbenchActivity>(async (from, to) => {
      const { data, error } = await db.from("engineering_schedule_activities")
        .select("id, baseline_id, service_id, location_id, code, name, unit_snapshot, quantity_snapshot, productivity_per_team_day, team_count, duration_days, planned_start, planned_finish, planned_cost, sort_order, planning_status, source, notes, record_status, updated_at")
        .eq("company_id", company).eq("project_id", project).eq("baseline_id", base.id).eq("record_status", "active")
        .order("planned_start").order("sort_order").order("id").range(from, to);
      return { data, error };
    }),
    fetchAllRows<ScheduleWorkbenchDependency>(async (from, to) => {
      const { data, error } = await db.from("engineering_schedule_dependencies")
        .select("baseline_id, predecessor_id, successor_id, relation_type, lag_days")
        .eq("company_id", company).eq("project_id", project).eq("baseline_id", base.id).order("id").range(from, to);
      return { data, error };
    }),
    fetchAllRows<CalendarException>(async (from, to) => {
      const { data, error } = await db.from("engineering_schedule_calendar_exceptions")
        .select("exception_date, exception_type, name").eq("company_id", company).eq("project_id", project)
        .order("exception_date").range(from, to);
      return { data, error };
    }),
    execution ? fetchAllRows<Measurement>(async (from, to) => {
      const { data, error } = await db.from("engineering_schedule_progress_measurements")
        .select("id, activity_id, measurement_date, updated_at, voided_at, current_start, current_finish, actual_start, actual_finish, progress_percent, actual_cost, actual_quantity, team_count, notes")
        .eq("company_id", company).eq("project_id", project).eq("baseline_id", base.id)
        .order("measurement_date").order("id").range(from, to);
      return { data, error };
    }) : { data: [], error: null },
  ]);
  const mode = calendarMode(calendar.error, calendar.data.length);
  const exceptions = mode === "exceptions" ? calendar.data : [];
  const failure = tasks.error ? "atividades" : history.error ? "medições"
    : links.error ? "dependências" : mode === "unavailable" ? "calendário" : null;
  const error = tasks.error || history.error || links.error || (mode === "unavailable" ? calendar.error : null);
  if (failure) console.error("[cronograma] Falha de leitura", failure, error?.code ?? "conexão");

  const latest = new Map<string, Measurement>();
  const blocked = new Set<string>();
  for (const row of history.error ? [] : history.data) {
    if (row.measurement_date > today || row.voided_at) {
      if (row.measurement_date === today || (!row.voided_at && row.measurement_date > today)) blocked.add(row.activity_id);
    } else latest.set(row.activity_id, row);
  }
  const activities = (tasks.error || history.error ? [] : tasks.data).map((a): ScheduleWorkbenchActivity => {
    const m = latest.get(a.id);
    const locked = blocked.has(a.id) ? "Há medição futura ou anulada hoje. Confira o histórico em Execução."
      : m && (Number(m.progress_percent) >= 100 || m.actual_finish) ? "Atividade concluída." : null;
    if (!m) return { ...a, locked };
    const start = m.current_start, finish = m.current_finish;
    return {
      ...a, locked, progress: Number(m.progress_percent), measuredToday: m.measurement_date === today,
      batchReplan: m.measurement_date === today && m.notes === replanNote,
      baseStart: a.planned_start, baseFinish: a.planned_finish, baseDuration: a.duration_days,
      planned_start: start, planned_finish: finish,
      duration_days: workdayCount(start, finish, base.work_on_saturday, exceptions),
    };
  });
  const version = createHash("sha256").update(JSON.stringify([
    company, project, base.id, base.status, base.work_on_saturday, today,
    tasks.data, links.data, mode, exceptions, history.data.map(m => [m.id, m.updated_at, m.voided_at]),
  ])).digest("hex");
  return {
    activities, dependencies: links.error ? [] : links.data, exceptions, calendarMode: mode, latest, version,
    error, failure,
  };
}
