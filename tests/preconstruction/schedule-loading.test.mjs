import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({ resolve(specifier, context, next) {
  const paths = {
    "@/lib/supabase-pagination": "../../lib/supabase-pagination.ts",
    "./schedule-calendar": "../../app/engenharia/cronograma/schedule-calendar.ts",
  };
  return next(paths[specifier] ? new URL(paths[specifier], import.meta.url).href : specifier, context);
} });
const { loadScheduleData } = await import("../../app/engenharia/cronograma/schedule-data.ts");
const { planMove } = await import("../../app/engenharia/cronograma/schedule-plan.ts");

const base = { id: "base", status: "approved", work_on_saturday: false };
const tasks = [{ id: "a", planned_start: "2027-01-04", planned_finish: "2027-01-08", duration_days: 5 }];
const measurements = [
  { id: "one", activity_id: "a", measurement_date: "2026-12-01", current_start: "2027-01-11", current_finish: "2027-01-16", progress_percent: 42 },
  { id: "two", activity_id: "a", measurement_date: "2026-12-02", voided_at: "2026-12-03" },
];
const calendar = "engineering_schedule_calendar_exceptions";
const missing = { code: "PGRST205", message: "Could not find the table 'public." + calendar + "' in the schema cache" };
const denied = { code: "42501", message: "permission denied for table " + calendar };
const holiday = { exception_date: "2027-01-13", exception_type: "non_working", name: "Feriado" };

function read({ error = null, dates = [], failAt = 0, table = calendar, revision = base } = {}) {
  const rows = {
    engineering_schedule_activities: tasks,
    engineering_schedule_dependencies: [],
    engineering_schedule_progress_measurements: measurements,
    [calendar]: dates,
  };
  const db = { from(source) {
    const where = {};
    return {
      select() { return this; }, order() { return this; },
      eq(key, value) { where[key] = value; return this; },
      async range(from, to) {
        assert.equal(where.company_id, "company");
        assert.equal(where.project_id, "project");
        if (source !== calendar) assert.equal(where.baseline_id, revision.id);
        if (error && source === table && from >= failAt) return { data: null, error };
        return { data: rows[source].slice(from, to + 1), error: null };
      },
    };
  } };
  return loadScheduleData(db, "company", "project", revision, "2026-12-15");
}

test("sem tabela de exceções, mantém base, reprogramação, avanço e jornada semanal", async () => {
  for (const code of ["PGRST205", "42P01"]) {
    const grid = await read({ error: { ...missing, code } });
    assert.equal(grid.error, null);
    assert.equal(grid.calendarMode, "weekly");
    const [task] = grid.activities;
    assert.equal(task.baseStart, "2027-01-04");
    assert.equal(task.planned_start, "2027-01-11");
    assert.equal(task.progress, 42);
    assert.equal(task.duration_days, 5);
    assert.equal(grid.latest.get("a").id, "one");
    assert.equal((await read({ error: missing, revision: { ...base, work_on_saturday: true } })).activities[0].duration_days, 6);
  }
});

test("calendário disponível prevalece, inclusive ao instalar entre a leitura e a gravação", async () => {
  const weekly = await read({ error: missing });
  const empty = await read();
  const configured = await read({ dates: [holiday] });
  assert.notEqual(weekly.version, empty.version);
  assert.notEqual(empty.version, configured.version);
  assert.equal(configured.calendarMode, "exceptions");
  assert.equal(configured.activities[0].duration_days, 4);
});

test("falhas de rede, acesso, relação diferente ou segunda página não liberam reprogramação", async () => {
  for (const options of [{ error: denied }, { error: { code: "57014", message: "timeout" } },
    { error: { ...missing, message: "another_table" } },
    { error: missing, dates: Array(1000).fill(holiday), failAt: 1000 }]) {
    const result = await read(options);
    assert.equal(result.failure, "calendário");
    assert.ok(result.error);
    assert.equal(result.calendarMode, "unavailable");
    assert.equal(result.activities[0].planned_finish, "2027-01-16");
    assert.deepEqual(result.exceptions, []);
  }
});

test("não confunde medições ou atividades indisponíveis com ausência de avanço", async () => {
  for (const table of ["engineering_schedule_progress_measurements", "engineering_schedule_activities"]) {
    const result = await read({ table, error: denied });
    assert.ok(result.error);
    assert.equal(result.activities.length, 0);
  }
  const partial = await read({ table: "engineering_schedule_dependencies", error: denied });
  assert.equal(partial.failure, "dependências");
  assert.ok(partial.error);
  assert.equal(partial.activities.length, 1);
});

test("impede propagação parcial em rascunhos antigos e preserva o lote da execução", async () => {
  const grid = await read({ error: missing, revision: { ...base, status: "draft" } });
  grid.activities.push({ ...tasks[0], id: "b" });
  grid.dependencies.push({ predecessor_id: "a", successor_id: "b", relation_type: "FS", lag_days: 0 });
  const move = { movedId: "a", newStart: "2027-02-01", newDuration: 3, cascade: true };
  assert.match(planMove(grid, { ...base, status: "draft" }, move).error, /sucessoras/);
  const execution = planMove(grid, base, move);
  assert.equal(execution.error, null);
  assert.equal(execution.changes.length, 2);
});
