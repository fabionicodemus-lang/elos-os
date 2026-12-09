import test from "node:test";
import assert from "node:assert/strict";
import { resolveCostGroup } from "../../lib/cost-vs-budget/group-by-code.mjs";

const groups = [{ id: "prelim", code: "01" }, { id: "foundation", code: "03" }];

test("serviços sem item orçado entram no grupo principal pelo código", () => {
  const services = [
    { code: "01.02", paid: 10 }, { code: "01.91", paid: 20 },
    { code: "03.16.03", paid: 30 }, { code: "SEM-CC", paid: 40 },
  ];
  const assigned = services.map(row => ({ ...row, group: resolveCostGroup(row.code, null, groups)?.id }));
  assert.deepEqual(assigned.map(row => row.group), ["prelim", "prelim", "foundation", undefined]);
  const totals = groups.map(group => assigned.filter(row => row.group === group.id).reduce((sum, row) => sum + row.paid, 0));
  assert.deepEqual(totals, [30, 30]);
  assert.equal(totals.reduce((a, b) => a + b, 0) + assigned.filter(row => !row.group).reduce((sum, row) => sum + row.paid, 0), 100);
});

test("vínculo explícito com grupo da revisão tem prioridade", () => {
  assert.equal(resolveCostGroup("01.02", "foundation", groups)?.id, "foundation");
  assert.equal(resolveCostGroup("01.02", "inactive", groups)?.id, "prelim");
});

test("zeros e espaços são aceitos, sem confundir 01 com 010", () => {
  assert.equal(resolveCostGroup(" 1.02 ", null, groups)?.id, "prelim");
  assert.equal(resolveCostGroup("010.02", null, groups), null);
});

test("códigos sem correspondência inequívoca continuam sem grupo", () => {
  for (const code of ["KOPER-S366", "SEM-CC", "01", "01.02texto", "", null, "99.02"]) {
    assert.equal(resolveCostGroup(code, null, groups), null);
  }
  assert.equal(resolveCostGroup("01.02", null, [...groups, { id: "duplicate", code: "1" }]), null);
});
