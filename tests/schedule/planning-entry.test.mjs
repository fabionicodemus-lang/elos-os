import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addLots,
  blank,
  clipboardRows,
  copyTemplates,
  emptyPackage,
  launch,
  linkedRows,
  lotOrder,
  nextRevision,
  series,
  setDuration,
  shiftRows,
  step,
  validate,
} from "../../app/engenharia/cronograma/planning.ts";

const cal = { sat: false, exceptions: [] };
const pack = {
  ...emptyPackage("Estrutura"),
  steps: ["Fôrmas", "Armação", "Concreto"].map((name) => step(name)),
};

test("Assistente cria série a partir do número escolhido e reaproveita os locais da obra", () => {
  const empty = blank();
  const batch = series("Tipo", 3, 8, "Tipos", 250).reverse();
  const { lots } = addLots(empty, [{ ...batch[1], id: "local", code: "LOT-001" }], batch);
  assert.deepEqual(
    lots.map((l) => l.name),
    ["Tipo 10", "Tipo 9", "Tipo 8"],
  );
  assert.equal(lots[1].id, "local");
  assert.equal(lots[0].area, 250);
  assert.equal(new Set(lots.map((l) => l.code)).size, 3);
  const names = ["Tipo 8", "Tipo 9", "Tipo 10"];
  assert.deepEqual(lotOrder(lots, names, false), names);
  assert.deepEqual(lotOrder(lots, names, true), [...names].reverse());
  assert.equal(empty.lots.length, 0);
  assert.throws(() => addLots({ ...empty, lots }, [], batch), /repetidos/);
  assert.throws(() => addLots(empty, [], series("Tipo", 1, 1, "", -2)), /área/);
  assert.throws(() => series("Tipo", 0, 1, ""));
});

test("Colagem de serviços por coluna, com tabulação e linhas vazias", () => {
  assert.deepEqual(clipboardRows("Fôrmas\t1\r\nArmação  \t2\r\n \r\nConcreto\r\n"), [
    "Fôrmas",
    "Armação",
    "Concreto",
  ]);
});

test("Duração total respeita dias inteiros de cada serviço e vínculos manuais", () => {
  const six = setDuration(pack, 6);
  assert.deepEqual(
    six.steps.map((s) => s.days),
    [2, 2, 2],
  );
  assert.equal(
    setDuration(six, 8).steps.reduce((n, s) => n + s.days, 0),
    8,
  );
  assert.equal(setDuration(emptyPackage("Pintura"), 4).steps[0].days, 4);
  assert.equal(pack.steps[0].days, 1);
  assert.throws(() => setDuration(pack, 2), /pelo menos/);
  assert.throws(() => setDuration({ ...pack, auto: false }, 3), /manuais/);
});

test("Seleção múltipla reúne apenas o mesmo serviço, pacote e grupo de lotes", () => {
  const p = addLots(
    { ...blank(), packs: [pack] },
    [],
    [...series("Tipo", 3, 1, "Pavimentos"), ...series("Loja", 1, 1, "")],
  );
  const schedule = launch(
    p,
    pack,
    p.lots.map((l) => l.name),
    "2027-01-08",
    3,
    cal,
    false,
  );
  validate(schedule);
  assert.equal(schedule.rows.length, 12);
  assert.deepEqual(
    linkedRows(schedule, schedule.rows[0]).map((r) => r.lot),
    ["Tipo 1", "Tipo 2", "Tipo 3"],
  );
  assert.equal(linkedRows(schedule, schedule.rows[9]).length, 1);
  assert.equal(schedule.rows[1].start, "2027-01-11");
});

test("Arrastar, reprogramar e ajustar duração preservam a origem e os custos", () => {
  const p = addLots({ ...blank(), packs: [pack] }, [], series("Tipo", 1, 1, "Pavimentos"));
  const original = launch(p, pack, ["Tipo 1"], "2027-01-08", 1, cal, false);
  original.rows[0].cost = 123.45;
  const selection = new Set([original.rows[0].key]);
  const moved = shiftRows(original, selection, 1, cal, false, true);
  assert.equal(moved.rows[0].start, "2027-01-11");
  assert.equal(moved.rows[1].start, "2027-01-12");
  assert.equal(moved.rows[0].cost, 123.45);
  const longer = shiftRows(original, selection, 4, cal, true, false);
  assert.equal(longer.rows[0].end, "2027-01-12");
  assert.equal(longer.rows[0].days, 3);
  assert.equal(longer.rows[1].start, "2027-01-11");
  assert.equal(original.rows[0].end, "2027-01-08");
  assert.throws(() => shiftRows(original, selection, -1, cal, true, false), /início/);
});

test("Copiar pacotes mantém os existentes no destino e não traz atividades ou valores", () => {
  const p = { ...blank(), packs: [pack] };
  const source = {
    ...blank(),
    packs: [emptyPackage("ESTRUTURA"), emptyPackage("Elétrica"), emptyPackage("Pintura")],
  };
  const copy = copyTemplates(p, source, new Set(["ESTRUTURA", "Elétrica"]));
  assert.deepEqual(
    copy.packs.map((t) => t.name),
    ["Estrutura", "Elétrica"],
  );
  assert.equal(copy.packs[0].steps.length, 3);
  assert.equal(p.packs.length, 1);
  assert.equal(copy.rows.length, 0);
  assert.throws(() => copyTemplates(p, source, new Set(["ESTRUTURA"])), /destino/);
});

test("Sugestão de nova versão pula os códigos já utilizados", () => {
  assert.deepEqual(nextRevision([], ""), { code: "CRONO", version: "R01" });
  const versions = [
    { code: "ABC-R02", version: "R02", id: "base" },
    { code: "ABC-R03", version: "R03", id: "other" },
  ];
  assert.deepEqual(nextRevision(versions, "base"), { code: "ABC-R04", version: "R04" });
  assert.equal(versions[0].version, "R02");
});
