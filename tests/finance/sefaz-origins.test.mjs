import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const uuid=(n)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const company=uuid(1), other=uuid(2), entity=uuid(3), project=uuid(4), supplier=uuid(5), user=uuid(6), connection=uuid(7), document=uuid(8), order=uuid(9), contract=uuid(10), work=uuid(11), otherProject=uuid(12);
async function fixture(){
 const db=new PGlite();
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create schema storage;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$ select '${user}'::uuid $$;
 create function public.has_company_permission(c uuid,p text) returns boolean language sql stable as $$ select c='${company}'::uuid and coalesce(current_setting('test.denied',true),'')<>p $$;
 create table companies(id uuid primary key);create table legal_entities(id uuid primary key);
 create table projects(id uuid primary key,company_id uuid,legal_entity_id uuid);
 create table suppliers(id uuid primary key,company_id uuid,tax_id text);
 create table finance_electronic_invoices(id uuid primary key,company_id uuid,project_id uuid,legal_entity_id uuid);
 create table procurement_purchase_orders(id uuid primary key,company_id uuid,project_id uuid,supplier_id uuid,order_number text,total_amount numeric,issue_date date,status text);
 create table execution_service_contracts(id uuid primary key,company_id uuid,project_id uuid,supplier_id uuid,contract_number text,title text,current_value numeric,start_date date,status text);
 create table execution_work_orders(id uuid primary key,company_id uuid,project_id uuid,supplier_id uuid,work_order_number text,title text,authorized_value numeric,planned_start date,status text);
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key,bucket_id text,name text);
 create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;
 insert into companies values('${company}'),('${other}');insert into legal_entities values('${entity}');insert into auth.users values('${user}');
 insert into projects values('${project}','${company}','${entity}'),('${otherProject}','${other}','${entity}');
 insert into suppliers values('${supplier}','${company}','12.345.678/0001-90');
 `);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20260730_0058_finance_sefaz_dfe.sql',import.meta.url),'utf8'));
 await db.exec(`grant all on all tables in schema public to authenticated;`);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261209190000_sefaz_automation_origins.sql',import.meta.url),'utf8'));
 await db.exec(`
 insert into finance_sefaz_connections(id,company_id,legal_entity_id,state_code,tax_id,certificate_storage_path,certificate_file_name,certificate_password_encrypted) values('${connection}','${company}','${entity}','42','12345678000190','test','test.pfx','encrypted');
 insert into finance_sefaz_documents(id,company_id,legal_entity_id,connection_id,nsu,schema_name,access_key,issuer_tax_id,total_amount,issue_datetime,raw_summary) values('${document}','${company}','${entity}','${connection}','1','resNFe','${'1'.repeat(44)}','12345678000190',100,'2026-12-09','{"purchase_references":["PC-10"]}');
 insert into procurement_purchase_orders values('${order}','${company}','${project}','${supplier}','PC-10',100,'2026-12-08','issued');
 insert into execution_service_contracts values('${contract}','${company}','${project}','${supplier}','CT-1','Instalações',1000,'2026-12-01','active');
 insert into execution_work_orders values('${work}','${company}','${project}','${supplier}','OS-1','Instalações',100,'2026-12-01','released');
 `);
 return db;
}
test('suggestions rank explicit XML reference and include contract and OS for same supplier and project',async()=>{
 const db=await fixture();try{
 const {rows}=await db.query('select * from sefaz_origin_candidates($1,$2)',[document,project]);
 assert.deepEqual(rows.map(r=>r.kind),['purchase_order','work_order','contract']);assert.equal(rows[0].score,100);
 assert.ok(rows[0].reasons.includes('Número do pedido informado no XML'));
 }finally{await db.close();}
});
test('tenant, project, supplier and status constraints reject invalid sources',async()=>{
 const db=await fixture();try{
 await assert.rejects(db.query('select * from sefaz_origin_candidates($1,$2)',[document,otherProject]),/Obra/);
 await db.query("update procurement_purchase_orders set status='cancelled' where id=$1",[order]);
 await assert.rejects(db.query('select confirm_sefaz_origin($1,$2,$3,$4)',[document,project,'purchase_order',order]),/incompatível/);
 await db.query("update suppliers set tax_id='99999999000199'");
 assert.equal((await db.query('select * from sefaz_origin_candidates($1,$2)',[document,project])).rows.length,0);
 await db.query("update finance_sefaz_documents set company_id=$1 where id=$2",[other,document]);
 await assert.rejects(db.query('select * from sefaz_origin_candidates($1,$2)',[document,project]),/indisponível/);
 }finally{await db.close();}
});
test('confirmation is audited and a later full XML inherits summary origin',async()=>{
 const db=await fixture();try{
 await db.query('select confirm_sefaz_origin($1,$2,$3,$4)',[document,project,'contract',contract]);
 assert.equal((await db.query('select * from finance_sefaz_origin_audit')).rows.length,1);
 await db.query("insert into finance_sefaz_documents(company_id,legal_entity_id,connection_id,nsu,schema_name,access_key,document_kind) values($1,$2,$3,'2','procNFe',$4,'full_xml')",[company,entity,connection,'1'.repeat(44)]);
 assert.equal((await db.query("select origin_id from finance_sefaz_documents where document_kind='full_xml'")).rows[0].origin_id,contract);
 await db.query('select confirm_sefaz_origin($1,$2,$3,$4)',[document,project,'none',null]);
 assert.equal((await db.query('select origin_kind from finance_sefaz_documents where id=$1',[document])).rows[0].origin_kind,'none');
 }finally{await db.close();}
});
test('lease blocks overlap, cooldown and inactive connections; browser cannot read private material or write origins directly',async()=>{
 const db=await fixture();try{
 assert.equal((await db.query('select * from claim_sefaz_sync($1,$2)',[connection,uuid(90)])).rows.length,1);
 assert.equal((await db.query('select * from claim_sefaz_sync($1,$2)',[connection,uuid(91)])).rows.length,0);
 await db.exec("update finance_sefaz_connections set sync_locked_until=null,next_sync_at=now()+interval '65 minutes'");
 assert.equal((await db.query('select * from claim_sefaz_sync($1,$2)',[connection,uuid(91)])).rows.length,0);
 await db.exec('set role authenticated');
 await assert.rejects(db.query('select certificate_password_encrypted from finance_sefaz_connections'),/permission denied/);
 await assert.rejects(db.query("update finance_sefaz_documents set origin_kind='none'"),/permission denied/);
 await assert.rejects(db.query('select * from claim_sefaz_sync($1,$2)',[connection,uuid(92)]),/permission denied/);
 }finally{await db.close();}
});
test('SEFAZ import records origin atomically, prevents replay and rejects forged key or order',async()=>{
 const db=await fixture();try{
 await db.exec(`create function save_finance_electronic_invoice(p_company_id uuid,p_project_id uuid,p_supplier_id uuid,p_order_id uuid,p_receipt_id uuid,p_xml_storage_path text,p_xml_file_name text,p_xml_hash text,p_payload jsonb,p_items jsonb,p_installments jsonb) returns uuid language plpgsql as $$ declare result uuid:=gen_random_uuid(); begin insert into finance_electronic_invoices values(result,p_company_id,p_project_id,'${entity}',null,null,null); return result; end; $$;`);
 await db.query("update finance_sefaz_documents set document_kind='full_xml' where id=$1",[document]);
 await db.query('select confirm_sefaz_origin($1,$2,$3,$4)',[document,project,'purchase_order',order]);
 const args=[document,company,project,supplier,order,null,'test.xml','test.xml','hash',{access_key:'1'.repeat(44)},[],[]];
 const sql='select import_confirmed_sefaz_invoice($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) id';
 await assert.rejects(db.query(sql,args.map((v,i)=>i===9?{access_key:'2'.repeat(44)}:v)),/não corresponde/);
 await assert.rejects(db.query(sql,args.map((v,i)=>i===4?contract:v)),/diferente/);
 assert.equal((await db.query('select * from finance_electronic_invoices')).rows.length,0);
 const result=await db.query(sql,args);
 const invoice=(await db.query('select * from finance_electronic_invoices')).rows[0];
 assert.equal(invoice.id,result.rows[0].id);assert.equal(invoice.sefaz_origin_id,order);
 assert.equal((await db.query('select processing_status from finance_sefaz_documents where id=$1',[document])).rows[0].processing_status,'imported');
 await assert.rejects(db.query(sql,args),/já importada/);
 }finally{await db.close();}
});
