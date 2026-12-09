import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDashboardPhysicalMonths,
  calculateDashboardActivityWeights,
} from "./dashboard-physical-curve.mjs";

const activities = [
  {
    id: "a1",
    service_id: "s1",
    quantity_snapshot: 100,
    duration_days: 31,
    planned_start: "2026-08-01",
    planned_finish: "2026-08-31",
    planned_cost: 60_000,
    record_status: "active",
  },
  {
    id: "a2",
    service_id: "s2",
    quantity_snapshot: 100,
    duration_days: 61,
    planned_start: "2026-09-01",
    planned_finish: "2026-10-31",
    planned_cost: 40_000,
    record_status: "active",
  },
];

test("pesos físicos somam 100% e respeitam custo quando não há configuração", () => {
  const weights = calculateDashboardActivityWeights(activities, []);
  const total = [...weights.values()].reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(total - 100) < 0.0001);
  assert.ok(Math.abs(weights.get("a1") - 60) < 0.0001);
  assert.ok(Math.abs(weights.get("a2") - 40) < 0.0001);
});

test("previsto mensal é acumulado, crescente e termina em 100%", () => {
  const rows = buildDashboardPhysicalMonths({
    activities,
    measurements: [],
    serviceWeights: [],
    today: "2026-08-10",
  });

  assert.deepEqual(rows.map((row) => row.key), ["2026-08", "2026-09", "2026-10"]);
  assert.equal(rows[0].current, true);
  assert.ok(rows[0].planned > 59 && rows[0].planned <= 60);
  assert.ok(rows[1].planned > rows[0].planned);
  assert.equal(rows[2].planned, 100);
  assert.deepEqual(rows.map((row) => row.actual), [null, null, null]);
});

test("realizado usa a última medição disponível e não é projetado para meses futuros", () => {
  const rows = buildDashboardPhysicalMonths({
    activities,
    measurements: [
      {
        activity_id: "a1",
        measurement_date: "2026-08-10",
        progress_percent: 50,
        created_at: "2026-08-10T12:00:00Z",
      },
      {
        activity_id: "a1",
        measurement_date: "2026-09-15",
        progress_percent: 100,
        created_at: "2026-09-15T12:00:00Z",
      },
      {
        activity_id: "a2",
        measurement_date: "2026-09-15",
        progress_percent: 25,
        created_at: "2026-09-15T12:01:00Z",
      },
    ],
    serviceWeights: [],
    today: "2026-09-20",
  });

  assert.ok(Math.abs(rows[0].actual - 30) < 0.0001);
  assert.ok(Math.abs(rows[1].actual - 70) < 0.0001);
  assert.equal(rows[2].actual, null);
});

test("pesos explícitos por serviço prevalecem e a sobra é distribuída", () => {
  const weights = calculateDashboardActivityWeights(activities, [
    { service_id: "s1", physical_weight_percent: 70, distribution_method: "cost" },
  ]);
  assert.ok(Math.abs(weights.get("a1") - 70) < 0.0001);
  assert.ok(Math.abs(weights.get("a2") - 30) < 0.0001);
});

test("reprogramado parte do realizado atual, usa as datas revistas e estende o eixo até o término", () => {
  const source = structuredClone(activities);
  const measurements = [
    { activity_id: 'a1', measurement_date: '2026-09-20', progress_percent: 50, current_start: '2026-12-01', current_finish: '2027-01-29' },
    { activity_id: 'a2', measurement_date: '2026-09-20', progress_percent: 25, current_start: '2026-10-01', current_finish: '2026-11-30' },
  ];
  const rows = buildDashboardPhysicalMonths({ activities: source, measurements, today: '2026-09-20' });
  const at = key => rows.find(r => r.key === key);
  assert.equal(at('2026-08').reprogrammed, null);
  assert.equal(at('2026-09').reprogrammed, at('2026-09').actual);
  assert.equal(at('2026-09').reprogrammed, 40);
  // Only a2's remaining 30 weighted points are finished by November.
  assert.equal(at('2026-11').reprogrammed, 70);
  assert.ok(at('2026-12').reprogrammed > 70 && at('2026-12').reprogrammed < 100);
  assert.equal(rows.at(-1).key, '2027-01');
  assert.equal(rows.at(-1).reprogrammed, 100);
  assert.ok(rows.filter(r => r.key > '2026-09').every(r => r.actual === null));
  assert.deepEqual(source, activities, 'linha de base não é sobrescrita');
});

test("reprogramação ignora medições futuras e anuladas e não repete trabalho concluído", () => {
  const rows = buildDashboardPhysicalMonths({ activities, today: '2026-09-20', measurements: [
    { activity_id: 'a1', measurement_date: '2026-09-01', progress_percent: 100, current_finish: '2030-01-01' },
    { activity_id: 'a2', measurement_date: '2026-09-01', progress_percent: 50, current_start: '2026-10-01', current_finish: '2026-11-30' },
    { activity_id: 'a2', measurement_date: '2026-09-15', progress_percent: 100, current_finish: '2031-01-01', voided_at: '2026-09-16' },
    { activity_id: 'a2', measurement_date: '2027-01-01', progress_percent: 100, current_finish: '2032-01-01' },
  ] });
  assert.equal(rows.find(r => r.current).reprogrammed, 80);
  assert.equal(rows.at(-1).key, '2026-11');
  assert.equal(rows.at(-1).reprogrammed, 100);
});

test("retificação física pode baixar o acumulado; a projeção ancora no valor corrigido", () => {
  const rows = buildDashboardPhysicalMonths({ activities, today: '2026-09-20', measurements: [
    { activity_id: 'a1', measurement_date: '2026-08-31', progress_percent: 100 },
    { activity_id: 'a1', measurement_date: '2026-09-20', progress_percent: 50, current_start: '2026-09-21', current_finish: '2026-10-30' },
  ] });
  assert.equal(rows[0].actual, 60);
  assert.equal(rows[1].actual, 30);
  assert.equal(rows[1].reprogrammed, 30);
});

test("sem medição não inventa realizado ou ponto de partida para a reprogramação", () => {
  const rows = buildDashboardPhysicalMonths({ activities, today: '2026-09-20' });
  assert.ok(rows.every(r => r.actual === null && r.reprogrammed === null));
});

test("o saldo vencido permanece pendente no ponto atual e é distribuído até o término vigente", () => {
  const rows = buildDashboardPhysicalMonths({ activities, today: '2026-09-20', measurements: [
    { activity_id: 'a1', measurement_date: '2026-09-20', progress_percent: 0 },
    { activity_id: 'a2', measurement_date: '2026-09-20', progress_percent: 50, current_start: '2026-10-01', current_finish: '2026-12-31' },
  ] });
  assert.equal(rows.find(r => r.current).reprogrammed, 20);
  assert.ok(rows.find(r => r.key === '2026-10').reprogrammed < 100);
  assert.equal(rows.at(-1).reprogrammed, 100);
});
