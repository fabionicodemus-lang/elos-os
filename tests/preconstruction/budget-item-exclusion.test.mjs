import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

class Navigation extends Error {
  constructor(url) { super(url); this.url = url; }
}

function setup({ status = "review", isBase = false, found = true, missingBudget = false, error = null, denied = false } = {}) {
  const calls = [], invalidations = [], permissions = [];
  const supabase = { from(table) {
    const call = { table, filters: [], update: null };
    const query = {
      select() { return query; },
      eq(key, value) { call.filters.push([key, value]); return query; },
      update(value) { call.update = value; return query; },
      async maybeSingle() {
        calls.push(call);
        if (table === "engineering_budgets") return { data: missingBudget ? null : { id: "budget", project_id: "budget-project", status, is_base: isBase } };
        return { data: found && !error ? { id: "item" } : null, error };
      },
    };
    return query;
  } };
  const mocks = {
    "next/cache": { revalidatePath: path => invalidations.push(path) },
    "next/navigation": { redirect: url => { throw new Navigation(url); } },
    "@/lib/budget-service-link": {},
    "@/lib/workspace": { async requireCompanyPermission(permission) {
      permissions.push(permission);
      if (denied) throw new Error("Forbidden");
      return { supabase, companyId: "company", projectId: "other-tab-project" };
    } },
  };
  const source = readFileSync(new URL("../../app/engenharia/orcamentos/actions.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const loaded = { exports: {} };
  new Function("require", "module", "exports", code)(name => {
    assert.ok(name in mocks, `Unexpected dependency ${name}`);
    return mocks[name];
  }, loaded, loaded.exports);
  const form = new FormData();
  form.set("budget_id", "budget"); form.set("item_id", "item");
  return { calls, invalidations, permissions, run: () => loaded.exports.deactivateBudgetItem(form) };
}

for (const status of ["draft", "in_progress", "review"]) {
  test(`exclui apenas o item da revisão ${status}, preservando catálogo e outra obra aberta`, async () => {
    const state = setup({ status });
    await assert.rejects(state.run(), e => e instanceof Navigation && e.url.includes("success="));
    assert.deepEqual(state.permissions, ["budgets.manage"]);
    const mutations = state.calls.filter(call => call.update);
    assert.equal(mutations.length, 1);
    assert.equal(mutations[0].table, "engineering_budget_items");
    assert.equal(mutations[0].update.status, "inactive");
    assert.deepEqual(mutations[0].filters, [["id", "item"], ["budget_id", "budget"], ["company_id", "company"], ["status", "active"], ["project_id", "budget-project"]]);
    assert.ok(state.invalidations.includes("/engenharia/orcamentos/budget"));
    assert.ok(state.invalidations.includes("/engenharia/orcamentos"));
  });
}

for (const options of [{ status: "approved" }, { status: "archived" }, { isBase: true }, { missingBudget: true }]) {
  test(`não altera revisão protegida ou fora da empresa: ${JSON.stringify(options)}`, async () => {
    const state = setup(options);
    await assert.rejects(state.run(), e => e instanceof Navigation && e.url.includes("error="));
    assert.equal(state.calls.filter(call => call.update).length, 0);
    assert.deepEqual(state.invalidations, []);
  });
}

for (const options of [{ found: false }, { error: { message: "Orçamento aprovado é imutável" } }]) {
  test(`não anuncia sucesso se item inexistente, de outra revisão, já excluído ou bloqueado: ${JSON.stringify(options)}`, async () => {
    const state = setup(options);
    await assert.rejects(state.run(), e => e instanceof Navigation && e.url.includes("error="));
    assert.deepEqual(state.invalidations, []);
  });
}

test("recusa usuário sem permissão de gerenciar orçamento", async () => {
  const state = setup({ denied: true });
  await assert.rejects(state.run(), /Forbidden/);
  assert.deepEqual(state.calls, []);
});
