import test from "node:test";
import assert from "node:assert/strict";
import { frontOf, groupBars } from "../../app/engenharia/cronograma/schedule-groups.mjs";
import { planMove } from "../../app/engenharia/cronograma/schedule-plan.ts";

const task = (n, family = "HID", extra = {}) => ({
  id: String(n), baseline_id: "b", location_id: "floor", service_id: "s" + n,
  code: family + "-T08__06.90." + n, sort_order: n, name: "Serviço " + n,
  planned_start: "2028-01-06", planned_finish: "2028-01-24", duration_days: 13,
  planned_cost: 10.07, progress: 0, ...extra,
});
const base = { status: "approved", work_on_saturday: false };
const move = { movedId: "1", memberIds: ["1", "2"], newStart: "2028-02-07", newDuration: 3, cascade: true };
const grid = (activities, dependencies = []) => ({ activities, dependencies, exceptions: [], calendarMode: "weekly" });

test("instalações com 15 serviços em 4 frentes e uma etapa, sem duplicar custos nem alterar a origem", () => {
  const short = { planned_finish: "2028-01-14", duration_days: 7 };
  const tasks = [...Array.from({ length: 12 }, (_, i) => task(i + 1, "HID", { progress: i ? 0 : 100 })),
    task(13, "ELE"), task(14, "AC", short), task(15, "GAS", short)];
  const copy = structuredClone(tasks);
  const fronts = groupBars(tasks, "front");
  assert.deepEqual(fronts.map(b => b.members.length), [12, 1, 1, 1]);
  assert.equal(fronts[0].label, "Hidráulica");
  assert.equal(fronts[0].done, 1);
  assert.equal(fronts[0].planned_cost, 120.84);
  assert.equal(groupBars(tasks.slice(0, 2), "front")[0].planned_cost, 20.14);
  const stage = groupBars(tasks, "stage");
  assert.equal(stage.length, 1);
  assert.equal(stage[0].planned_cost, 151.05);
  assert.equal(stage[0].planned_finish, "2028-01-24");
  assert.equal(stage[0].label, "Instalações");
  const services = groupBars(tasks, "service");
  assert.equal(services.length, 15);
  assert.equal(services[1].color, fronts[0].color);
  assert.deepEqual(tasks, copy);
});

test("separa frentes por local, pacote, período e base, sem ocultar intervalos ociosos da etapa", () => {
  const items = [task(1), task(2, "HID", { location_id: "floor2" }), task(3, "HID", { baseline_id: "b2" }),
    task(4, "HID", { planned_start: "2028-03-01", planned_finish: "2028-03-03" }),
    task(5, "HID", { planned_finish: "2028-01-20" }), task(6, "HID", { code: "HID-B__01" })];
  assert.equal(groupBars(items, "front").length, 6);
  assert.equal(groupBars(items, "stage").length, 4);
  assert.equal(groupBars([task(1, "ELE"), task(2, "CAB")], "front").length, 2);
});

test("nomes de instalações avulsas só agrupam famílias identificadas no mesmo local", () => {
  const items = ["Água fria", "Esgoto", "Elétrica", "Eletroduto", "Diversos", "Diversos"]
    .map((name, i) => task(i, "", { name, code: String(i) }));
  assert.deepEqual(groupBars(items, "front").map(b => b.members.length), [2, 2, 1, 1]);
  assert.equal(groupBars(items.map(t => ({ ...t, location_id: null })), "front").length, 6);
  assert.equal(frontOf({ code: "ELE-T08__1", name: "Esgoto" }).tag, "ELE");
});

test("move só a seleção e recalcula uma sucessora comum uma vez, conforme a maior defasagem", () => {
  const data = grid([task(1), task(2), task(3), task(4, "REB")],
    [1, 2].map(n => ({ predecessor_id: String(n), successor_id: "4", relation_type: "FS", lag_days: n - 1 })));
  const plan = planMove(data, base, move);
  assert.equal(plan.error, null);
  assert.deepEqual(plan.changes.map(c => [c.id, c.plannedStart]), [
    ["1", "2028-02-07"], ["2", "2028-02-07"], ["4", "2028-02-11"],
  ]);
  assert.equal(plan.changes[0].plannedFinish, "2028-02-09");
  assert.deepEqual(planMove(data, base, { ...move, cascade: false }).changes.map(c => c.id), ["1", "2"]);
  assert.match(planMove(data, { ...base, status: "draft" }, move).error, /sucessoras/);
  assert.equal(planMove(grid([task(1), task(2)]), { ...base, status: "draft" }, move).error, null);
});

test("a validação recusa itens alheios, IDs inválidos e serviços bloqueados", () => {
  for (const other of [task(2, "ELE"), task(2, "HID", { planned_finish: "2028-01-20" }),
    task(2, "HID", { baseline_id: "b2" }), task(2, "HID", { location_id: "elsewhere" }),
    task(2, "HID", { locked: "Concluído" })]) {
    assert.ok(planMove(grid([task(1), other]), base, move).error);
  }
  for (const memberIds of [[], ["2"], ["1", "1"], ["1", "404"], null]) {
    assert.ok(planMove(grid([task(1), task(2)]), base, { ...move, memberIds }).error);
  }
});

test("retificação em conjunto só para reprogramações de hoje, sem misturar medições manuais", () => {
  const today = n => task(n, "HID", { measuredToday: true, batchReplan: true });
  assert.equal(planMove(grid([today(1), today(2)]), base, move).error, null);
  for (const other of [task(2), { ...today(2), batchReplan: false }]) {
    assert.match(planMove(grid([today(1), other]), base, move).error, /registro de hoje/);
  }
});
