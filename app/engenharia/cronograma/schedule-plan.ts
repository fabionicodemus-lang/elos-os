import { frontKey } from "./schedule-groups.mjs";
import { rescheduleFromMove, type CalendarException } from "./schedule-cascade.mjs";
import type { CalendarMode } from "./schedule-calendar";
import type { ScheduleWorkbenchActivity, ScheduleWorkbenchDependency } from "./schedule-workbench";

export type ScheduleMove = { movedId: string; memberIds?: string[]; newStart: string; newDuration: number; cascade: boolean };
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
  const ids = move.memberIds === undefined ? [movedId] : move.memberIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > grid.activities.length || ids[0] !== movedId ||
      new Set(ids).size !== ids.length) return { error: "Seleção de serviços inválida.", changes: [] };
  const anchors = new Set(ids);
  const members = grid.activities.filter(a => anchors.has(a.id));
  if (members.length !== ids.length || (ids.length > 1 && members.some(a => frontKey(a) !== frontKey(task)))) {
    return { error: "Selecione serviços da mesma frente, no mesmo local e período.", changes: [] };
  }
  if (grid.calendarMode === "unavailable") return { error: "Calendário indisponível.", changes: [] };
  if (task.planned_start === newStart && task.duration_days === newDuration) return { error: null, changes: [] };
  const execution = base.status === "approved";
  const result = rescheduleFromMove({
    activities: grid.activities, dependencies: grid.dependencies, exceptions: grid.exceptions,
    movedId, memberIds: ids, newStart, newDuration, workOnSaturday: base.work_on_saturday,
    // Na elaboração o banco sempre propaga as dependências.
    cascade: !execution || move.cascade === true,
  });
  const changed = new Set(result.changed);
  const changes = result.activities.filter(a => changed.has(a.id));
  if (ids.length > 1 && changes.length && members.some(a => !changed.has(a.id))) {
    return { changes, error: "Confira a duração dos serviços da frente antes de gravar." };
  }
  // A edição de rascunhos depende do gatilho de propagação do módulo de calendário.
  if (!execution && changes.some(c => !anchors.has(c.id)) && grid.calendarMode === "weekly") {
    return { changes, error: "Ajuste as sucessoras antes de mover esta atividade. A propagação automática não está disponível nesta base." };
  }
  const locked = grid.activities.find(a => changed.has(a.id) && a.locked);
  if (locked) return { changes, error: `${locked.code} · ${locked.locked}` };
  const batchCorrection = ids.length > 1 && changes.every(c => anchors.has(c.id)) &&
    members.every(a => a.measuredToday && a.batchReplan);
  if (execution && changes.length > 1 && !batchCorrection && grid.activities.some(a => changed.has(a.id) && a.measuredToday)) {
    return { changes, error: "Já há registro de hoje na cadeia. Desmarque as sucessoras ou revise as datas em Execução." };
  }
  return { changes, error: null };
}
