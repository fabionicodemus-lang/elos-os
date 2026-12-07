import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const dir = new URL("../../supabase/migrations/", import.meta.url);
const migration = readFileSync(new URL(readdirSync(dir).find(name => name.endsWith("_receivable_explicit_correction_policies.sql")), dir), "utf8");
const permissionsMigration = readFileSync(new URL(readdirSync(dir).find(name => name.endsWith("_receivable_correction_native_permissions.sql")), dir), "utf8");
const legacy = readFileSync(new URL("20260723_0013_open_receivables_use_latest_cub.sql", dir), "utf8").match(/create or replace function public\.set_receivable_automatic_correction\(\)[\s\S]*?\$\$;/)[0];
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PA = "11111111-1111-4111-8111-111111111111", PB = "22222222-2222-4222-8222-222222222222";
const UA = "12345678-1234-4234-8234-123456789abc", UB = "22345678-1234-4234-8234-123456789abc";
const IA = "33333333-3333-4333-8333-333333333333", IB = "44444444-4444-4444-8444-444444444444";
const RUN = "55555555-5555-4555-8555-555555555555", SRC = "66666666-6666-4666-8666-666666666666";
const REC = "77777777-7777-4777-8777-777777777777", SOURCE_INDEX = "88888888-8888-4888-8888-888888888888";
const INDEX_RECORD = "99999999-9999-4999-8999-999999999999", UNIT = "10101010-1010-4010-8010-101010101010", SALE = "20202020-2020-4020-8020-202020202020";

const data = () => ({
  status: "open", description: "Parcela sintética", due_date: "2031-05-01", original_amount: "100.00", current_amount: "128.00", paid_amount: "0.00", balance_amount: "128.00",
  interest_amount: "2.00", penalty_amount: "3.00", correction_amount: "20.00", other_accrual_amount: "4.00", discount_amount: "1.00",
  correction_locked: true,
  correction: { mode: "index_number", base_month: "2026-01", base_value: "1000.000000", reference_month: "2026-03", reference_value: "1100.000000", negative_variation_policy: "maximum_of_period", source_rule_id: "synthetic-rule", correct_until_settled: true, additional_rate: "0.000000", penalty_rate: "0.000000", interest_rate: "0.000000", compound_interest: false },
});

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon;create role authenticated;create schema auth;
    create table auth.users(id uuid primary key);insert into auth.users values('${UA}'),('${UB}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create function public.is_company_member(p_company uuid) returns boolean language sql stable as $$select auth.uid() is not null and p_company=nullif(current_setting('test.company',true),'')::uuid$$;
    create function public.has_company_permission(p_company uuid,p_permission text) returns boolean language sql stable as $$select public.is_company_member(p_company) and p_permission<>coalesce(current_setting('test.denied',true),'') and (coalesce(current_setting('test.allowed',true),'')='' or p_permission=any(string_to_array(current_setting('test.allowed',true),',')))$$;
    create table public.companies(id uuid primary key,name text);
    create table public.projects(id uuid primary key,company_id uuid references public.companies(id),name text);
    create table public.units(id uuid primary key,company_id uuid references public.companies(id),project_id uuid references public.projects(id),code text);
    create table public.sales(id uuid primary key,company_id uuid references public.companies(id),project_id uuid references public.projects(id),sale_date date,correction_start_month int);
    create table public.correction_indices(id uuid primary key,company_id uuid not null references public.companies(id),code text,name text,value_type text,status text);
    create table public.correction_index_values(id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id),correction_index_id uuid not null references public.correction_indices(id),reference_month date not null,value numeric(18,6) not null,notes text,created_by uuid references auth.users(id),created_at timestamptz default now(),updated_at timestamptz default now(),unique(company_id,correction_index_id,reference_month));
    create table public.receivables(id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id),project_id uuid not null references public.projects(id),sale_id uuid references public.sales(id),unit_id uuid references public.units(id),description text,due_date date,
      amount numeric(16,2) not null,adjusted_amount numeric(16,2) not null,paid_amount numeric(16,2),status text not null,correction_locked boolean not null,
      correction_index_id uuid references public.correction_indices(id),adjustment_index text,correction_base_month date,correction_base_value numeric(18,6),correction_reference_month date,correction_reference_value numeric(18,6),
      installment_interest_amount numeric(16,2),correction_amount numeric(16,2),late_fee_amount numeric(16,2),other_accrual_amount numeric(16,2),discount_amount numeric(16,2),
      source_system text,source_id text,created_by uuid references auth.users(id),created_at timestamptz default now(),updated_at timestamptz default now());
    create table public.eobra_migration_runs(id uuid primary key,company_id uuid references public.companies(id),source_host text,status text,reference_date date);
    create table public.eobra_migration_records(id uuid primary key,company_id uuid references public.companies(id),project_id uuid references public.projects(id),run_id uuid references public.eobra_migration_runs(id),entity text,source_id text,record_hash text,normalized_data jsonb);
    create table public.eobra_migration_ledger(id uuid primary key default gen_random_uuid(),company_id uuid references public.companies(id),run_id uuid references public.eobra_migration_runs(id),record_id uuid references public.eobra_migration_records(id),entity text,record_hash text,targets jsonb,disposition text);
    create table public.eobra_migration_relations(id uuid primary key default gen_random_uuid(),company_id uuid references public.companies(id),run_id uuid references public.eobra_migration_runs(id),record_id uuid references public.eobra_migration_records(id),role text,target_entity text,target_source_id text);
    create table public.eobra_source_indices(id uuid primary key default gen_random_uuid(),company_id uuid references public.companies(id),project_id uuid references public.projects(id),run_id uuid references public.eobra_migration_runs(id),record_id uuid references public.eobra_migration_records(id),entity text,source_host text,source_id text,parent_index_id uuid references public.eobra_source_indices(id),reference_month date,index_value numeric(24,10),details jsonb);
    create function public.receivable_month_distance(a date,b date) returns integer language sql immutable as $$select (extract(year from b)::int-extract(year from a)::int)*12+extract(month from b)::int-extract(month from a)::int$$;
    insert into public.companies values('${A}','Empresa sintética'),('${B}','Outra empresa');
    insert into public.projects values('${PA}','${A}','Obra sintética'),('${PB}','${B}','Outra obra');
    insert into public.units values('${UNIT}','${A}','${PA}','TEST-001');
    insert into public.sales values('${SALE}','${A}','${PA}','2001-01-01',4);
    insert into public.correction_indices values('${IA}','${A}','TEST','Índice sintético','index_number','active'),('${IB}','${B}','TEST','Índice de outra empresa','index_number','active');
    insert into public.eobra_migration_runs values('${RUN}','${A}','fixture.eobra.com.br','imported','2026-03-20');
    insert into public.eobra_migration_records values('${INDEX_RECORD}','${A}',null,'${RUN}','correction_index','index-source','hash-index','{"name":"Índice sintético","value_type":"index_number"}');
    insert into public.eobra_source_indices(id,company_id,run_id,record_id,entity,source_host,source_id,details) values('${SOURCE_INDEX}','${A}','${RUN}','${INDEX_RECORD}','correction_index','fixture.eobra.com.br','index-source','{"name":"Índice sintético","value_type":"index_number"}');
    insert into public.eobra_source_indices(company_id,run_id,record_id,entity,source_host,source_id,parent_index_id,reference_month,index_value,details)
      select '${A}','${RUN}','${INDEX_RECORD}','index_value','fixture.eobra.com.br','point-'||m,'${SOURCE_INDEX}',m::date,v,'{}' from(values('2026-01-01',1000),('2026-02-01',1200),('2026-03-01',1100),('2026-04-01',1300)) t(m,v);
    insert into public.receivables(id,company_id,project_id,sale_id,unit_id,description,due_date,amount,adjusted_amount,paid_amount,status,correction_locked,installment_interest_amount,correction_amount,late_fee_amount,other_accrual_amount,discount_amount,source_system,source_id,created_by)
      values('${REC}','${A}','${PA}','${SALE}','${UNIT}','Parcela sintética','2031-05-01',100,128,0,'open',true,2,20,3,4,1,'eobra_snapshot','fixture.eobra.com.br|receivable|receipt-source','${UA}');
    grant usage on schema public,auth to authenticated;
    grant select,insert,update,delete on public.correction_index_values to authenticated;
    grant select,update on public.receivables,public.correction_indices,public.sales to authenticated;
    grant select on public.projects,public.units to authenticated;
    do $$declare t text;begin foreach t in array array['correction_indices','correction_index_values','receivables','sales','projects','units'] loop
      execute format('alter table public.%I enable row level security',t);
      execute format('create policy tenant on public.%I for all to authenticated using(public.is_company_member(company_id)) with check(public.is_company_member(company_id))',t);
    end loop;end;$$;
    drop policy tenant on public.receivables;
    create policy native_receivable_read on public.receivables for select to authenticated using(public.has_company_permission(company_id,'receivables.view') or public.has_company_permission(company_id,'receivables.manage'));
    create policy native_receivable_update on public.receivables for update to authenticated using(public.has_company_permission(company_id,'receivables.manage')) with check(public.has_company_permission(company_id,'receivables.manage'));
  `);
  await db.query("insert into public.eobra_migration_records values($1,$2,$3,$4,'receivable','receipt-source','hash-receipt',$5)", [SRC, A, PA, RUN, data()]);
  await db.query("insert into public.eobra_migration_ledger(company_id,run_id,record_id,entity,record_hash,targets,disposition) values($1,$2,$3,'receivable','hash-receipt',$4,'canonical')", [A, RUN, SRC, { receivables: REC }]);
  await db.query("insert into public.eobra_migration_relations(company_id,run_id,record_id,role,target_entity,target_source_id) values($1,$2,$3,'correction_index','correction_index','index-source')", [A, RUN, SRC]);
  await db.exec(legacy);
  await db.exec("create trigger receivables_automatic_correction before insert or update on public.receivables for each row execute function public.set_receivable_automatic_correction()");
  await db.exec(migration);
  await db.exec(permissionsMigration);
  await db.exec("alter table public.eobra_migration_records add column archive_type text not null default ''");
  await db.exec(readFileSync(new URL("20261202194000_eobra_correction_supplemental_evidence.sql", dir), "utf8"));
  await db.exec(readFileSync(new URL("20261202203500_eobra_atomic_correction_review.sql", dir), "utf8"));
  await db.exec(readFileSync(new URL("20261202210000_eobra_correction_preview_batch.sql", dir), "utf8"));
  await db.exec(readFileSync(new URL("20261207193000_eobra_historical_settlement_reconciliation.sql", dir), "utf8"));
  await db.exec(readFileSync(new URL("20261207200000_eobra_reviewed_rounding_adoption.sql", dir), "utf8"));
  await month(db, "2026-03-01");
  await tenant(db, A, UA);
  return db;
}

async function tenant(db, company = A, user = UA) {
  await db.exec("reset role");
  await db.query("select set_config('test.company',$1,false),set_config('test.uid',$2,false),set_config('test.denied','',false),set_config('test.allowed','',false)", [company, user]);
  await db.exec("set role authenticated");
}

async function month(db, value) {
  assert.match(value, /^\d{4}-\d{2}-01$/);
  await db.exec("reset role");
  await db.exec(`create or replace function finance_correction_private.current_month() returns date language sql stable security invoker set search_path='' as $$select date '${value}'$$`);
  await db.exec("set role authenticated");
}

async function rpc(db, name, args) {
  return (await db.query(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) result`, args)).rows[0].result;
}
async function permissionDenied(db, run) {
  await db.exec("savepoint permission_denial");
  try { await assert.rejects(run, /Sem permissão/); }
  finally { await db.exec("rollback to savepoint permission_denial; release savepoint permission_denial"); }
}
async function bind(db) {
  const preview = await rpc(db, "preview_eobra_correction_index", [A, SOURCE_INDEX, IA]);
  assert.equal(preview.ok, true, JSON.stringify(preview));
  return rpc(db, "bind_eobra_correction_index", [A, SOURCE_INDEX, IA, preview.preview_hash]);
}
async function activate(db) {
  await bind(db);
  const preview = await rpc(db, "preview_eobra_receivable_correction", [A, REC, SRC]);
  assert.equal(preview.ok, true, JSON.stringify(preview));
  return rpc(db, "activate_eobra_receivable_correction", [A, REC, SRC, preview.preview_hash]);
}
async function title(db) { return (await db.query("select * from public.receivables where id=$1", [REC])).rows[0]; }


export { fixture, tenant, month, rpc, permissionDenied, bind, activate, title, data, A, B, PA, PB, UA, UB, IA, IB, RUN, SRC, REC, SOURCE_INDEX, INDEX_RECORD, UNIT, SALE };
