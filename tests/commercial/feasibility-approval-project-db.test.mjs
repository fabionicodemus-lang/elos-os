import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = name => readFileSync(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [user, company, other, entity, secondEntity, project, foreignProject, wrongSpe, archived] = [1,2,3,4,5,6,7,8,9].map(id);
const metrics = { total_units: 165, available_units: 151, apartment_area_m2: 8603, built_area_m2: 17490.31, available_vgv: 67859332, construction_cost: 39998500.5 };
const cashflow = [{ month: 0, receipts: 100, net: -200 }, { month: 12, receipts: 450, net: 300 }];

test('approval assigns an existing project atomically while preserving tenant isolation and approved bases', async t => {
  const db = new PGlite();
  const q = (sql, args=[]) => db.query(sql, args);
  const value = async (sql, args=[]) => (await q(sql,args)).rows[0]?.v;
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
      create table companies(id uuid primary key);
      create table legal_entities(id uuid primary key,company_id uuid,unique(company_id,id));
      create table projects(id uuid primary key default gen_random_uuid(),company_id uuid,name text,code text,city text,state text,
        status text,project_type text,legal_entity_id uuid,built_area_m2 numeric,private_area_m2 numeric,common_area_m2 numeric,
        total_units integer,construction_start_date date,delivery_date date,description text,notes text,created_by uuid);
      create table sales(id uuid primary key default gen_random_uuid(),company_id uuid,project_id uuid references projects(id),amount numeric);
      create table receivables(id uuid primary key default gen_random_uuid(),company_id uuid,project_id uuid references projects(id),paid_amount numeric);
      create function has_company_permission(c uuid,p text) returns boolean language sql stable as $$select auth.uid() is not null
        and c=nullif(current_setting('test.company',true),'')::uuid and coalesce(current_setting('test.deny',true),'')<>p$$;
      grant usage on schema public,auth to authenticated;
      grant select,insert,update on projects to authenticated;
      grant select on sales,receivables to authenticated;
      alter table projects enable row level security;
      create policy project_access on projects for all to authenticated using(has_company_permission(company_id,'projects.manage')) with check(has_company_permission(company_id,'projects.manage'));
      insert into auth.users values('${user}'); insert into companies values('${company}'),('${other}');
      insert into legal_entities values('${entity}','${company}'),('${secondEntity}','${company}');
      insert into projects(id,company_id,name,status,legal_entity_id,total_units,notes) values
        ('${project}','${company}','Paradise importado','active','${entity}',151,'Cadastro original'),
        ('${foreignProject}','${other}','Outra construtora','active',null,20,null),
        ('${wrongSpe}','${company}','Outra SPE','active','${secondEntity}',10,null),
        ('${archived}','${company}','Arquivada','archived','${entity}',10,null);
      insert into sales(company_id,project_id,amount) values('${company}','${project}',123456);
      insert into receivables(company_id,project_id,paid_amount) values('${company}','${project}',654321);
      select set_config('test.uid','${user}',false),set_config('test.company','${company}',false);`);
    for (const name of ['20261014062000_commercial_feasibility_studies.sql','20261014062100_commercial_feasibility_integrity.sql']) await db.exec(read(name));
    await db.exec('alter table commercial_feasibility_studies add column model jsonb, add column deleted_at timestamptz;');
    const migration = read('20261207144148_commercial_feasibility_existing_project.sql');
    await db.exec(migration); await db.exec(migration);
    await db.exec('set role authenticated');
    const create = () => value("insert into commercial_feasibility_studies(company_id,name,legal_entity_id,created_by,model,construction_start_date,construction_duration_months) values($1,'Paradise estudo',$2,$3,'{\"version\":2}',date '2025-11-01',48) returning id v",[company,entity,user]);
    const revision = s => value('select updated_at::text v from commercial_feasibility_studies where id=$1',[s]);
    const approve = async (s,p,expected,m=metrics,flow=cashflow) => value('select commercial_approve_feasibility_study($1,$2,$3,$4,$5) v',[s,p,expected??await revision(s),m,flow]);
    const countProjects = () => value('select count(*)::int v from projects');
    let approved;
    await t.test('links existing imported work without creating or changing operational records',async()=>{
      const before = await value("select jsonb_build_object('project',(select to_jsonb(p) from projects p where id=$1),'sales',(select jsonb_agg(s) from sales s),'receivables',(select jsonb_agg(r) from receivables r)) v",[project]);
      const count = await countProjects(); approved = await create();
      const result = await approve(approved,project);
      assert.equal(result.project_id,project); assert.equal(result.created_project,false);
      assert.equal(await countProjects(),count);
      const after = await value("select jsonb_build_object('project',(select to_jsonb(p) from projects p where id=$1),'sales',(select jsonb_agg(s) from sales s),'receivables',(select jsonb_agg(r) from receivables r)) v",[project]);
      assert.deepEqual(after,before);
      const base = (await q('select * from commercial_development_profiles where project_id=$1',[project])).rows[0];
      assert.equal(base.baseline_study_id,approved); assert.equal(base.approved_by,user);
      assert.deepEqual(base.baseline_metrics,metrics); assert.deepEqual(base.baseline_cashflow,cashflow);
      const study = (await q('select * from commercial_feasibility_studies where id=$1',[approved])).rows[0];
      assert.equal(study.status,'converted'); assert.equal(study.converted_project_id,project);
      assert.deepEqual(study.approved_metrics,base.baseline_metrics); assert.deepEqual(study.approved_cashflow,base.baseline_cashflow);
      assert.equal(String(study.approved_at),String(base.approved_at));
      await assert.rejects(q("update commercial_feasibility_studies set name='Alteração' where id=$1",[approved]),/imutável/);
    });
    await t.test('repeated approval and an occupied project never replace the approved base',async()=>{
      await assert.rejects(approve(approved,project),/concluído/);
      const s=await create(); await assert.rejects(approve(s,project),/já possui uma base/);
      assert.equal(await value('select approved_metrics v from commercial_feasibility_studies where id=$1',[s]),null);
      assert.equal(await value('select baseline_study_id v from commercial_development_profiles where project_id=$1',[project]),approved);
    });
    await t.test('rejects another tenant, another SPE, archived and missing projects',async()=>{
      for (const [p,message] of [[foreignProject,/nesta construtora/],[wrongSpe,/mesma incorporadora/],[archived,/arquivada/],[id(999),/nesta construtora/]]) {
        const s=await create(); await assert.rejects(approve(s,p),message);
        assert.equal(await value('select status v from commercial_feasibility_studies where id=$1',[s]),'draft');
        assert.equal(await value('select approved_metrics v from commercial_feasibility_studies where id=$1',[s]),null);
      }
    });
    await t.test('stale revisions, missing snapshots and invalid economics roll back without creating work',async()=>{
      const count=await countProjects();
      const s=await create(); await assert.rejects(approve(s,null,'2020-01-01'),/foi alterado/);
      await assert.rejects(approve(s,null,null,metrics,[]),/fluxo de caixa/);
      await assert.rejects(approve(s,null,null,{},cashflow),/válidos/);
      assert.equal(await countProjects(),count);
      assert.equal(await value('select approved_metrics v from commercial_feasibility_studies where id=$1',[s]),null);
    });
    await t.test('explicit new destination creates one planning project with the complete approved snapshot',async()=>{
      const s=await create(); const count=await countProjects(); const result=await approve(s,null);
      assert.equal(result.created_project,true); assert.equal(await countProjects(),count+1);
      const p=(await q('select *,delivery_date::text as delivery from projects where id=$1',[result.project_id])).rows[0];
      assert.equal(p.status,'planning'); assert.equal(p.company_id,company); assert.equal(p.legal_entity_id,entity);
      assert.equal(p.total_units,165); assert.equal(p.delivery,'2029-11-01');
    });
    await t.test('permission, authentication and deleted-study checks cannot be bypassed',async()=>{
      const s=await create();
      for (const permission of ['commercial.incorporation.approve','projects.manage']) {
        await q("select set_config('test.deny',$1,false)",[permission]); await assert.rejects(approve(s,null),/permissão/);
      }
      await q("select set_config('test.deny','',false)");
      await q("select set_config('test.uid','',false)");
      await assert.rejects(approve(s,null,'2026-01-01'),/não autenticado/);
      await q("select set_config('test.uid',$1,false)",[user]);
      await q('update commercial_feasibility_studies set deleted_at=now() where id=$1',[s]);
      await assert.rejects(approve(s,null),/não encontrado/);
      await db.exec('reset role; set role anon');
      await assert.rejects(approve(s,null,'2026-01-01'),/permission denied/);
      await db.exec('reset role; set role authenticated');
    });
    await t.test('legacy conversion remains compatible and the old project snapshot stays frozen',async()=>{
      const s=await create(); await q('update commercial_feasibility_studies set approved_metrics=$2,approved_cashflow=$3 where id=$1',[s,metrics,cashflow]);
      const result=await value('select commercial_convert_feasibility_study($1) v',[s]);
      assert.equal(result.created_project,true);
      await assert.rejects(q('update commercial_development_profiles set baseline_metrics=$1 where project_id=$2',[{},project]),/permission denied/);
    });
  } finally { await db.close(); }
});
