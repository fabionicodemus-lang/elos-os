import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import * as utils from "./action-utils.mjs";

function load(path,deps={}){
  const exports={};
  const code=ts.transpileModule(readFileSync(new URL(path,import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function("require","exports",code)(name=>deps[name],exports);
  return exports;
}
const material=load("./material-request.ts",{"../supabase-pagination":load("../supabase-pagination.ts"),"./action-utils.mjs":utils});
const actions=load("./action-tools.ts",{"./material-request":material,"./sale-action-tool":{},"./budget-action-tool":{},"./feasibility-action-tool":{},"./action-utils.mjs":utils});
const tool="preparar_solicitacao_materiais";
const company=randomUUID(), user=randomUUID(), project=randomUUID(), budget=randomUUID();
const form={id:randomUUID(),code:"04.011",description:"Fôrmas estruturais"};
const cubeta={id:randomUUID(),code:"CUBETA",description:"Cubetas de teste",unit:"un"};
const catalog=[cubeta,{id:randomUUID(),code:"12MM",description:"Compensado plastificado 12 mm",unit:"m²"},
  {id:randomUUID(),code:"TAB",description:"Tábua de pinus",unit:"m"}];
const args={obra:"Teste",servico:"estrutura",data_necessidade:null,itens:[
  {material:"Madeirite plastificado 14 mm 2,20 x 1,10 m",quantidade:100,unidade:"chapas"},
  {material:"Cubetas",quantidade:200,unidade:"unidades"},
  {material:"Tábua de 10 cm",quantidade:5,unidade:"m³"},
]};
function fixture(inputs=catalog){
  const rows={engineering_inputs:inputs,engineering_budget_items:[form,{id:randomUUID(),code:"04.010",description:"Armação"}].map(service=>({
    service,group:{name:"ESTRUTURA",code:"04"},compositions:service===form?[{lines:[{input_id:cubeta.id}]}]:[],
  }))};
  const writes=[];
  const ctx={attachmentNames:[],companyId:company,userId:user,activeProjectId:project,projects:[{id:project,name:"Edifício Teste"}],turnId:randomUUID(),
    persona:"engenharia",can:()=>true,today:"2026-12-15",cache:new Map(),
    supabase:{from(name){
      let q;
      q=new Proxy({},{get:(_,key)=>{
        if(key==="insert")return data=>{assert.equal(name,"ai_action_proposals");writes.push(data);return q;};
        if(key==="maybeSingle")return async()=>({data:{id:budget,code:"PAR"}});
        if(key==="single")return async()=>({data:{id:randomUUID()}});
        if(key==="then")return resolve=>resolve({data:rows[name],error:null});
        return ()=>q;
      }});
      return q;
    }}};
  return {ctx,writes,run:(data=args)=>actions.runElosIaActionTool(ctx,actions.elosIaActionToolsForPersona(ctx.persona),tool,data)};
}
test("A lista preserva medidas, m³, quantidade e vínculo pela composição",async()=>{
  const f=fixture();assert.equal((await f.run()).acao_preparada,true);
  const {payload}=f.writes[0];
  assert.equal(payload.neededDate,null);
  assert.deepEqual(payload.items.map(i=>[i.inputId,i.quantity,i.unit,i.serviceId,i.suggested]),[
    [null,100,"chapa",form.id,true],[cubeta.id,200,"un",form.id,false],[null,5,"m³",form.id,true]]);
  assert.match(payload.items[0].description,/14 mm 2,20/);
  assert.equal(actions.elosIaActionToolSchemas([tool])[0].strict,true);
  assert.ok(actions.elosIaActionToolsForPersona("diretoria").includes(tool));
});
test("Nenhuma proposta parcial ao faltar permissão, obra, quantidade ou identificação",async()=>{
  for(const prop of ["execution.material_requests.manage","inputs.manage","services.view"]){
    const f=fixture();f.ctx.can=p=>p!==prop;assert.ok((await f.run()).erro);assert.equal(f.writes.length,0);
  }
  for(const change of [{obra:"Outra"},{data_necessidade:"2027-02-30"},{itens:[...args.itens,{material:"Areia",quantidade:0}]}]){
    const f=fixture();assert.ok((await f.run({...args,...change})).erro);assert.equal(f.writes.length,0);
  }
  const ambiguous=fixture([...catalog,{...cubeta,code:"CUB2",description:"Cubeta plástica"}]);
  assert.match((await ambiguous.run()).erro,/Qual insumo/);
  for(const persona of ["clientes","financeiro"]){const f=fixture();f.ctx.persona=persona;assert.ok((await f.run()).erro);}
});

const migration=name=>readFileSync(new URL("../../supabase/migrations/"+name+".sql",import.meta.url),"utf8");
test("SQL nativo cria uma única SM, exige autor e permissão e desfaz falhas sem gravar insumos",async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create schema auth; create schema storage;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid')::uuid$$;
      create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
      create table profiles(id uuid primary key,full_name text);
      create table companies(id uuid primary key);
      create table projects(id uuid primary key,company_id uuid,status text default 'active');
      create function public.has_company_permission(uuid,text) returns boolean language sql stable as $$
        select $1='${company}' and $2<>coalesce(current_setting('test.denied',true),'')$$;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
      create function storage.foldername(name text) returns text[] language sql immutable as $$select string_to_array(name,'/')$$;
      grant usage on schema public,auth,storage to authenticated;
      grant select on projects to authenticated;
      insert into auth.users values('${user}'); insert into companies values('${company}'); insert into projects values('${project}','${company}');
      create table engineering_budgets(id uuid primary key,company_id uuid,project_id uuid,status text,is_base bool);
      create table engineering_inputs(id uuid primary key default gen_random_uuid(),company_id uuid,code text,description text,unit text,category text,status text,source_system text,source_id text,created_by uuid);
      create table engineering_services(id uuid primary key,company_id uuid,code text,description text,status text);
      create table engineering_budget_items(company_id uuid,project_id uuid,budget_id uuid,service_id uuid,status text);
      create table engineering_takeoffs(company_id uuid,project_id uuid,budget_id uuid,service_id uuid,record_status text);
      insert into engineering_budgets values('${budget}','${company}','${project}','approved',true);
      insert into engineering_services values('${form.id}','${company}','${form.code}','${form.description}','active');
      insert into engineering_budget_items values('${company}','${project}','${budget}','${form.id}','active');
      insert into engineering_takeoffs values('${company}','${project}','${budget}',gen_random_uuid(),'active');
      insert into engineering_inputs values('${cubeta.id}','${company}','${cubeta.code}','${cubeta.description}','un','material','active');
    `);
    const schema=migration("20260728_0033_execution_material_requests");
    await db.exec(schema.slice(schema.indexOf("create table"),schema.indexOf("insert into public.permissions")));
    await db.exec(schema.slice(schema.indexOf("create or replace function public.recalculate"),schema.indexOf("create or replace function public.execution_material_request_item_status_trigger")));
    await db.exec(migration("20260728_0035_material_request_service_centers"));
    await db.exec(migration("20261014100000_elos_ia_safe_write"));
    await db.exec("alter table ai_action_proposals add column reviewed_payload jsonb");
    await db.exec(migration("20261215175000_ai_material_requests"));
    await db.exec(`set test.uid='${user}';set role authenticated;`);
    const f=fixture();await f.run();
    const proposal=(await db.query(`insert into ai_action_proposals(company_id,project_id,turn_id,persona,action_type,required_permission,title,payload,preview,created_by)
      values($1,$2,gen_random_uuid(),'engenharia','execution_material_request','x','Teste',$3,$3,$4) returning id,required_permission`,
      [company,project,JSON.stringify(f.writes[0].payload),user])).rows[0];
    assert.equal(proposal.required_permission,"execution.material_requests.manage");
    const review={neededDate:"2099-01-05",services:[form.id,form.id,form.id],createInputs:true};
    const submit=(changes={})=>db.query("select ai_submit_material_request($1,$2,$3,$4) receipt",[proposal.id,company,project,JSON.stringify({...review,...changes})]);
    await assert.rejects(submit({neededDate:null}),/data/);
    await assert.rejects(submit({createInputs:false}),/Confirme/);
    await db.exec("set test.denied='inputs.manage'");await assert.rejects(submit(),/Confirme/);
    await db.exec("set test.denied='execution.material_requests.manage'");await assert.rejects(submit(),/permissão/);
    await db.exec(`set test.denied=''; set test.uid='${randomUUID()}'`);await assert.rejects(submit(),/autor/);
    await db.exec(`set test.uid='${user}'`);
    await assert.rejects(submit({services:[form.id,form.id,randomUUID()]}),/serviço/);
    await db.exec("reset role");
    assert.equal((await db.query("select * from engineering_inputs")).rows.length,1);
    await db.exec("set role authenticated");
    const first=(await submit()).rows[0].receipt;
    assert.equal(first.status,"requested");assert.equal(first.number,"SM-0001");assert.equal(first.newInputs,2);
    assert.deepEqual((await submit()).rows[0].receipt,first);
    await db.exec("reset role");
    assert.equal((await db.query("select * from execution_material_requests")).rows.length,1);
    assert.deepEqual((await db.query("select requested_quantity,unit_snapshot from execution_material_request_items order by sort_order")).rows.map(r=>[Number(r.requested_quantity),r.unit_snapshot]),[[100,"chapa"],[200,"un"],[5,"m³"]]);
  }finally{await db.close();}
});

test("Envio direto exige ordem, obra ativa, itens exatos, data e serviço sem ambiguidade",async()=>{
  const data={...args,itens:[{material:"Cubetas de teste",quantidade:200,unidade:"un"}],data_necessidade:"2026-12-16"};
  const text="Faça uma solicitação de materiais para estrutura amanhã: 200 un Cubetas de teste";
  for(const [command,ok] of [[text,true],[text.replace("Faça","Simule"),false],[text.replace("amanhã",""),false],
      [text.replace("200","20"),false],[text.replace("un ","kg "),false],[text+"\n30 tijolos",false],
      [text.replace("estrutura","outra obra"),false],[text.replace(" de teste",""),false],[text+"?",false]]){
    const f=fixture();f.ctx.materialCommand=command;f.ctx.attachmentNames=[];
    let sent=0;
    f.ctx.supabase.rpc=async(name,params)=>{
      sent++;assert.equal(name,"ai_submit_material_request");assert.equal(params.p_review.createInputs,false);
      assert.deepEqual(params.p_review.services,[form.id]);return {data:{number:"SM-0001"}};
    };
    const response=await f.run(data);
    assert.equal(sent,Number(ok),command);assert.equal(Boolean(response.solicitacao_criada),ok,command);
  }
});
