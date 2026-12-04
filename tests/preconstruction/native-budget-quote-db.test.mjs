import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {PGlite} from '@electric-sql/pglite';
const sql=f=>readFileSync(new URL('../../supabase/migrations/'+f,import.meta.url),'utf8');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const user=id(1),company=id(2),project=id(3),other=id(4),otherProject=id(5),supplier=id(6),quote=id(7),item=id(8);
const ddl=(source,name)=>{const m=source.match(new RegExp(`create table if not exists public.${name} \\([\\s\\S]*?\\n\\);`));assert.ok(m,name);return m[0];};

test('native budget and quotation transactions preserve tenant, review, atomicity and original documents',async t=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;
 create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table companies(id uuid primary key);create table projects(id uuid primary key,company_id uuid references companies(id));
 create function has_company_permission(target_company_id uuid,target_permission text) returns boolean language sql stable as $$select target_company_id=nullif(current_setting('test.company',true),'')::uuid and target_permission<>coalesce(current_setting('test.denied',true),'')$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key,bucket_id text,name text);alter table storage.objects enable row level security;
 create table suppliers(id uuid primary key);create table execution_material_requests(id uuid primary key);create table execution_material_request_items(id uuid primary key);create table engineering_inputs(id uuid primary key);create table engineering_services(id uuid primary key);
 grant usage on schema public,auth to authenticated;
 insert into auth.users values('${user}');insert into companies values('${company}'),('${other}');insert into projects values('${project}','${company}'),('${otherProject}','${other}');insert into suppliers values('${supplier}');
 insert into execution_material_requests values('${id(10)}');insert into execution_material_request_items values('${id(11)}');insert into engineering_inputs values('${id(12)}');
 select set_config('test.uid','${user}',false),set_config('test.company','${company}',false),set_config('test.denied','',false);
 `);
 await db.exec(sql('20261014100000_elos_ia_safe_write.sql'));
 await db.exec('alter table ai_action_proposals add column reviewed_payload jsonb');
 const budget=sql('20260724_0014_engineering_budgets.sql');for(const name of ['engineering_budgets','engineering_budget_groups','engineering_budget_items'])await db.exec(ddl(budget,name));
 await db.exec('alter table engineering_budgets add column is_base boolean default false;alter table engineering_budget_groups add column parent_group_id uuid references engineering_budget_groups(id)');
 const procurement=sql('20260729_0041_procurement_material_quotations.sql');
 for(const name of ['procurement_material_quotations','procurement_material_quotation_items','procurement_material_quotation_suppliers','procurement_material_quotation_offers','procurement_material_quotation_offer_items','procurement_material_quotation_awards','procurement_material_quotation_audit'])await db.exec(ddl(procurement,name));
 await db.exec(sql('20261018164938_brisa_quotation_refresh_aliases.sql'));await db.exec(sql('20260729_0041a_procurement_material_quotation_offer_fix.sql'));
 const migration=sql('20261204190016_native_budget_quote_forms.sql');await db.exec(migration);await db.exec(migration);
 await db.exec('create trigger ai_native_proposal_guard before insert or update on ai_action_proposals for each row execute function ai_native_proposal_guard()');
 await db.exec(`insert into procurement_material_quotations(id,company_id,project_id,sequence_no,quotation_number,title,status,response_deadline,created_by) values('${quote}','${company}','${project}',1,'COT1','Materiais','collecting','2026-12-31','${user}');
 insert into procurement_material_quotation_suppliers(company_id,project_id,quotation_id,supplier_id,supplier_name) values('${company}','${project}','${quote}','${supplier}','Fornecedor');
 insert into procurement_material_quotation_items(id,company_id,project_id,quotation_id,request_id,request_item_id,input_id,request_number,input_code,input_name,unit_snapshot,category_snapshot,cost_center_code,cost_center_name,requested_quantity,quantity_to_quote) values('${item}','${company}','${project}','${quote}','${id(10)}','${id(11)}','${id(12)}','SOL1','M1','Areia','m3','material','CC1','Obra',100,100);
 insert into engineering_budgets(id,company_id,project_id,code,name,status,created_by,is_base) values('${id(13)}','${company}','${project}','BASE','Base aprovada','approved','${user}',true);
 set role authenticated;`);
 const val=async(q,p=[]) =>(await db.query(q,p)).rows[0]?.v;
 const prepare=(kind,payload={},proj=project)=>val("insert into ai_action_proposals(company_id,project_id,turn_id,persona,action_type,required_permission,title,payload,created_by) values($1,$2,gen_random_uuid(),'engenharia',$3,'spoof','Documento',$4,$5) returning id v",[company,proj,kind,payload,user]);
 const admin=async(q,p=[])=>{await db.exec('reset role');try{return await val(q,p);}finally{await db.exec('set role authenticated');}};
 const count=table=>admin(`select count(*)::int v from ${table}`);
 const data={code:'ORC',name:'Orçamento',version:'R01',reference_date:'2026-12-01',area_m2:50,bdi_percentage:10,groups:[{code:'1',name:'Estrutura',parent_code:''},{code:'1.1',name:'Concreto',parent_code:'1'}],items:[{description:'Concreto',unit:'m3',quantity:10,material_unit_cost:550,labor_unit_cost:100,group_code:'1.1',document_total:6500},{description:'Serviço global',unit:'vb',quantity:1,unit_price:500,source:'Orçamento!A10',document_total:500}]};
 const saveBudget=(payload,proposal=null,request=id(20),proj=project,c=company)=>val('select engineering_create_native_budget($1,$2,$3,$4,$5) v',[c,proj,request,proposal,payload]);
 const offer={quotationId:quote,supplierId:supplier,proposalDate:null,validityDate:null,paymentTerms:'30 dias',items:[{quotation_item_id:item,quantity_offered:10,unit_price:100,discount_percent:10,tax_percent:0,freight_amount:50,other_cost_amount:0,meets_specification:false}],replaceExisting:false};
 const saveOffer=(p,data=offer,c=company)=>val('select ai_save_native_supplier_offer($1,$2,$3) v',[c,p,data]);
 await t.test('preparation writes no budget or offer; project and initial state are guarded',async()=>{
  const p=await prepare('engineering_budget_create',data);assert.equal(await count('engineering_budgets'),1);assert.equal(await count('procurement_material_quotation_offers'),0);
  assert.equal(await val('select required_permission v from ai_action_proposals where id=$1',[p]),'budgets.manage');
  await assert.rejects(prepare('engineering_budget_create',{},otherProject),/Empreendimento/);
  await assert.rejects(db.query("insert into ai_action_proposals(company_id,project_id,turn_id,persona,action_type,required_permission,title,created_by,status) values($1,$2,gen_random_uuid(),'engenharia','engineering_budget_create','x','Teste',$3,'executed')",[company,project,user]),/revisão/);
 });
 await t.test('budget source stays immutable, reviewed values and groups save once without replacing the base',async()=>{
  const p=await prepare('engineering_budget_create',{...data,name:'Original'});const result=await saveBudget(data,p);assert.deepEqual(await saveBudget(data,p),result);
  assert.equal(await count('engineering_budgets'),2);assert.equal(await count('engineering_budget_items'),2);
  assert.equal(await admin("select status||':'||is_base::text v from engineering_budgets where id=$1",[result.budget_id]),'draft:false');
  assert.equal(await admin("select status||':'||is_base::text v from engineering_budgets where id=$1",[id(13)]),'approved:true');
  assert.equal(await admin('select sum(total_direct_cost)::float v from engineering_budget_items'),7000);
  assert.equal(await admin('select count(*)::int v from engineering_budget_groups where parent_group_id is not null'),1);
  assert.equal((await val('select payload v from ai_action_proposals where id=$1',[p])).name,'Original');
  assert.equal((await val('select reviewed_payload v from ai_action_proposals where id=$1',[p])).name,'Orçamento');
 });
 await t.test('missing values, mismatched totals, cycles and foreign project roll back the entire draft',async()=>{
  for(const edited of [{...data,items:[...data.items,{description:'Ausente',unit:'m2',quantity:null,unit_price:5}]},{...data,items:[{...data.items[0],document_total:1}]},{...data,groups:[{code:'1',name:'Ciclo',parent_code:'1'}]}]){
   const p=await prepare('engineering_budget_create',edited);await assert.rejects(saveBudget(edited,p));assert.equal(await val('select status v from ai_action_proposals where id=$1',[p]),'pending_review');assert.equal(await count('engineering_budgets'),2);
  }
  await assert.rejects(saveBudget(data,null,id(21),otherProject),/Empreendimento/);
  const p=await prepare('engineering_budget_create',data);await db.exec("select set_config('test.denied','budgets.manage',false)");await assert.rejects(saveBudget(data,p),/permissão/);await db.exec("select set_config('test.denied','',false)");
 });
 await t.test('supplier offer saves edited values through the official RPC and cannot bypass the native form',async()=>{
  const p=await prepare('procurement_supplier_offer',{...offer,paymentTerms:'Original'});
  await assert.rejects(db.query('select ai_claim_action_proposal($1)',[p]),/formulário/);
  const result=await saveOffer(p);assert.deepEqual(await saveOffer(p),result);assert.equal(await count('procurement_material_quotation_offers'),1);assert.equal(await count('procurement_material_quotation_offer_items'),1);
  assert.equal(await admin('select total_delivered_cost::float v from procurement_material_quotation_offers'),950);
  assert.equal(await admin('select proposal_date v from procurement_material_quotation_offers'),null);
  assert.equal((await val('select payload v from ai_action_proposals where id=$1',[p])).paymentTerms,'Original');
  assert.equal((await val('select reviewed_payload v from ai_action_proposals where id=$1',[p])).paymentTerms,'30 dias');
  assert.equal(await admin('select status v from procurement_material_quotations where id=$1',[quote]),'collecting');
 });
 await t.test('existing offers require explicit replacement and unchanged version; bad rows never delete previous prices',async()=>{
  const p=await prepare('procurement_supplier_offer',offer);await assert.rejects(saveOffer(p),/substituição/);
  const stamp=await admin('select updated_at::text v from procurement_material_quotation_offers');
  await assert.rejects(saveOffer(p,{...offer,replaceExisting:true,expectedOfferUpdatedAt:'2000-01-01'}),/alterada/);
  const editable={...offer,replaceExisting:true,expectedOfferUpdatedAt:stamp};
  for(const items of [[{...offer.items[0],quotation_item_id:id(999)}],[...offer.items,...offer.items],[{...offer.items[0],quantity_offered:101}],[{...offer.items[0],unit_price:null}],[{...offer.items[0],discount_percent:-1}]])await assert.rejects(saveOffer(p,{...editable,items}));
  assert.equal(await admin('select total_delivered_cost::float v from procurement_material_quotation_offers'),950);assert.equal(await val('select status v from ai_action_proposals where id=$1',[p]),'pending_review');
  await saveOffer(p,{...editable,items:[{...offer.items[0],unit_price:200}]});assert.equal(await admin('select total_delivered_cost::float v from procurement_material_quotation_offers'),1850);
 });
 await t.test('permissions, expiry and other companies are rechecked on confirmation',async()=>{
  const p=await prepare('procurement_supplier_offer',offer);await assert.rejects(saveOffer(p,offer,other),/permissão/);
  await db.exec("select set_config('test.denied','procurement.quotations.manage',false)");await assert.rejects(saveOffer(p),/permissão/);await db.exec("select set_config('test.denied','',false)");
  await admin("update ai_action_proposals set expires_at=now()-interval '1 day' where id=$1 returning id v",[p]);await assert.rejects(saveOffer(p),/expirada/);
  const grants=await admin("select bool_and(not has_function_privilege('anon',oid,'execute') and not has_function_privilege('service_role',oid,'execute') and has_function_privilege('authenticated',oid,'execute') and prosecdef and proconfig=array['search_path=\"\"']) v from pg_proc where proname in ('engineering_create_native_budget','ai_save_native_supplier_offer')");assert.equal(grants,true);
 });
 }finally{await db.close();}
});
