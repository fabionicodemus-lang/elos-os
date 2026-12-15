import { rescheduleFromMove, type CalendarException } from "./schedule-cascade.mjs";
import type { CalendarMode } from "./schedule-calendar";
import type { ScheduleWorkbenchActivity, ScheduleWorkbenchDependency } from "./schedule-workbench";

export type ScheduleMove = { movedId: string; newStart: string; newDuration: number; cascade: boolean };
type Grid = {
  activities: ScheduleWorkbenchActivity[];
  dependencies: ScheduleWorkbenchDependency[];
  exceptions: CalendarException[];
  calendarMode?: CalendarMode;
};

export function planMove(grid: Grid, base: { status: string; work_on_saturday: boolean }, move: ScheduleMove) {
  const { newStart, newDuration, movedId } = move;
  const task = grid.activities.find(a => a.id === movedId);
  if (!task || !/^20\d\d-\d\d-\d\d$/.test(newStart) || !Number.isFinite(Date.parse(newStart)) ||
      new Date(newStart).toISOString().slice(0, 10) !== newStart ||
      !Number.isInteger(newDuration) || newDuration < 1 || newDuration > 7300) {
    return { error: "Confira o início e a duração em dias úteis.", changes: [] };
  }
  if (task.planned_start === newStart && task.duration_days === newDuration) return { error: null, changes: [] };
  const execution = base.status === "approved";
  const result = rescheduleFromMove({
    activities: grid.activities, dependencies: grid.dependencies, exceptions: grid.exceptions,
    movedId, newStart, newDuration, workOnSaturday: base.work_on_saturday,
    // Na elaboração o banco sempre propaga as dependências.
    cascade: !execution || move.cascade === true,
  });
  const changed = new Set(result.changed);
  const changes = result.activities.filter(a => changed.has(a.id));
  // A edição de rascunhos depende do gatilho de propagação do módulo de calendário.
  if (!execution && changes.length > 1 && grid.calendarMode === "weekly") {
    return { changes, error: "Ajuste as sucessoras antes de mover esta atividade. A propagação automática não está disponível nesta base." };
  }
  const locked = grid.activities.find(a => changed.has(a.id) && a.locked);
  if (locked) return { changes, error: `${locked.code} · ${locked.locked}` };
  if (execution && changes.length > 1 && grid.activities.some(a => changed.has(a.id) && a.measuredToday)) {
    return { changes, error: "Já há registro de hoje na cadeia. Desmarque as sucessoras ou revise as datas em Execução." };
  }
  return { changes, error: null };
}
