import test from "node:test";
import assert from "node:assert/strict";
import { calculateIndexNumberAmount } from "../../lib/eobra-import/financial.mjs";
import { fixture, tenant, month, rpc, permissionDenied, bind, activate, title, data, A, B, PA, PB, UA, UB, IA, IB, RUN, SRC, REC, SOURCE_INDEX, SALE } from "../helpers/eobra-correction-fixture.mjs";

test("explicit native correction engine, real triggers and tenant boundaries", async t => {
  const db = await fixture();
  async function isolated(name, fn) {
    await t.test(name, async () => {
      await db.exec("begin");
      try { await fn(); } finally { await db.exec("rollback"); await tenant(db); }
    });
  }
  try {
    async function supplemental(overrides = {}) {
      await bind(db);
      await db.exec("reset role");
      const original = data(); delete original.correction; original.source_correction_rule_id = "synthetic-rule"; original.title_number = "TITLE";
      await db.query("update public.eobra_migration_records set normalized_data=$1 where id=$2", [original, SRC]);
      await db.query("delete from public.eobra_migration_relations where record_id=$1", [SRC]);
      const evidence = {
        receivable_source_id: "receipt-source", source_record_hash: "hash-receipt", source_index_id: "index-source", correction: data().correction,
        observed: { reference_month: "2026-03", current_amount: "128.00", balance_amount: "128.00", due_date: "2031-05-01", base_month: "2026-01" }, ...overrides,
      };
      const payload = { title_number: "TITLE", source_index_id: evidence.source_index_id, correction_rule: evidence.correction, receivables: { [evidence.receivable_source_id]: { source_record_hash: evidence.source_record_hash, correction: {}, observed: evidence.observed } } };
      const id = (await db.query("insert into public.eobra_migration_records(id,company_id,project_id,run_id,entity,source_id,record_hash,normalized_data,archive_type) values(gen_random_uuid(),$1,$2,$3,'raw_archive','proof-receipt','hash-proof',$4,'correction_policy_evidence_v1') returning id", [A, PA, RUN, payload])).rows[0].id;
      await db.query("insert into public.eobra_migration_ledger(company_id,run_id,record_id,entity,record_hash,targets,disposition) values($1,$2,$3,'raw_archive','hash-proof','{}','source_archive')", [A, RUN, id]);
      await db.exec("set role authenticated");
      return id;
    }
    await isolated("batch preview is identical to individual proof and does not mutate receipts", async () => {
      await supplemental();
      const before = await title(db);
      const p = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      assert.deepEqual(await rpc(db, "preview_eobra_correction_review", [A, [{ receivable_id: REC, source_record_id: SRC }]]), [p]);
      assert.deepEqual(await title(db), before);
      assert.equal((await db.query("select count(*)::int n from public.receivable_correction_policies")).rows[0].n, 0);
    });
    await isolated("batch preview retains parity failures, input limits and tenant permissions", async () => {
      await supplemental({ observed: { reference_month: "2026-03", current_amount: "127.99", balance_amount: "127.99", due_date: "2031-05-01", base_month: "2026-01" } });
      const item = { receivable_id: REC, source_record_id: SRC };
      const p = await rpc(db, "preview_eobra_correction_review", [A, [item]]);
      assert.equal(p[0].ok, false);
      assert.match(p[0].errors.join(' '), /observação posterior/);
      for (const input of [null, {}, [], Array(26).fill(item), [item,item], [{...item,amount:1}], [{...item,receivable_id:'invalid'}]]) {
        await db.exec("savepoint bad_preview");
        await assert.rejects(rpc(db, "preview_eobra_correction_review", [A, input]));
        await db.exec("rollback to savepoint bad_preview");
      }
      await tenant(db, B, UB);
      await permissionDenied(db, () => rpc(db, "preview_eobra_correction_review", [A, [item]]));
      await tenant(db);
      await db.query("select set_config('test.denied','receivables.manage',false)");
      await permissionDenied(db, () => rpc(db, "preview_eobra_correction_review", [A, [item]]));
      await tenant(db);
      assert.equal((await db.query("select has_function_privilege('anon','public.preview_eobra_correction_review(uuid,jsonb)','EXECUTE') ok")).rows[0].ok,false);
      assert.deepEqual((await db.query("select prosecdef,provolatile from pg_proc where proname='preview_eobra_correction_review'")).rows, [{prosecdef:false,provolatile:'s'}]);
    });
    await isolated("atomic review reuses the audited activation and idempotently preserves amounts", async () => {
      await supplemental();
      const p = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      const items = [{ receivable_id: REC, source_record_id: SRC, preview_hash: p.preview_hash }];
      const before = await title(db);
      assert.deepEqual(await rpc(db, "activate_eobra_correction_review", [A, items]), { confirmed: 1 });
      assert.deepEqual(await rpc(db, "activate_eobra_correction_review", [A, items]), { confirmed: 1 });
      assert.equal((await title(db)).adjusted_amount, before.adjusted_amount);
      assert.equal((await db.query("select count(*)::int n from public.receivable_correction_policies")).rows[0].n, 1);
      assert.equal((await db.query("select count(*)::int n from public.receivable_correction_events where event_type='activated'")).rows[0].n, 1);
    });
    await isolated("failure in the second reviewed receipt rolls back the first activation", async () => {
      await supplemental();
      const p = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      const items = [{ receivable_id: REC, source_record_id: SRC, preview_hash: p.preview_hash }, { receivable_id: 'aabbccdd-aaaa-4aaa-8aaa-aaaaaaaaaaaa', source_record_id: 'aabbccdd-bbbb-4bbb-8bbb-bbbbbbbbbbbb', preview_hash: p.preview_hash }];
      await db.exec("savepoint failed_batch");
      await assert.rejects(rpc(db, "activate_eobra_correction_review", [A, items]));
      await db.exec("rollback to savepoint failed_batch");
      assert.equal((await db.query("select count(*)::int n from public.receivable_correction_policies")).rows[0].n, 0);
      assert.equal((await title(db)).correction_index_id, null);
    });
    await isolated("atomic review rejects oversized, repeated and altered input and preserves tenant permissions", async () => {
      await supplemental();
      const p = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      const item = { receivable_id: REC, source_record_id: SRC, preview_hash: p.preview_hash };
      for (const input of [null, {}, [], Array(26).fill(item), [item,item], [{...item,amount:1}], [{...item,preview_hash:'invalid'}]]) {
        await db.exec("savepoint bad_input");
        await assert.rejects(rpc(db, "activate_eobra_correction_review", [A, input]));
        await db.exec("rollback to savepoint bad_input");
      }
      await tenant(db, B, UB);
      await permissionDenied(db, () => rpc(db, "activate_eobra_correction_review", [A, [item]]));
      await tenant(db);
      await db.query("select set_config('test.denied','receivables.manage',false)");
      await permissionDenied(db, () => rpc(db, "activate_eobra_correction_review", [A, [item]]));
      await tenant(db);
      assert.equal((await db.query("select has_function_privilege('anon','public.activate_eobra_correction_review(uuid,jsonb)','EXECUTE') ok")).rows[0].ok,false);
    });
    await isolated("later audited evidence fills missing metadata without modifying the original snapshot or amount", async () => {
      const id = await supplemental();
      const p = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      assert.equal(p.ok, true, JSON.stringify(p)); assert.equal(p.supplement_record_id, id);
      await rpc(db, "activate_eobra_receivable_correction", [A, REC, SRC, p.preview_hash]);
      assert.equal((await title(db)).adjusted_amount, "128.00");
      assert.equal((await title(db)).correction_index_id, IA);
      await db.exec("reset role");
      const original = (await db.query("select normalized_data,record_hash from public.eobra_migration_records where id=$1", [SRC])).rows[0];
      assert.equal(original.normalized_data.correction, undefined); assert.equal(original.record_hash, "hash-receipt");
    });
    await isolated("one cent of disagreement in the later observation blocks activation", async () => {
      await supplemental({ observed: { reference_month: "2026-03", current_amount: "127.99", balance_amount: "127.99", due_date: "2031-05-01", base_month: "2026-01" } });
      const p = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      assert.equal(p.ok, false); assert.match(p.errors.join(" "), /observação posterior/);
      assert.equal((await title(db)).adjusted_amount, "128.00");
    });
    for (const [label, change] of [
      ["wrong original hash", { source_record_hash: "different" }],
      ["wrong receipt", { receivable_source_id: "different" }],
      ["different rule", { correction: { ...data().correction, source_rule_id: "different" } }],
      ["unknown index", { source_index_id: "different" }],
      ["paid observation", { observed: { reference_month: "2026-03", current_amount: "128.00", balance_amount: "0.00", due_date: "2031-05-01", base_month: "2026-01" } }],
      ["future observation", { observed: { reference_month: "2026-04", current_amount: "138.00", balance_amount: "138.00", due_date: "2031-05-01", base_month: "2026-01" } }],
    ]) await isolated(`supplement rejects ${label}`, async () => {
      await supplemental(change);
      const p = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      assert.equal(p.ok, false, JSON.stringify(p));
      await db.exec("savepoint denied_activation");
      await assert.rejects(rpc(db, "activate_eobra_receivable_correction", [A, REC, SRC, p.preview_hash]));
      await db.exec("rollback to savepoint denied_activation");
      assert.equal((await title(db)).adjusted_amount, "128.00");
    });
    for (const [label, sql] of [
      ["foreign project", `update public.eobra_migration_records set project_id='${PB}' where archive_type='correction_policy_evidence_v1'`],
      ["foreign company", `update public.eobra_migration_records set company_id='${B}' where archive_type='correction_policy_evidence_v1'`],
      ["unpromoted evidence", "delete from public.eobra_migration_ledger where entity='raw_archive'"],
      ["changed evidence hash", "update public.eobra_migration_records set record_hash='tampered' where archive_type='correction_policy_evidence_v1'"],
      ["unfinished run", "update public.eobra_migration_runs set status='promoting'"],
    ]) await isolated(`supplement rejects ${label}`, async () => {
      await supplemental(); await db.exec("reset role"); await db.exec(sql); await db.exec("set role authenticated");
      assert.equal((await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC])).ok, false);
    });
    await isolated("multiple promoted supplements fail closed", async () => {
      const id = await supplemental(); await db.exec("reset role");
      const duplicate = (await db.query("insert into public.eobra_migration_records select gen_random_uuid(),company_id,project_id,run_id,entity,'second-proof',record_hash,normalized_data,archive_type from public.eobra_migration_records where id=$1 returning id", [id])).rows[0].id;
      await db.query("insert into public.eobra_migration_ledger(company_id,run_id,record_id,entity,record_hash,targets,disposition) values($1,$2,$3,'raw_archive','hash-proof','{}','source_archive')", [A, RUN, duplicate]);
      await db.exec("set role authenticated");
      const p = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      assert.equal(p.ok, false); assert.match(p.errors.join(" "), /ambiguidade/);
    });
    await isolated("migration enables no policy; index mapping requires reviewed IDs and copies exact history", async () => {
      assert.equal((await db.query("select count(*)::int n from public.receivable_correction_policies")).rows[0].n, 0);
      const preview = await rpc(db, "preview_eobra_correction_index", [A, SOURCE_INDEX, IA]);
      assert.equal(preview.source_count, 4); assert.equal(preview.insert_count, 4);
      await assert.rejects(rpc(db, "bind_eobra_correction_index", [A, SOURCE_INDEX, IA, "wrong"]), /revisão/);
    });
    await isolated("valid bridge and activation preserve source amount and ignore future/sale-date rules", async () => {
      const id = await activate(db);
      const r = await title(db);
      assert.equal(r.adjusted_amount, "128.00"); assert.equal(r.correction_locked, true);
      assert.equal(r.correction_base_month.toISOString().slice(0, 10), "2026-01-01");
      assert.equal(r.correction_reference_month.toISOString().slice(0, 10), "2026-02-01");
      const policy = (await db.query("select * from public.receivable_correction_policies where id=$1", [id])).rows[0];
      assert.equal(policy.state, "active"); assert.equal(policy.base_value, "1000.000000");
      assert.equal(policy.reference_method, "current_month_sao_paulo");
      assert.equal((await db.query("select count(*)::int n from public.correction_index_value_history")).rows[0].n, 4);
      await db.query("update public.sales set sale_date='2030-01-01',correction_start_month=60 where id=$1", [SALE]);
      await db.query("update public.receivables set correction_locked=false where id=$1", [REC]);
      assert.equal((await title(db)).adjusted_amount, "128.00"); assert.equal((await title(db)).correction_locked, true);
    });
    await isolated("monthly refresh applies complete maximum series and preserves every component", async () => {
      await activate(db); await month(db, "2026-04-01");
      const result = await rpc(db, "refresh_receivable_correction_policies", [A, null, 500]);
      assert.equal(result.updated, 1); assert.equal(result.pending, 0);
      const r = await title(db);
      assert.equal(r.adjusted_amount, "138.00"); assert.equal(r.correction_amount, "30.00");
      assert.deepEqual([r.installment_interest_amount, r.late_fee_amount, r.other_accrual_amount, r.discount_amount], ["2.00", "3.00", "4.00", "1.00"]);
      assert.equal((await rpc(db, "refresh_receivable_correction_policies", [A, null, 500])).processed, 0);
    });
    await isolated("missing current month blocks without nominal fallback, insertion resumes a bounded batch", async () => {
      await activate(db); await month(db, "2026-05-01");
      let result = await rpc(db, "refresh_receivable_correction_policies", [A, IA, 500]);
      assert.equal(result.blocked, 1); assert.equal(result.total_blocked, 1);
      assert.equal((await title(db)).adjusted_amount, "128.00");
      await db.query("insert into public.correction_index_values(company_id,correction_index_id,reference_month,value,created_by) values($1,$2,'2026-05-01',1400,$3)", [A, IA, UA]);
      assert.equal((await title(db)).adjusted_amount, "148.00");
      result = await rpc(db, "receivable_correction_overview", [A]);
      assert.equal(result.blocked, 0); assert.equal(result.scheduler_configured, false);
    });
    await isolated("revising an applied month requires review and keeps historical valuation", async () => {
      await activate(db);
      await db.query("update public.correction_index_values set value=1190 where correction_index_id=$1 and reference_month='2026-02-01'", [IA]);
      assert.equal((await title(db)).adjusted_amount, "128.00");
      const policy = (await db.query("select state,enabled,last_error from public.receivable_correction_policies")).rows[0];
      assert.equal(policy.state, "review_required"); assert.equal(policy.enabled, false); assert.match(policy.last_error, /revisada/);
    });
    await isolated("partial and fully paid history immediately suspend correction", async () => {
      await activate(db);
      await db.query("update public.receivables set paid_amount=30,status='open',correction_locked=false where id=$1", [REC]);
      assert.equal((await title(db)).correction_locked, true);
      const policy = (await db.query("select state,enabled from public.receivable_correction_policies")).rows[0];
      assert.equal(policy.state, "suspended"); assert.equal(policy.enabled, false);
      await month(db, "2026-05-01");
      await db.query("insert into public.correction_index_values(company_id,correction_index_id,reference_month,value) values($1,$2,'2026-05-01',2000)", [A, IA]);
      assert.equal((await title(db)).adjusted_amount, "128.00");
    });
    await isolated("index metadata change produces explicit pending state", async () => {
      await activate(db);
      await db.query("update public.correction_indices set status='inactive' where id=$1", [IA]);
      assert.equal((await title(db)).adjusted_amount, "128.00");
      assert.equal((await rpc(db, "receivable_correction_overview", [A])).blocked, 1);
    });
    await isolated("unverified contract fields prevent activation while leaving imported history readable", async () => {
      await bind(db); await db.exec("reset role");
      await db.query("update public.eobra_migration_records set normalized_data=normalized_data #- '{correction,interest_rate}' where id=$1", [SRC]);
      await db.exec("set role authenticated");
      const preview = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      assert.equal(preview.ok, false); assert.match(preview.errors.join(" "), /Regra incompleta/);
      assert.equal((await title(db)).adjusted_amount, "128.00");
    });
    await isolated("index conflicts are reviewed rather than overwritten", async () => {
      await db.query("insert into public.correction_index_values(company_id,correction_index_id,reference_month,value) values($1,$2,'2026-03-01',1101)", [A, IA]);
      const preview = await rpc(db, "preview_eobra_correction_index", [A, SOURCE_INDEX, IA]);
      assert.equal(preview.ok, false); assert.equal(preview.conflicts.length, 1);
      assert.equal((await db.query("select value from public.correction_index_values")).rows[0].value, "1101.000000");
    });
    await isolated("preview hash is revalidated after a title changes", async () => {
      await bind(db);
      const preview = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      await db.query("update public.receivables set adjusted_amount=129,installment_interest_amount=3 where id=$1", [REC]);
      await assert.rejects(rpc(db, "activate_eobra_receivable_correction", [A, REC, SRC, preview.preview_hash]), /divergem|revisão/);
    });
    await isolated("public functions are invoker; worker, policy writes and evidence edits are not granted", async () => {
      const rows = (await db.query("select proname,prosecdef from pg_proc where proname in('activate_eobra_receivable_correction','bind_eobra_correction_index','refresh_receivable_correction_policies')")).rows;
      assert.equal(rows.length, 3); assert.ok(rows.every(row => row.prosecdef === false));
      await assert.rejects(db.query("select finance_correction_private.refresh_due_all(500)"), /permission denied/);
    });
    await isolated("cross-tenant identifiers cannot link or expose source evidence", async () => {
      await bind(db); await tenant(db, B, UB);
      assert.equal((await db.query("select count(*)::int n from public.correction_index_source_links")).rows[0].n, 0);
      await assert.rejects(rpc(db, "preview_eobra_correction_index", [B, SOURCE_INDEX, IB]), /indisponível/);
    });
    await isolated("revoked role permission cannot activate via private or public endpoint", async () => {
      await db.query("select set_config('test.denied','indices.manage',true)");
      await assert.rejects(rpc(db, "preview_eobra_correction_index", [A, SOURCE_INDEX, IA]), /Sem permissão/);
    });
    await isolated("index readers cannot read financial values through correction policies or events", async () => {
      await activate(db);
      await db.query("select set_config('test.allowed','indices.view',true)");
      for (const table of ["receivables", "receivable_correction_policies", "receivable_correction_events"]) {
        assert.equal((await db.query(`select count(*)::int n from public.${table}`)).rows[0].n, 0);
      }
      assert.equal((await db.query("select count(*)::int n from public.correction_index_source_links")).rows[0].n, 1);
      assert.equal((await db.query("select count(*)::int n from public.correction_index_value_history")).rows[0].n, 4);
    });
    await isolated("index managers cannot query financial overview or manually write receivables", async () => {
      await activate(db); await month(db, "2026-04-01");
      await db.query("select set_config('test.allowed','indices.manage',true)");
      assert.equal((await db.query("update public.receivables set description=description returning id")).rows.length, 0);
      await permissionDenied(db, () => rpc(db, "receivable_correction_overview", [A]));
      await permissionDenied(db, () => db.query("select finance_correction_private.overview($1)", [A]));
      await permissionDenied(db, () => rpc(db, "eobra_receivable_correction_candidates", [A, 20, 0]));
      await permissionDenied(db, () => rpc(db, "refresh_receivable_correction_policies", [A, null, 500]));
      await permissionDenied(db, () => db.query("select finance_correction_private.refresh_authorized($1,null,500)", [A]));
      await db.exec("reset role");
      assert.equal((await title(db)).adjusted_amount, "128.00");
      assert.equal((await db.query("select count(*)::int n from finance_correction_private.revaluation_intents")).rows[0].n, 0);
    });
    await isolated("financial read permission permits audit values but does not grant manual recalculation", async () => {
      await activate(db); await month(db, "2026-04-01");
      await db.query("select set_config('test.allowed','indices.manage,receivables.view',true)");
      assert.equal((await title(db)).adjusted_amount, "128.00");
      assert.equal((await db.query("select snapshot_current_amount::text amount from public.receivable_correction_policies")).rows[0].amount, "128.00");
      assert.equal((await rpc(db, "receivable_correction_overview", [A])).total, 1);
      assert.equal((await rpc(db, "eobra_receivable_correction_candidates", [A, 20, 0])).total, 1);
      await permissionDenied(db, () => rpc(db, "refresh_receivable_correction_policies", [A, null, 500]));
      await db.query("select set_config('test.allowed','receivables.manage',true)");
      assert.equal((await rpc(db, "refresh_receivable_correction_policies", [A, null, 500])).updated, 1);
      assert.equal((await title(db)).adjusted_amount, "138.00");
    });
    await isolated("financial permission in another company cannot read or refresh this company's policies", async () => {
      await activate(db); await tenant(db, B, UB);
      await db.query("select set_config('test.allowed','receivables.manage',true)");
      assert.equal((await db.query("select count(*)::int n from public.receivable_correction_policies")).rows[0].n, 0);
      assert.equal((await db.query("select count(*)::int n from public.receivable_correction_events")).rows[0].n, 0);
      await permissionDenied(db, () => rpc(db, "receivable_correction_overview", [A]));
      await permissionDenied(db, () => rpc(db, "refresh_receivable_correction_policies", [A, null, 500]));
    });
    await isolated("authorized index writes retain the approved trigger without granting manual financial access", async () => {
      await activate(db); await month(db, "2026-04-01");
      await db.query("select set_config('test.allowed','indices.manage',true)");
      await db.query("update public.correction_index_values set value=1400 where correction_index_id=$1 and reference_month='2026-04-01'", [IA]);
      assert.equal((await db.query("select count(*)::int n from public.receivable_correction_policies")).rows[0].n, 0);
      await db.exec("reset role");
      assert.equal((await title(db)).adjusted_amount, "148.00");
    });
    await isolated("a bounded trigger leaves a visible queue and the next RPC drains it without replay", async () => {
      await activate(db); await db.exec("reset role");
      // Trusted fixture provisioning reuses an already verified synthetic policy.
      // Every calculation below still uses the real SQL engine, triggers and locks.
      await db.exec(`do $$declare n integer;rid uuid;pid uuid;payload jsonb;begin
        for n in 1..104 loop
          rid:=gen_random_uuid();pid:=gen_random_uuid();
          select to_jsonb(r)||jsonb_build_object('id',rid,'source_id','fixture.eobra.com.br|receivable|batch-'||n) into payload from public.receivables r where id='${REC}';
          insert into public.receivables select (jsonb_populate_record(null::public.receivables,payload)).*;
          select to_jsonb(p)||jsonb_build_object('id',pid,'receivable_id',rid) into payload from public.receivable_correction_policies p where receivable_id='${REC}';
          insert into public.receivable_correction_policies select (jsonb_populate_record(null::public.receivable_correction_policies,payload)).*;
        end loop;
      end;$$;`);
      await tenant(db); await month(db, "2026-05-01");
      await db.query("insert into public.correction_index_values(company_id,correction_index_id,reference_month,value) values($1,$2,'2026-05-01',1400)", [A, IA]);
      const overview = await rpc(db, "receivable_correction_overview", [A]);
      assert.equal(overview.total, 105); assert.equal(overview.pending, 5);
      const tail = await rpc(db, "refresh_receivable_correction_policies", [A, null, 3]);
      assert.equal(tail.processed, 3); assert.equal(tail.pending, 2);
      const last = await rpc(db, "refresh_receivable_correction_policies", [A, null, 3]);
      assert.equal(last.processed, 2); assert.equal(last.pending, 0);
      assert.equal((await rpc(db, "refresh_receivable_correction_policies", [A, null, 3])).processed, 0);
      assert.equal((await db.query("select count(*)::int n from public.receivables where adjusted_amount=148")).rows[0].n, 105);
    });
    await isolated("policy and audit tables cannot be edited directly by authenticated users", async () => {
      await activate(db);
      await assert.rejects(db.query("update public.receivable_correction_policies set base_value=1"), /permission denied/);
    });
    await isolated("the source bridge remains immutable even for its internal owner", async () => {
      await bind(db); await db.exec("reset role");
      await assert.rejects(db.query("update public.correction_index_source_links set verified_hash='tampered'"), /imutável/);
    });
    await isolated("old forms cannot replace a reviewed base or move its company/project", async () => {
      await activate(db);
      await assert.rejects(db.query("update public.receivables set correction_base_value=1 where id=$1", [REC]), /política explicitamente/);
    });
    await isolated("no session and anonymous role cannot reach activation", async () => {
      await db.query("select set_config('test.uid','',true)");
      await assert.rejects(rpc(db, "preview_eobra_correction_index", [A, SOURCE_INDEX, IA]), /Sem permissão/);
    });
    await isolated("anonymous cannot call public correction RPCs", async () => {
      await db.exec("set role anon");
      await assert.rejects(rpc(db, "refresh_receivable_correction_policies", [A, null, 500]), /permission denied/);
    });
    await isolated("manual correction replacement cannot leave an active policy with a false valuation", async () => {
      await activate(db);
      await assert.rejects(db.query("update public.receivables set correction_amount=0,adjusted_amount=108 where id=$1", [REC]), /cálculo validado/);
    });
    await isolated("reviewed activation replay is idempotent even after a legitimate monthly update", async () => {
      await bind(db);
      const preview = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
      const id = await rpc(db, "activate_eobra_receivable_correction", [A, REC, SRC, preview.preview_hash]);
      await month(db, "2026-04-01"); await rpc(db, "refresh_receivable_correction_policies", [A, null, 500]);
      assert.equal(await rpc(db, "activate_eobra_receivable_correction", [A, REC, SRC, preview.preview_hash]), id);
      assert.equal((await title(db)).adjusted_amount, "138.00");
      assert.equal((await db.query("select count(*)::int n from public.receivable_correction_policies")).rows[0].n, 1);
      await db.exec("reset role");
      assert.equal((await db.query("select count(*)::int n from finance_correction_private.revaluation_intents")).rows[0].n, 0);
    });
    await isolated("null pagination cannot disable the server row limit", async () => {
      await assert.rejects(rpc(db, "eobra_receivable_correction_candidates", [A, null, null]), /Paginação inválida/);
    });
    await isolated("explicit component edits keep correction intact and are preserved in the next month", async () => {
      await activate(db);
      await db.query("update public.receivables set discount_amount=5,adjusted_amount=124 where id=$1", [REC]);
      await month(db, "2026-04-01"); await rpc(db, "refresh_receivable_correction_policies", [A, null, 500]);
      assert.equal((await title(db)).adjusted_amount, "134.00");
      assert.equal((await title(db)).discount_amount, "5.00");
    });
    await isolated("finance operations continue monthly batches without company-admin permission", async () => {
      await activate(db); await month(db, "2026-04-01");
      await db.query("select set_config('test.denied','admin.company.manage',true)");
      assert.equal((await rpc(db, "refresh_receivable_correction_policies", [A, null, 500])).updated, 1);
      assert.equal((await rpc(db, "eobra_receivable_correction_candidates", [A, 20, 0])).total, 1);
      await assert.rejects(rpc(db, "preview_eobra_correction_index", [A, SOURCE_INDEX, IA]), /Sem permissão/);
    });
    await isolated("São Paulo reference month and integer HALF_UP match the pure financial engine", async () => {
      await db.exec("reset role");
      const boundary = (await db.query("select finance_correction_private.reference_month('2027-02-01T02:59:59Z')::text a,finance_correction_private.reference_month('2027-02-01T03:00:00Z')::text b")).rows[0];
      assert.deepEqual(boundary, { a: "2027-01-01", b: "2027-02-01" });
      await tenant(db); await bind(db); await db.exec("reset role");
      const calc = (await db.query("select finance_correction_private.evaluate($1,$2,'2026-01-01',1000,'2026-03-01',0.05,0,0,0,0) result", [A, IA])).rows[0].result;
      const exact = calculateIndexNumberAmount({ original_amount: "0.05", base_value: "1000.000000", reference_value: "1200.000000" });
      assert.equal(calc.current_amount, exact.adjusted_principal_amount);
      assert.equal(calc.correction_amount, exact.correction_amount);
    });
  } finally { await db.close(); }
});
