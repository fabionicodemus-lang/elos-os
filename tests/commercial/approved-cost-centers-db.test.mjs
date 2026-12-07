import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migration = readFileSync(new URL('../../supabase/migrations/20261207145516_commercial_feasibility_model_cost_centers.sql', import.meta.url), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [user, company, other, project, study] = [1,2,3,4,5].map(id);
const metrics = { land_cost: 2375665.77, design_cost: 1357186.64, commission_cost: 4071559.92,
  marketing_cost: 1357186.64, tax_cost: 2714373.28, central_office_cost: 288000,
  financial_cost: 0, available_vgv: 67859332, total_cost: 52162472.75 };
const model = { version: 2, expenses: [
  { category: 'land', name: 'Outorga provisória', kind: 'fixed', value: 2013660.14 },
  { category: 'land', name: 'Comissão terreno', kind: 'fixed', value: 362005.63 },
  { category: 'marketing', name: 'Marketing', kind: 'pct', value: 2 },
] };

test('approved snapshot produces complete cost centers without duplicating land or overwriting manual budgets', async t => {
  const db = new PGlite();
  const q = (sql,args=[]) => db.query(sql,args);
  const value = async (sql,args=[]) => (await q(sql,args)).rows[0]?.v;
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
      create function public.has_company_permission(c uuid,p text) returns boolean language sql stable as $$select c=nullif(current_setting('test.company',true),'')::uuid and current_setting('test.manage',true)='yes'$$;
      create table projects(id uuid primary key, company_id uuid);
      create table commercial_development_profiles(project_id uuid,company_id uuid,baseline_study_id uuid,baseline_metrics jsonb);
      create table commercial_feasibility_studies(id uuid primary key,company_id uuid,status text,model jsonb,
        land_cash_amount numeric default 0,iptu_amount numeric default 0,other_land_amount numeric default 0,
        onerous_grant_amount numeric default 0,marketing_amount numeric default 0,central_office_amount numeric default 0,financial_cost_amount numeric default 0);
      create table engineering_services(id uuid primary key default gen_random_uuid(),company_id uuid,code text,description text,unit text,group_code text,
        default_method text,notes text,status text,development_cost_category text,created_by uuid,updated_at timestamptz,unique(company_id,code));
      create table development_cost_budgets(id uuid primary key default gen_random_uuid(),company_id uuid,project_id uuid,service_id uuid,budget_amount numeric,
        source text,source_study_id uuid,created_by uuid,updated_by uuid,updated_at timestamptz,unique(project_id,service_id));
      insert into projects values('${project}','${company}');
      select set_config('test.uid','${user}',false),set_config('test.company','${company}',false),set_config('test.manage','yes',false);`);
    await q('insert into commercial_feasibility_studies(id,company_id,status,model) values($1,$2,\'converted\',$3)',[study,company,model]);
    await q('insert into commercial_development_profiles values($1,$2,$3,$4)',[project,company,study,metrics]);
    await db.exec(migration); await db.exec(migration);
    const apply = () => value('select public.apply_feasibility_development_budget($1) v',[project]);
    const budgets = () => value(`select jsonb_object_agg(s.development_cost_category,b.budget_amount) v from development_cost_budgets b join engineering_services s on s.id=b.service_id where b.project_id=$1`,[project]);
    await t.test('v2 uses approved totals with legacy columns zero; outorga is split once',async()=>{
      assert.deepEqual(await apply(),{centros:9,orcado:12163972.25});
      assert.deepEqual(await budgets(),{land:362005.63,onerous_grant:2013660.14,design:1357186.64,commission:4071559.92,marketing:1357186.64,taxes:2714373.28,central_office:288000,financial:0,cancellations:0});
      assert.deepEqual(await value('select baseline_metrics v from commercial_development_profiles'),metrics);
      assert.deepEqual(await value('select model v from commercial_feasibility_studies'),model);
      await apply(); assert.equal(await value('select count(*)::int v from development_cost_budgets'),9);
    });
    await t.test('manual budgets survive and are excluded from the updated count',async()=>{
      await db.exec("update development_cost_budgets set source='manual',budget_amount=777 where service_id in(select id from engineering_services where code='INC.05')");
      assert.equal((await apply()).centros,8); assert.equal((await budgets()).marketing,777);
    });
    await t.test('percentage outorga uses the approved VGV and rounded expense amount',async()=>{
      const pctModel={version:2,expenses:[{category:'land',name:'Outorga onerosa',kind:'pct',value:1}]};
      await q('update commercial_feasibility_studies set model=$1',[pctModel]);
      await apply(); const b=await budgets(); assert.equal(b.onerous_grant,678593.32); assert.equal(b.land,1697072.45);
    });
    await t.test('legacy studies preserve land split and snapshot costs',async()=>{
      await db.exec("update commercial_feasibility_studies set model=null,onerous_grant_amount=500,land_cash_amount=999,marketing_amount=888");
      await apply(); assert.equal((await budgets()).onerous_grant,500); assert.equal((await budgets()).land,2375165.77);
    });
    await t.test('null identity, foreign company and insufficient permission cannot mutate',async()=>{
      const before=await budgets();
      for(const [key,bad,restore] of [['test.uid','',user],['test.company',other,company],['test.manage','no','yes']]){
        await q('select set_config($1,$2,false)',[key,bad]);
        await assert.rejects(apply(),/Sem permissão/);
        await q('select set_config($1,$2,false)',[key,restore]);
      }
      assert.deepEqual(await budgets(),before);
    });
    await t.test('cross-company or unapproved baseline cannot be used',async()=>{
      await q('update commercial_feasibility_studies set company_id=$1',[other]);
      await assert.rejects(apply(),/aprovado não encontrado/);
      await q("update commercial_feasibility_studies set company_id=$1,status='draft'",[company]);
      await assert.rejects(apply(),/aprovado não encontrado/);
    });
    await t.test('only authenticated callers receive execute privilege',async()=>{
      assert.equal(await value("select has_function_privilege('anon','public.apply_feasibility_development_budget(uuid)','execute') v"),false);
      assert.equal(await value("select has_function_privilege('service_role','public.apply_feasibility_development_budget(uuid)','execute') v"),false);
      assert.equal(await value("select has_function_privilege('authenticated','public.apply_feasibility_development_budget(uuid)','execute') v"),true);
    });
  } finally {await db.close();}
});
