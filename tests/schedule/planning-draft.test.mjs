import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  blank,
  packageCounts,
  step,
  emptyPackage,
  launch,
  replicate,
  validate,
  allocate,
  refreshDates,
  remove,
  cascade,
  lotOptions,
  fitLots,
  fromGrid,
} from "../../app/engenharia/cronograma/planning.ts";
const migration = readFileSync(
  new URL("../../supabase/migrations/20261216142827_schedule_planning_tools.sql", import.meta.url),
  "utf8",
);
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const cal = { sat: false, exceptions: [{ exception_date: "2027-01-11", exception_type: "non_working" }] };
function launchModel() {
  const pack = {
    ...emptyPackage("Estrutura"),
    steps: [{ ...step("Fôrmas"), service: id(4) }, step("Armação"), step("Concretagem")],
  };
  return launch(
    {
      ...blank(),
      lots: [
        { name: "P1", id: "", code: "A", group: "" },
        { name: "P2", id: "", code: "B", group: "" },
      ],
      packs: [pack],
    },
    pack,
    ["P1", "P2"],
    "2027-01-08",
    2,
    cal,
    false,
  );
}
test("Respeita recesso, ritmo e ordem. Cópia mantém somente os vínculos internos.", () => {
  const p = launchModel();
  assert.deepEqual(
    p.rows.map((r) => r.start),
    ["2027-01-08", "2027-01-12", "2027-01-13", "2027-01-13", "2027-01-14", "2027-01-15"],
  );
  p.rows[0].progress = 70;
  p.rows[0].cost = 70;
  p.rows[0].qty = 5;
  const q = replicate(p, new Set(p.rows.slice(0, 2).map((r) => r.key)), ["P2"], "2027-01-13", 0, cal);
  assert.equal(q.edges.length, 5);
  assert.equal(q.rows[6].cost, 0);
  assert.equal(q.rows[6].qty, 0);
  assert.equal(q.rows[6].progress, undefined);
  assert.equal(p.rows.length, 6);
  assert.equal(remove(q, new Set([q.rows[6].key])).edges.length, 4);
  const split = allocate(q, [{ service_id: id(4), total_direct_cost: 100.01, quantity: 1 }], false);
  assert.equal(
    split.rows.reduce((n, r) => n + Math.round(r.cost * 100), 0),
    10001,
  );
  assert.equal(
    split.rows.reduce((n, r) => n + Math.round(r.qty * 1e6), 0),
    1e6,
  );
});
test("Bloqueia ciclos, vínculos órfãos, IDs duplicados e atualização de outro lote", () => {
  const p = launchModel();
  assert.throws(() => validate({ ...p, rows: p.rows.concat(p.rows[0]) }), /repetidos/);
  const e = p.edges[0];
  assert.throws(() => validate({ ...p, edges: [...p.edges, { ...e, to: e.from, from: e.to }] }), /circular/);
  assert.throws(() => validate({ ...p, edges: [{ ...e, to: "ausente" }] }), /correspondente/);
  p.rows.forEach((r, i) => (r.external = String(i)));
  const q = structuredClone(p);
  q.rows[0].lot = "P2";
  assert.throws(() => refreshDates(p, q), /lote/);
  p.rows[0].cost = 85;
  assert.equal(refreshDates(p, p).rows[0].cost, 85);
});
test("Interpreta os quatro tipos de vínculo e intervalos negativos sem adiantar um início fixado", () => {
  const p = launchModel();
  p.rows[0].end = "2027-01-18";
  for (const [type, expected] of [
    ["FS", "2027-01-19"],
    ["FF", "2027-01-18"],
    ["SS", "2027-01-12"],
    ["SF", "2027-01-12"],
  ]) {
    const x = cascade({ ...p, edges: [{ ...p.edges[0], type }] }, cal);
    assert.equal(x.rows[1].start, expected);
  }
  assert.equal(cascade({ ...p, edges: [{ ...p.edges[0], lag: -1 }] }, cal).rows[1].start, "2027-01-18");
});
test("Rascunho isolado, rollback de importação, idempotência e escopo da obra", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
 create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select '${id(5)}'::uuid$$;
 create function public.has_company_permission(uuid,text) returns boolean language sql stable as $$select $1='${id(1)}'::uuid$$;
 create table projects(id uuid,company_id uuid);
 create table engineering_budgets(id uuid,company_id uuid,project_id uuid,status text,is_base boolean);
 create table engineering_budget_items(company_id uuid,project_id uuid,budget_id uuid,service_id uuid,quantity numeric,total_direct_cost numeric,status text);
 create table engineering_services(id uuid primary key,company_id uuid,code text,description text,unit text,default_method text,status text,source_system text,source_id text,created_by uuid);
 create table engineering_takeoff_locations(id uuid primary key default gen_random_uuid(),company_id uuid,project_id uuid,code text,name text,location_type text,sort_order integer,created_by uuid,status text default 'active', unique(project_id,code));
 create table engineering_schedule_baselines(id uuid primary key default gen_random_uuid(),company_id uuid,project_id uuid,budget_id uuid,code text,name text,version text,start_date date,work_on_saturday boolean,status text,created_by uuid,notes text,unique(project_id,code,version));
 create table engineering_schedule_activities(id uuid primary key default gen_random_uuid(),company_id uuid,project_id uuid,baseline_id uuid,service_id uuid,location_id uuid,code text,name text,unit_snapshot text,quantity_snapshot numeric,productivity_per_team_day numeric,team_count numeric,duration_days integer,planned_start date,planned_finish date,planned_cost numeric,sort_order integer,planning_status text,source text,notes text,record_status text,created_by uuid,unique(baseline_id,code));
 create table engineering_schedule_dependencies(company_id uuid,project_id uuid,baseline_id uuid,predecessor_id uuid,successor_id uuid,relation_type text,lag_days int,created_by uuid,unique(baseline_id,predecessor_id,successor_id));
 insert into projects values ('${id(2)}','${id(1)}');
 insert into engineering_budgets values ('${id(3)}','${id(1)}','${id(2)}','approved',true);
 insert into engineering_budget_items values ('${id(1)}','${id(2)}','${id(3)}','${id(4)}',5,75,'active');
 insert into engineering_services(id,company_id,status) values ('${id(4)}','${id(1)}','active');
 insert into engineering_schedule_baselines(id,company_id,project_id,budget_id,status,code,version) values ('${id(6)}','${id(1)}','${id(2)}','${id(3)}','approved','T','R01');
 `);
    await db.exec(migration);
    const p = launchModel();
    const x = {
      ...p,
      levels: Object.fromEntries(validate(p)),
      layout: { packs: p.packs },
      catalog: [{ id: id(8), code: "XYZ", unit: "un", description: "Serviço novo" }],
    };
    const run = (plan, c = id(1), pr = id(2)) =>
      db.query("select create_schedule_scenario($1,$2,$3,'T','Teste','R02','2027-01-08',false,$4) id", [
        c,
        pr,
        id(3),
        JSON.stringify(plan),
      ]);
    await assert.rejects(run(x, id(7)), /permiss/);
    await assert.rejects(run(x, id(1), id(7)), /permiss/);
    await assert.rejects(run({ ...x, edges: [{ ...x.edges[0], to: "zzz" }] }), /inválidas/);
    await assert.rejects(run({ ...x, edges: x.edges.concat(x.edges[0]) }), /unique/);
    x.rows[0].cost = 76;
    await assert.rejects(run(x), /rateio/);
    x.rows[0].cost = 75;
    assert.equal((await db.query("select count(*) n from engineering_takeoff_locations")).rows[0].n, 0);
    const saved = (await run(x)).rows[0].id;
    await assert.rejects(run(x), /unique/);
    assert.equal(
      (await db.query("select count(*) n from engineering_schedule_activities where baseline_id=$1", [saved]))
        .rows[0].n,
      6,
    );
    assert.equal((await db.query("select count(*) n from engineering_schedule_dependencies")).rows[0].n, 4);
    assert.deepEqual(
      (await db.query("select status from engineering_schedule_baselines order by version")).rows,
      [{ status: "approved" }, { status: "draft" }],
    );
  } finally {
    await db.close();
  }
});

test("Rateio preserva a soma de serviços com frações de centavo", () => {
  const p = launchModel();
  p.rows[1].service = id(5);
  p.rows[2].service = id(6);
  const items = [1.004, 1.004, 2.003].map((total_direct_cost, i) => ({
    service_id: id(4 + i),
    total_direct_cost,
    quantity: 2.17,
  }));
  const split = allocate(p, items, true);
  assert.equal(
    split.rows.reduce((n, r) => n + Math.round(r.cost * 100), 0),
    401,
  );
  assert.equal(split.rows[2].cost, 2);
});

test("Distingue locais homônimos mantendo os IDs e bloqueia a escolha ambígua", () => {
  const locations = [
    { id: id(1), name: "Térreo", code: "A" },
    { id: id(2), name: "TERREO", code: "B" },
  ];
  const p = fromGrid([], [], locations, []);
  assert.deepEqual(
    p.lots.map((l) => l.name),
    ["Térreo · A", "TERREO · B"],
  );
  validate(p);
  assert.throws(() => fitLots(p, { ...blank(), lots: lotOptions(locations.slice(0, 1)) }), /mais de um local/);
  assert.equal(fitLots(p, { ...blank(), lots: [{ name: "Térreo · B" }] }).lots[0].id, id(2));
});

test("A lista conta uma atividade por lançamento e preserva o grupo dos tipos", () => {
  const p = launchModel();
  assert.equal(packageCounts(p.rows).get("Estrutura"), 2);
  const copy = replicate(p, new Set(p.rows.slice(0, 3).map((r) => r.key)), ["P2"], "2027-02-01", 0, cal);
  assert.equal(packageCounts(copy.rows).get("Estrutura"), 3);
  const item = {
    id: id(1),
    location_id: id(2),
    name: "EST - Estrutura",
    code: "PV01-001",
    notes: "Prevision ID 1 | Pacote 1 | EST · TIPOS",
  };
  const plan = fromGrid([item], [], [{ id: id(2), name: "Tipo 01", code: "A" }], []);
  assert.equal(plan.lots[0].group, "TIPOS");
  assert.notEqual(plan.packs[0].color, emptyPackage("ELE - Elétrica").color);
});
