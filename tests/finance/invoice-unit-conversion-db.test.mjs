import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const migrationDir = new URL("../../supabase/migrations/", import.meta.url);
const source = (name) => readFileSync(new URL(name, migrationDir), "utf8");
const baseInvoices = source("20260729_0045_finance_electronic_invoices.sql");
const threeWay = source("20260801_0065_electronic_invoice_three_way_match.sql");
const conversionName = readdirSync(migrationDir).find((name) => name.endsWith("_invoice_unit_conversions.sql"));
assert.ok(conversionName, "Conversion migration must be committed with this test");
const conversionSql = source(conversionName);
function table(sql, name) {
  const body = sql.match(new RegExp(`create table if not exists public\\.${name} \\([\\s\\S]*?\\n\\);`, "i"))?.[0];
  assert.ok(body, name);
  return body.replace(/ references (?:public|auth)\.\w+\([^)]*\)(?: on delete (?:cascade|restrict|set null))?/g, "");
}
function func(sql, name) {
  const body = sql.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`, "i"))?.[0];
  assert.ok(body, name);
  return body;
}
async function setup() {
  const db = new PGlite();
  const company = randomUUID(), project = randomUUID(), supplier = randomUUID(), actor = randomUUID(), input = randomUUID();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create function public.has_company_permission(uuid,text) returns boolean language sql stable as $$select $1=nullif(current_setting('test.company',true),'')::uuid$$;
    create table public.projects(id uuid primary key,company_id uuid,status text,legal_entity_id uuid);
    create table public.legal_entities(id uuid primary key,company_id uuid,status text,cnpj text);
    create table public.suppliers(id uuid primary key,company_id uuid,status text,legal_name text,tax_id text);
    create table public.engineering_inputs(id uuid primary key,company_id uuid,status text,unit text,description text);
  `);
  for (const name of ["finance_electronic_invoices", "finance_electronic_invoice_items", "finance_electronic_invoice_installments", "finance_electronic_invoice_divergences", "finance_electronic_invoice_audit"]) await db.exec(table(baseInvoices,name));
  for (const name of ["procurement_purchase_orders", "procurement_purchase_order_items"]) await db.exec(table(source("20260729_0042_procurement_purchase_orders.sql"),name));
  for (const name of ["procurement_material_receipts", "procurement_material_receipt_items"]) await db.exec(table(source("20260729_0043_procurement_material_receipts.sql"),name));
  await db.exec(table(source("20260729_0046_finance_supplier_product_mappings.sql"),"finance_supplier_product_mappings"));
  await db.exec(table(threeWay,"finance_three_way_match_settings"));
  await db.exec(`alter table finance_electronic_invoices add column three_way_status text default 'pending',add column three_way_checked_at timestamptz;
    alter table finance_electronic_invoice_items add column receipt_quantity numeric,add column receipt_unit_cost numeric,add column previously_invoiced_quantity numeric default 0,add column invoiceable_quantity numeric,add column three_way_status text default 'pending';
    alter table finance_electronic_invoice_divergences add column rule_key text,add column match_snapshot jsonb default '{}';`);
  await db.exec(func(threeWay,"finance_register_three_way_divergence"));
  await db.exec(func(threeWay,"refresh_finance_electronic_invoice"));
  await db.exec(conversionSql);
  const refinement = readdirSync(migrationDir).find((name) => name.endsWith("_invoice_quantity_precision_and_product_descriptions.sql"));
  assert.ok(refinement);
  await db.exec(source(refinement));
  await db.exec(`select set_config('test.uid','${actor}',false),set_config('test.company','${company}',false);
    insert into engineering_inputs values('${input}','${company}','active','kg','Steel');
    insert into suppliers values('${supplier}','${company}','active','Supplier','11111111000111');
    alter table finance_supplier_product_mappings enable row level security;
    create policy mappings on finance_supplier_product_mappings to authenticated using(public.has_company_permission(company_id,'finance.invoices.manage')) with check(public.has_company_permission(company_id,'finance.invoices.manage'));
    grant usage on schema public,auth to authenticated;
    grant select,insert,update,delete on all tables in schema public to authenticated;
  `);
  let sequence = 0;
  async function row(name, values) {
    const cols = (await db.query("select column_name,data_type,is_nullable,column_default,is_generated from information_schema.columns where table_schema='public' and table_name=$1",[name])).rows;
    values = { id:randomUUID(), company_id:company, project_id:project, created_by:actor, ...values };
    const allowed = new Set(cols.map(x=>x.column_name));
    values = Object.fromEntries(Object.entries(values).filter(([key])=>allowed.has(key)));
    for (const col of cols) {
      if (col.column_name in values || col.is_nullable==='YES' || col.column_default!==null || col.is_generated==='ALWAYS') continue;
      values[col.column_name] = col.data_type==='uuid' ? randomUUID() : /numeric|integer/.test(col.data_type) ? 1 : col.data_type==='date' ? '2026-12-09' : 'fixture';
    }
    const fields=Object.keys(values);
    const result=await db.query(`insert into ${name}(${fields.join(',')}) values(${fields.map((_,i)=>'$'+(i+1)).join(',')}) returning *`,Object.values(values));
    return result.rows[0];
  }
  const order = await row('procurement_purchase_orders',{ supplier_id:supplier,sequence_no:1,order_number:'TEST-1',status:'issued',total_amount:2250 });
  const orderItem = await row('procurement_purchase_order_items',{ order_id:order.id,input_id:input,unit_snapshot:'kg',ordered_quantity:500,unit_price:4.5,total_amount:2250 });
  const receipt = await row('procurement_material_receipts',{ order_id:order.id,supplier_id:supplier,sequence_no:1,receipt_number:'TEST-1',status:'approved',receipt_date:'2026-12-09' });
  const receiptItem = await row('procurement_material_receipt_items',{receipt_id:receipt.id,order_id:order.id,order_item_id:orderItem.id,input_id:input,unit_snapshot:'kg',ordered_quantity:500,delivered_quantity:500,accepted_quantity:500,unit_cost:4.5,accepted_amount:2250});
  async function invoice(quantity, price, unit, factor, includeTarget=true) {
    sequence++;
    const header=await row('finance_electronic_invoices',{supplier_id:supplier,order_id:order.id,receipt_id:receipt.id,sequence_no:sequence,registry_number:'TEST-'+sequence,status:'review',access_key:String(sequence).padStart(44,'0'),model:'55',invoice_number:String(sequence),issue_date:'2026-12-09',issuer_tax_id:'11111111000111',issuer_name:'Supplier',recipient_tax_id:'22222222000122',invoice_total:quantity*price,xml_hash:randomUUID()});
    const item=await row('finance_electronic_invoice_items',{invoice_id:header.id,line_number:1,description:'Steel',unit_snapshot:unit,quantity,unit_price:price,gross_amount:quantity*price,total_amount:quantity*price,input_id:input,order_item_id:orderItem.id,receipt_item_id:receiptItem.id,input_unit_snapshot:includeTarget?'kg':null,input_conversion_factor:factor});
    return {header,item};
  }
  return {db,company,project,supplier,input,invoice,row};
}

test("three-way matching uses converted quantities, inverse prices and previous invoices",async()=>{
  const {db,invoice}=await setup();
  try {
    const a=await invoice(.325,4500,'TO',1000);
    assert.equal((await db.query('select recompute_finance_electronic_invoice_three_way_match($1) result',[a.header.id])).rows[0].result,'matched');
    const b=await invoice(.175,4500,'TO',1000);
    assert.equal((await db.query('select recompute_finance_electronic_invoice_three_way_match($1) result',[b.header.id])).rows[0].result,'matched');
    const values=(await db.query('select quantity,unit_price,input_quantity,input_unit_price,previously_invoiced_quantity from finance_electronic_invoice_items where id=$1',[b.item.id])).rows[0];
    assert.equal(Number(values.quantity),.175);assert.equal(Number(values.unit_price),4500);
    assert.equal(Number(values.input_quantity),175);assert.equal(Number(values.input_unit_price),4.5);
    assert.equal(Number(values.previously_invoiced_quantity),325);
    const c=await invoice(.001,4500,'TO',1000);
    assert.equal((await db.query('select recompute_finance_electronic_invoice_three_way_match($1) result',[c.header.id])).rows[0].result,'blocked');
    assert.ok((await db.query("select 1 from finance_electronic_invoice_divergences where invoice_id=$1 and rule_key like '%capacity' and status='open'",[c.header.id])).rows.length>=1);
  } finally {await db.close();}
});

test("unconfirmed conversions, invalid factors, wrong units and other-company inputs are rejected",async()=>{
  const {db,invoice,input,company}=await setup();
  try {
    const a=await invoice(.325,4500,'TO',1,false);
    assert.equal((await db.query('select recompute_finance_electronic_invoice_three_way_match($1) result',[a.header.id])).rows[0].result,'blocked');
    await assert.rejects(db.query('update finance_electronic_invoice_items set input_conversion_factor=0,input_unit_snapshot=$1 where id=$2',['kg',a.item.id]));
    await assert.rejects(db.query('update finance_electronic_invoice_items set input_conversion_factor=1000,input_unit_snapshot=$1 where id=$2',['un',a.item.id]));
    await assert.rejects(db.query('update finance_electronic_invoice_items set unit_snapshot=$1,input_conversion_factor=1000,input_unit_snapshot=$1 where id=$2',['kg',a.item.id]));
    const foreign=randomUUID();await db.query("insert into engineering_inputs values($1,$2,'active','kg','Other company')",[foreign,randomUUID()]);
    await assert.rejects(db.query("update finance_electronic_invoice_items set input_id=$1,input_unit_snapshot='kg',input_conversion_factor=1000 where id=$2",[foreign,a.item.id]));
    const privileges=(await db.query("select has_function_privilege('anon','remember_finance_supplier_product_conversion(uuid,uuid,text,text,text,text,text,uuid,text,text,numeric)','EXECUTE') allowed")).rows[0];
    assert.equal(privileges.allowed,false);
    assert.notEqual(input,company);
  } finally {await db.close();}
});

test("conversion memory enforces company access and ordinary learning clears stale factors",async()=>{
  const {db,company,supplier,input}=await setup();
  try {
    await db.exec('set role authenticated');
    const args=[company,supplier,'code:steel','steel',null,'Steel','steel',input,'TO','kg',1000];
    const id=(await db.query('select remember_finance_supplier_product_conversion($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) id',args)).rows[0].id;
    assert.equal(Number((await db.query('select input_conversion_factor from finance_supplier_product_mappings where id=$1',[id])).rows[0].input_conversion_factor),1000);
    await assert.rejects(db.query('select remember_finance_supplier_product_conversion($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[randomUUID(),...args.slice(1)]));
    await db.query('select remember_finance_supplier_product_mapping($1,$2,$3,$4,$5,$6,$7,$8)',args.slice(0,8));
    const row=(await db.query('select input_conversion_factor,input_unit_snapshot,source_unit_snapshot from finance_supplier_product_mappings where id=$1',[id])).rows[0];
    assert.equal(Number(row.input_conversion_factor),1);assert.equal(row.input_unit_snapshot,null);assert.equal(row.source_unit_snapshot,null);
  } finally {await db.close();}
});

test("save RPC persists explicit conversions and keeps legacy imports at factor one",async()=>{
  const {db,company,project,supplier,input}=await setup();
  try {
    const entity=randomUUID();
    await db.query("insert into legal_entities values($1,$2,'active','22222222000122')",[entity,company]);
    await db.query("insert into projects values($1,$2,'active',$3)",[project,company,entity]);
    async function save(factor,unit,quantity,price) {
      const payload={access_key:randomUUID().replaceAll('-','').replace(/[a-f]/g,'1').padEnd(44,'0'),model:'55',series:'1',number:'1',issue_date:'2026-12-09',issuer:{tax_id:'11111111000111',name:'Supplier'},recipient:{tax_id:'22222222000122',name:'Buyer'},totals:{invoice:quantity*price,products:quantity*price}};
      const item={line_number:1,description:'Steel',supplier_code:'steel',unit,quantity,unit_price:price,gross_amount:quantity*price,total_amount:quantity*price,input_id:input,...(factor===undefined?{}:{input_conversion_factor:factor,input_unit_snapshot:'kg'})};
      return db.query('select save_finance_electronic_invoice($1,$2,$3,null,null,$4,$5,$6,$7,$8,$9) id',[company,project,supplier,'fixture.xml','fixture.xml',randomUUID(),payload,JSON.stringify([item]),JSON.stringify([{number:'1',due_date:'2026-12-09',amount:quantity*price}])]);
    }
    const converted=(await save(1000,'TO',.325,4500)).rows[0].id;
    const a=(await db.query('select quantity,unit_price,input_quantity,input_unit_price from finance_electronic_invoice_items where invoice_id=$1',[converted])).rows[0];
    assert.equal(Number(a.quantity),.325);assert.equal(Number(a.unit_price),4500);
    assert.equal(Number(a.input_quantity),325);assert.equal(Number(a.input_unit_price),4.5);
    const legacy=(await save(undefined,'kg',1,2)).rows[0].id;
    const b=(await db.query('select input_conversion_factor,input_unit_snapshot,input_quantity from finance_electronic_invoice_items where invoice_id=$1',[legacy])).rows[0];
    assert.equal(Number(b.input_conversion_factor),1);assert.equal(b.input_unit_snapshot,null);assert.equal(Number(b.input_quantity),1);
    await assert.rejects(save(0,'TO',.325,4500));
    assert.equal(Number((await db.query('select count(*) n from finance_electronic_invoices')).rows[0].n),2);
  } finally {await db.close();}
});


test("fractional bar conversions retain whole quantities at six decimals",async()=>{
  const {db,invoice}=await setup();
  try {
    const a=await invoice(60,10,'MT',.1666666667);
    const row=(await db.query('select quantity,input_quantity from finance_electronic_invoice_items where id=$1',[a.item.id])).rows[0];
    assert.equal(Number(row.quantity),60);assert.equal(Number(row.input_quantity),10);
  } finally {await db.close();}
});

test("description-specific learning never restores an ambiguous code-only mapping",async()=>{
  const {db,company,supplier,input}=await setup();
  try {
    await db.exec('set role authenticated');
    const args=[company,supplier,'desc:wire 18','part',null,'Wire 18','wire 18',input];
    await db.query('select remember_finance_supplier_product_mapping($1,$2,$3,$4,$5,$6,$7,$8)',args);
    const other=[company,supplier,'code:part','part',null,'Wire 12','wire 12',input];
    await db.query('select remember_finance_supplier_product_mapping($1,$2,$3,$4,$5,$6,$7,$8)',other);
    const keys=(await db.query('select product_key from finance_supplier_product_mappings order by product_key')).rows.map(x=>x.product_key);
    assert.deepEqual(keys,['desc:wire 12','desc:wire 18']);
  } finally {await db.close();}
});
