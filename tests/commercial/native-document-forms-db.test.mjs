import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {PGlite} from '@electric-sql/pglite';
const read=p=>readFileSync(new URL('../../supabase/migrations/'+p,import.meta.url),'utf8');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const [company,other,project,otherProject,user,cub,ipca,otherIndex]=[1,2,3,4,5,6,7,8].map(id);
test('native forms save reviewed facts atomically with tenant, permission and duplicate protection',async t=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema finance_private;
 create table auth.users(id uuid primary key);create table companies(id uuid primary key);create table projects(id uuid primary key,company_id uuid,name text);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create function has_company_permission(c uuid,p text) returns boolean language sql stable as $$select auth.uid() is not null and c=nullif(current_setting('test.company',true),'')::uuid and coalesce(current_setting('test.deny',true),'')<>p$$;
 create function test_now() returns timestamptz language sql stable as $$select current_setting('test.clock')::timestamptz$$;
 select set_config('test.clock','2026-11-15T12:00Z',false),set_config('test.uid','${user}',false),set_config('test.company','${company}',false);
 create table correction_indices(id uuid primary key,company_id uuid,code text,name text,value_type text,status text);
 create table correction_index_values(id uuid primary key default gen_random_uuid(),company_id uuid,correction_index_id uuid,reference_month date,value numeric,unique(company_id,correction_index_id,reference_month));
 create table sales(id uuid primary key,company_id uuid,project_id uuid,status text default 'active',source_system text,sale_date date,correction_start_month integer default 0,created_by uuid,updated_at timestamptz default now());
 create table engineering_budgets(id uuid primary key,company_id uuid,project_id uuid,reference_date date,status text default 'draft',source_system text,updated_at timestamptz default now());
 create table engineering_services(id uuid primary key);create table engineering_budget_items(id uuid primary key);
 create table receivables(id uuid primary key,company_id uuid,project_id uuid,sale_id uuid,due_date date,amount numeric,status text default 'open',source_system text,paid_amount numeric default 0,correction_locked boolean default false,correction_index_id uuid,adjustment_index text,correction_base_month date,correction_reference_month date,correction_base_value numeric,correction_reference_value numeric,correction_amount numeric default 0,installment_interest_amount numeric default 0,late_fee_amount numeric default 0,other_accrual_amount numeric default 0,discount_amount numeric default 0,adjusted_amount numeric default 0,updated_at timestamptz default now());
 create table finance_collections(id uuid primary key default gen_random_uuid(),company_id uuid,receivable_id uuid,status text,correction_snapshot jsonb);
 create function receivable_month_distance(a date,b date) returns integer language sql as $$select (extract(year from b)::int-extract(year from a)::int)*12+extract(month from b)::int-extract(month from a)::int$$;
 create function finance_private.collection_prepare(p_company uuid,p_receivable uuid) returns uuid language plpgsql security definer set search_path='' as $$declare r public.receivables;v uuid;begin
 select * into r from public.receivables where id=p_receivable and company_id=p_company for update;
 insert into public.finance_collections(company_id,receivable_id,status,correction_snapshot) values(p_company,r.id,'prepared',jsonb_build_object('locked',r.correction_locked)) returning id into v;return v;end$$;
 grant usage on schema public,auth,finance_private to authenticated,service_role;
 insert into companies values('${company}'),('${other}');insert into projects(id,company_id) values('${project}','${company}'),('${otherProject}','${other}');insert into auth.users values('${user}');
 insert into correction_indices values('${cub}','${company}','CUB-SC','CUB','index_number','active'),('${ipca}','${company}','IPCA','IPCA','percentage','active'),('${otherIndex}','${other}','CUB-SC','CUB','index_number','active');
 insert into correction_index_values(company_id,correction_index_id,reference_month,value) values('${company}','${cub}','2026-09-01',100),('${company}','${cub}','2026-10-01',110),('${company}','${cub}','2026-11-01',115),('${company}','${ipca}','2026-11-01',1);
`);
 await db.exec(read('20261014091000_preconstruction_budget_indexation.sql'));
 const legacy=read('20260723_0013_open_receivables_use_latest_cub.sql');
 await db.exec(legacy.slice(legacy.indexOf('create or replace function'),legacy.indexOf('-- Recalcula imediatamente')).replaceAll('now()','public.test_now()'));
 await db.exec(`create trigger receivables_automatic_correction before insert or update on receivables for each row execute function set_receivable_automatic_correction();`);
 await db.exec(read('20261127145736_project_contract_adjustment_policies.sql').replaceAll('now()','public.test_now()'));
 await db.exec(`create trigger correction_values_refresh_receivables after insert or update or delete on correction_index_values for each row execute function refresh_receivables_after_index_change();`);

 await db.exec(`
 create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key,bucket_id text,name text);alter table storage.objects enable row level security;
 create table legal_entities(id uuid primary key,company_id uuid,unique(company_id,id));
 create table clients(id uuid primary key default gen_random_uuid(),company_id uuid,name text,person_type text,tax_id text,email text,phone text,address text,city text,state text,status text default 'active',created_by uuid);
 create table units(id uuid primary key default gen_random_uuid(),company_id uuid,project_id uuid,code text,status text default 'available',updated_at timestamptz default now());
 alter table sales alter column id set default gen_random_uuid();
 alter table sales add column unit_id uuid references units(id),add column client_id uuid references clients(id),add column number text,add column contract_number text,add column total_amount numeric,add column commission_pct numeric,add column commission_amount numeric,add column broker_name text,add column payment_plan_available boolean,add column notes text,add column source_id text;
 create unique index sales_native_source on sales(company_id,source_system,source_id);
 create unique index sales_active_unit on sales(unit_id) where status='active';
 alter table receivables alter column id set default gen_random_uuid();
 alter table receivables add column client_id uuid,add column unit_id uuid,add column category text check(category in('entry','monthly','reinforcement','keys','post_keys','other')),add column description text,add column sequence_number integer,add column sequence_total integer,add column interest_rate_monthly numeric,add column notes text,add column source_id text,add column created_by uuid;
 create table commercial_sale_parties(id uuid primary key default gen_random_uuid(),company_id uuid,project_id uuid,sale_id uuid,client_id uuid,role text,ownership_percent numeric check(ownership_percent between 0 and 100),is_primary boolean,joined_at date,created_by uuid);
 create table commercial_sale_units(id uuid primary key default gen_random_uuid(),company_id uuid,project_id uuid,sale_id uuid,unit_id uuid,is_primary boolean,allocated_amount numeric check(allocated_amount>=0),source_system text,created_by uuid);
 insert into clients(id,company_id,name) values('${id(11)}','${company}','Comprador'),('${id(12)}','${other}','Outro');
 insert into units(id,company_id,project_id,code) select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${company}','${project}',n::text from generate_series(20,40) n;
 insert into units values('${id(41)}','${other}','${otherProject}','Outro','available',now());
 `);
 for(const f of ['20261014062000_commercial_feasibility_studies.sql','20261014062100_commercial_feasibility_integrity.sql','20261014194000_feasibility_managed_assumptions.sql','20261014195500_feasibility_managed_assumptions_integrity.sql','20261014203000_feasibility_cub_baseline.sql','20261014100000_elos_ia_safe_write.sql','20261127201837_ai_feasibility_review.sql','20261130150000_ai_feasibility_partial_rows.sql'])await db.exec(read(f));
 await db.exec('create table development_cost_budgets(id uuid primary key,company_id uuid,source_study_id uuid)');
 await db.exec(read('20261203202704_feasibility_study_deletion.sql'));
 await db.exec(`create table suppliers(id uuid primary key);create table payables(id uuid primary key);create table engineering_takeoff_locations(id uuid primary key);create table profiles(id uuid primary key,full_name text);create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
 create table execution_service_contracts(id uuid primary key,company_id uuid,project_id uuid,supplier_id uuid,status text,start_date date,end_date date,current_value numeric,measured_value numeric,retention_percent numeric,guarantee_percent numeric);
 create table execution_service_contract_items(id uuid primary key,company_id uuid,project_id uuid,contract_id uuid,service_id uuid,location_id uuid,service_code text,service_name text,location_name text,unit_snapshot text,contracted_quantity numeric,measured_quantity numeric,unit_price numeric,measured_value numeric);
 `);
 const measurementSql=read('20260728_0039_execution_contract_measurements.sql');
 for(const table of ['execution_contract_measurements','execution_contract_measurement_items','execution_contract_measurement_audit']){
  const ddl=measurementSql.match(new RegExp(String.raw`create table if not exists public.${table} \([\s\S]*?\n\);`))?.[0];
  assert.ok(ddl,table);await db.exec(ddl);
 }
 await db.exec('alter table execution_contract_measurements add column over_contract_confirmed boolean default false,add column over_contract_confirmed_by uuid,add column over_contract_confirmed_at timestamptz');
 await db.exec(read('20260803_0073_execution_contract_measurements_v2.sql'));
 await db.exec(`insert into suppliers values('${id(60)}');insert into engineering_services values('${id(63)}');insert into execution_service_contracts values('${id(61)}','${company}','${project}','${id(60)}','active','2026-01-01','2026-12-31',10000,0,5,0);insert into execution_service_contract_items values('${id(62)}','${company}','${project}','${id(61)}','${id(63)}',null,'S01','Serviço',null,'m2',100,0,100,0);`);
 const migration=read('20261204173248_native_document_forms.sql');await db.exec(migration);await db.exec(migration);
 const q=(s,p=[])=>db.query(s,p);const val=async(s,p=[])=>(await q(s,p)).rows[0]?.v;
 const role=async(r='authenticated')=>db.exec(`reset role;set role ${r}`);
 const count=async(table)=>{await role('postgres');const n=Number(await val(`select count(*) v from ${table}`));await role();return n;};
 const prepare=(kind,payload={},proj=project)=>val("insert into ai_action_proposals(company_id,project_id,turn_id,persona,action_type,required_permission,title,payload,preview,created_by) values($1,$2,gen_random_uuid(),'diretoria',$3,'ignored','Documento',$4,'{}',$5) returning id v",[company,proj,kind,payload,user]);
 const saleData=(n=20)=>({number:'V-'+n,contract_number:'C-'+n,sale_date:'2026-09-10',total_amount:1000,commission_pct:2,buyers:[{client_id:id(11),name:'Comprador',role:'buyer'}],units:[{unit_id:id(n)}],installments:[{description:'Entrada',category:'entry',due_date:'2026-12-10',amount:400},{description:'Mensal',category:'monthly',due_date:'2027-01-10',amount:600}],adjustment:{mode:'none',reason:'Sem correção contratada'}});
 const saveSale=(data,n,proposal=null,c=company,proj=project)=>val('select commercial_create_native_sale($1,$2,$3,$4,$5) v',[c,proj,id(n+100),proposal,data]);
 await role();
 await t.test('sale preparation creates no operational records; tenant and initial review state are validated',async()=>{
  await prepare('commercial_sale_create',saleData());assert.equal(await count('sales'),0);assert.equal(await count('receivables'),0);
  await assert.rejects(prepare('commercial_sale_create',{},otherProject),/Empreendimento/);
  await assert.rejects(q("insert into ai_action_proposals(company_id,project_id,turn_id,persona,action_type,required_permission,title,created_by,status) values($1,$2,gen_random_uuid(),'diretoria','commercial_sale_create','sales.manage','Fraude',$3,'executed')",[company,project,user]),/revisão|policy/);
 });
 await t.test('edited sale and installments save together, source stays immutable, retry returns same sale',async()=>{
  const original=saleData(),p=await prepare('commercial_sale_create',original);const edited={...original,number:'VEN-REVISADA'};
  const result=await saveSale(edited,20,p);assert.deepEqual(await saveSale(edited,20,p),result);
  assert.equal(await count('sales'),1);assert.equal(await count('receivables'),2);
  const memory=await val('select payload v from ai_action_proposals where id=$1',[p]);assert.equal(memory.number,original.number);
  assert.equal((await val('select reviewed_payload v from ai_action_proposals where id=$1',[p])).number,'VEN-REVISADA');
  await role('postgres');const s=(await q('select * from sales where id=$1',[result.sale_id])).rows[0];assert.equal(Number(s.commission_amount),20);assert.ok(s.adjustment_policy_id);
  assert.equal(await val('select mode v from contract_adjustment_versions where id=$1',[s.adjustment_policy_id]),'none');
  assert.equal(Number(await val("select count(*) v from receivables where sale_id=$1 and status='open' and paid_amount=0",[result.sale_id])),2);await role();
 });
 await t.test('financial error rolls back buyer, unit, sale, installments and proposal status',async()=>{
  const d=saleData(21);d.buyers=[{create_new:true,name:'Cliente novo',person_type:'PF',tax_id:'12345678901'}];d.installments[1].category='invalid';const p=await prepare('commercial_sale_create',d);
  const before=await count('clients');await assert.rejects(saveSale(d,21,p),/check constraint/);
  assert.equal(await count('clients'),before);assert.equal(await count('sales'),1);assert.equal(await val('select status v from ai_action_proposals where id=$1',[p]),'pending_review');
  await role('postgres');assert.equal(await val('select status v from units where id=$1',[id(21)]),'available');await role();
  d.installments[1].category='monthly';await saveSale(d,21,p);assert.equal(await count('sales'),2);
 });
 await t.test('multi-unit and multi-party sale uses explicit principal and preserves unknown allocations',async()=>{
  const d=saleData(22);d.units.push({unit_id:id(23)});d.buyers.push({create_new:true,name:'Cocomprador',person_type:'OTHER',role:'co_buyer'});
  const r=await saveSale(d,22);await role('postgres');assert.equal(Number(await val('select count(*) v from commercial_sale_units where sale_id=$1',[r.sale_id])),2);
  assert.equal(Number(await val('select count(*) v from commercial_sale_parties where sale_id=$1',[r.sale_id])),2);assert.equal(await val('select allocated_amount v from commercial_sale_units where sale_id=$1 limit 1',[r.sale_id]),null);await role();
 });
 await t.test('index contract uses official calculation and pending choice never becomes no correction',async()=>{
  const d=saleData(24);d.adjustment={mode:'phased',base_month:'2026-09-01',keys_month:'2026-10-01',pre_index_id:cub,post_index_id:ipca,pre_interval:1,post_interval:1,pre_lag:0,post_lag:0,start_month:0,limit_rule:'current_month',reason:'CUB-SC antes das chaves e IPCA após'};
  const r=await saveSale(d,24);await role('postgres');const parcel=(await q('select * from receivables where sale_id=$1 limit 1',[r.sale_id])).rows[0];assert.ok(parcel.adjustment_policy_id);assert.equal(parcel.adjustment_calculation.ready,true);assert.ok(Number(parcel.correction_amount)>0);await role();
  const pending=saleData(25);pending.adjustment={mode:'pending'};const r2=await saveSale(pending,25);await role('postgres');assert.equal((await val('select adjustment_calculation v from receivables where sale_id=$1 limit 1',[r2.sale_id])).ready,false);await role();
 });
 await t.test('permissions, tenant references, stale preparations, sum mismatch and duplicate unit are rejected',async()=>{
  const d=saleData(26);await assert.rejects(saveSale({...d,total_amount:2000},26),/soma/);
  await assert.rejects(saveSale({...d,buyers:[{client_id:id(12)}]},26),/cliente/);
  await assert.rejects(saveSale({...d,units:[{unit_id:id(41)}]},26),/Unidade/);
  await assert.rejects(saveSale(d,26,null,other),/permissão/);
  await assert.rejects(saveSale({...d,units:[{unit_id:id(20)}]},26),/indisponível/);
  await q("select set_config('test.deny','receivables.manage',false)");await assert.rejects(saveSale(d,26),/permissão/);await q("select set_config('test.deny','',false)");
  const p=await prepare('commercial_sale_create',d);await role('postgres');await q("update ai_action_proposals set expires_at=now()-interval '1 second' where id=$1",[p]);await role();await assert.rejects(saveSale(d,26,p),/expirada/);
  await role('anon');await assert.rejects(saveSale(d,26),/permission denied/);await role();
 });
 await t.test('measurement uses the existing save RPC with reviewed values and atomically records confirmation',async()=>{
  const original={contractId:id(61),periodStart:'2026-11-01',periodEnd:'2026-11-30',items:[{contract_item_id:id(62),current_quantity:5}]};const p=await prepare('execution_contract_measurement',original);
  const reviewed={...original,taxWithholding:10,items:[{contract_item_id:id(62),current_quantity:7}]};
  const save=data=>val('select ai_save_native_measurement($1,$2,$3) v',[company,p,data]);
  await assert.rejects(save({...reviewed,items:[{contract_item_id:id(62),current_quantity:120}]}),/ultrapassa|check constraint/);assert.equal(await count('execution_contract_measurements'),0);
  const r=await save(reviewed);assert.deepEqual(await save(reviewed),r);assert.equal(await count('execution_contract_measurements'),1);
  await role('postgres');const row=(await q('select * from execution_contract_measurements where id=$1',[r.measurement_id])).rows[0];assert.equal(row.status,'draft');assert.equal(Number(row.gross_amount),700);assert.equal(Number(row.net_amount),655);assert.equal(row.payable_id,null);await role();
  assert.equal((await val('select payload v from ai_action_proposals where id=$1',[p])).items[0].current_quantity,5);
 });
 await t.test('editing complete document payment and CUB groups updates all members together',async()=>{
  const body={study:{name:'Documento',entry_pct:20,during_construction_pct:40,keys_pct:20,post_keys_pct:20,vgv_cub_index_name:'CUB-SC',vgv_cub_reference_month:'2026-09-01',vgv_cub_base_value:100},unit_types:[],construction_areas:[]};
  const p=await prepare('commercial_feasibility_import',body);const r=await val('select ai_confirm_feasibility_import($1,$2,$3) v',[company,p,body]);
  const edited={...body,study:{...body.study,entry_pct:25,during_construction_pct:35,vgv_cub_base_value:110}};
  const stamp=await val('select updated_at::text v from commercial_feasibility_studies where id=$1',[r.study_id]);
  await val('select ai_revise_feasibility_import($1,$2,1,$3,$4) v',[company,r.study_id,edited,stamp]);
  assert.equal(Number(await val('select entry_pct v from commercial_feasibility_studies where id=$1',[r.study_id])),25);assert.equal(Number(await val('select during_construction_pct v from commercial_feasibility_studies where id=$1',[r.study_id])),35);assert.equal(Number(await val('select vgv_cub_base_value v from commercial_feasibility_studies where id=$1',[r.study_id])),110);
 });
 await t.test('manual native study saves atomic collections, rejects stale writes and preserves approved/deleted drafts',async()=>{
  const body={study:{name:'Estudo nativo',entry_pct:20,during_construction_pct:40,keys_pct:20,post_keys_pct:20},unit_types:[{name:'Tipo',quantity:2,private_area_m2:50,sale_price_m2:10000,barter_units:0}],construction_areas:[{name:'Lazer',area_m2:100,cost_m2:2000}]};
  const save=(study,data,stamp=null,c=company)=>val('select commercial_save_feasibility_draft($1,$2,$3,$4,null) v',[c,study,data,stamp]);
  const r=await save(null,body);assert.equal(Number(await val('select count(*) v from commercial_feasibility_unit_types where study_id=$1',[r.study_id])),1);
  await assert.rejects(save(r.study_id,body,'2000-01-01'),/alterado/);await assert.rejects(save(r.study_id,body,null,other),/permissão/);
  const stamp=await val('select updated_at::text v from commercial_feasibility_studies where id=$1',[r.study_id]);await save(r.study_id,{...body,study:{...body.study,name:'Revisado'}},stamp);
  assert.equal(await val('select name v from commercial_feasibility_studies where id=$1',[r.study_id]),'Revisado');
  await q('select commercial_delete_feasibility_study($1,$2)',[company,r.study_id]);await assert.rejects(save(r.study_id,body,stamp),/indisponível/);
 });
 }finally{await db.close()}
});
