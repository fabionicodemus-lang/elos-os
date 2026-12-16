import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { receive } from "../../lib/attendance/receive.mjs";

const [c,p,d,actor,employee,other] = Array.from({length:6}, () => randomUUID());
const key = randomBytes(32);
const env = {ATTENDANCE_PILOT:"enabled",ATTENDANCE_INGEST:"enabled",ATTENDANCE_COMPANY:c,
  ATTENDANCE_PROJECT:p,ATTENDANCE_DEVICE:d,ATTENDANCE_HMAC_HEX:key.toString("hex")};
const profile = {serial:"DEMO",firmware:"v1",hardwareId:"9007199254740993"};
const seek = {...profile,kind:"seek"};
function request(body,nonce=randomUUID(),stamp=String(Math.floor(Date.now()/1000))) {
  const raw = JSON.stringify(body);
  const sig = createHmac("sha256",key).update(["clock-v1",d,stamp,nonce,raw].join("\n")).digest("hex");
  return new Request("https://example.invalid/",{method:"POST",body:raw,headers:{
    "content-type":"application/json","x-clock-signature":sig,"x-clock-time":stamp,"x-clock-nonce":nonce}});
}

test("Assinatura, prazo, ambiente, tamanho e campos permitidos antes do banco",async () => {
  let called = 0;
  const commit = async () => {called++;};
  const invalid = request(seek);
  invalid.headers.set("x-clock-signature","0".repeat(64));
  assert.equal((await receive(invalid,commit,env)).status,401);
  assert.equal((await receive(request(seek,undefined,"1000000000"),commit,env)).status,401);
  assert.equal((await receive(request(seek),commit,{...env,VERCEL_ENV:"production"})).status,404);
  assert.equal((await receive(request(seek),commit,{})).status,404);
  assert.equal((await receive(request({...seek,company_id:c}),commit,env)).status,400);
  assert.equal((await receive(request({...seek,photo:"a".repeat(17000)}),commit,env)).status,413);
  const batch = {...profile,kind:"page",cursor:"0"};
  for (const row of [{id:"1",user:"42",time:"1800000000",face:"x"},
    {id:1,user:"42",time:"1800000000"},{id:"1",user:"0",time:"1800000000"}]) {
    assert.equal((await receive(request({...batch,rows:[row]}),commit,env)).status,400);
  }
  assert.equal(called,0);
  assert.equal((await receive(request(seek),async()=>{throw Error();},env)).status,503);
});

test("Piloto integrado com PostgreSQL e coletor Python", async t=>{
  const db = new PGlite();
  t.after(()=>db.close());
  const value = async (sql,params=[]) => (await db.query(sql,params)).rows[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$select current_setting('demo.uid')::uuid$$;
    set demo.uid='${actor}';
    create table companies(id uuid primary key);
    create table projects(id uuid primary key,company_id uuid,status text,name text);
    create table company_memberships(company_id uuid,user_id uuid,status text);
    create table permissions(key text primary key,module text,action text,description text);
    create table hr_employees(id uuid primary key,company_id uuid,status text,full_name text,
      employee_code text,admission_date date,termination_date date);
    create function public.has_company_permission(uuid,text) returns boolean language sql as $$
      select $1='${c}'::uuid and ($2='hr.attendance.view' or current_setting('demo.manage')='yes') $$;
    set demo.manage='yes';
    insert into companies values('${c}'),('${other}');
    insert into projects values('${p}','${c}','active','Obra A'),('${other}','${c}','active','Obra B');
    insert into company_memberships values('${c}','${actor}','active'),('${c}','${other}','active');
    insert into hr_employees values('${employee}','${c}','active','Pessoa fictícia','E1',null,null),
      ('${other}','${other}','active','Outra empresa','E2',null,null);
  `);
  await db.exec(readFileSync("supabase/migrations/20261215210000_hr_attendance_pilot.sql","utf8"));
  const access = (company=c,project=p) => value("select hr_clock_access($1,$2,$3) v",[company,project,d]);
  const link = (who=employee,id="42",end=false) => value("select hr_clock_link($1,$2,$3,$4,$5,$6) v",[c,p,d,who,id,end]);
  const epoch = String(Math.floor(Date.now()/1000)-10);
  const report = (pending=false,n=1) => value(`select hr_clock_report($1,$2,$3,
    (to_timestamp($7::double precision) at time zone 'America/Sao_Paulo')::date,$4,$5,$6) v`,[c,p,d,n,pending,employee,epoch]);
  const commit = async args => value("select hr_clock_receive($1,$2,$3,$4,$5) v",
    [args.c,args.p,args.d,args.request_nonce,JSON.stringify(args.packet)]);
  const send = (packet,nonce) => receive(request(packet,nonce),commit,env);
  await t.test("Painel de consulta em todas as obras sem leitor, com isolamento entre empresas",async()=>{
    const panel = (company,project) => value("select hr_clock_report($1,$2,null,current_date,1,false,null) v",[company,project]);
    const third = randomUUID();
    await db.exec(`insert into projects values ('${third}','${other}','active','Outra construtora');
      insert into company_memberships values ('${other}','${other}','active');
      set role authenticated`);
    assert.equal((await panel(c,p)).device.project,"Obra A");
    assert.equal((await panel(c,other)).device.project,"Obra B");
    assert.deepEqual((await panel(c,p)).rows,[]);
    await assert.rejects(panel(c,third),/denied/);
    await assert.rejects(panel(other,third),/denied/);
    await assert.rejects(value("select hr_clock_link($1,$2,null,$3,'42',false) v",[c,p,employee]),/denied/);
    await db.exec(`reset role; update projects set status='archived' where id='${other}'`);
    await assert.rejects(panel(c,other),/denied/);
    await db.exec(`update projects set status='active' where id='${other}'`);
  });
  await db.exec(`insert into rh_clock.devices(id,company_id,project_id,label,adapter,serial,firmware,hardware_id,created_by)
      values('${d}','${c}','${p}','Teste','idface-access-7','DEMO','v1','9007199254740993','${actor}');
    insert into rh_clock.operators(company_id,project_id,device_id,user_id,can_map,created_by)
      values('${c}','${p}','${d}','${actor}',true,'${actor}')`);
  await t.test("Isolamento por geração, empresa, obra, operador e perfil",async()=>{
    assert.equal(await access(),null);
    assert.equal((await send(seek)).status,403);
    await db.exec("update rh_clock.devices set enabled=true; set role authenticated");
    assert.equal(await access(),"manage");
    assert.equal(await value("select hr_clock_access($1,$2,null) v",[c,p]),null);
    assert.equal(await access(c,other),null);
    assert.equal(await access(other),null);
    await assert.rejects(db.query("select * from rh_clock.marks"),/permission denied/);
    await assert.rejects(commit({c,p,d,request_nonce:randomUUID(),packet:seek}),/permission denied/);
    await db.exec(`set demo.uid='${other}'`);
    await assert.rejects(report(),/denied/);
    await db.exec(`set demo.uid='${actor}'; set demo.manage='no'`);
    assert.equal(await access(),"view");
    await assert.rejects(link(),/denied/);
    await db.exec("set demo.manage='yes'");
    await assert.rejects(link(other),/invalid employee/);
    await link();
    await assert.rejects(link(),/duplicate key/);
    await db.exec("reset role; update rh_clock.links set created_at=now()-interval '2 days'; set role service_role");
    assert.equal((await send({...seek,serial:"OTHER"})).status,403);
    const nonce = randomUUID();
    assert.equal((await send(seek,nonce)).status,200);
    assert.equal((await send(seek,nonce)).status,409);
  });
  await t.test("1 online + 111 após queda, reinício, duas páginas e reenvio",async()=>{
    const server = createServer(async(req,res)=>{
      const input = new Request("http://localhost"+req.url,{method:"POST",headers:req.headers,body:req,duplex:"half"});
      const out = await receive(input,commit,env);
      res.writeHead(out.status);
      res.end(await out.text());
    });
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    try {
      await promisify(execFile)("python3",["-B","tests/attendance/idface-simulator.py"],{
        env:{EPOCH:epoch,PORT:String(server.address().port),KEY:key.toString("hex"),DEVICE:d,PATH:process.env.PATH},timeout:30000});
    } finally { server.close(); }
    await db.exec("reset role; set role authenticated");
    const data = await report();
    assert.equal(data.device.active,true);
    assert.equal(data.daily,112);
    assert.equal(data.people,1);
    assert.equal(data.pending,1);
    assert.equal(data.rows.length,51);
    assert.equal((await report(false,3)).rows.length,12);
    assert.equal((await report(true)).rows[0].source,"9007199254740995");
    assert.equal(data.device.cursor,"9007199254740995");
    assert.equal(data.rows[1].name,"Pessoa fictícia");
    await db.exec("reset role");
  });
  await t.test("Desligamento encerra vínculo e preserva fatos",async()=>{
    await db.exec("update hr_employees set status='terminated'; update hr_employees set status='active'");
    assert.equal((await report()).links,0);
    assert.equal((await report()).people,1);
    await assert.rejects(link(),/duplicate key/);
    await link(employee,"45");
    await link(employee,"45",true);
    assert.equal((await report()).links,0);
  });
  await t.test("Rollback, concorrência, divergência do último ID e reset",async()=>{
    const cursor="9007199254740995";
    const time = await value("select raw_time::text v from rh_clock.marks order by source_id desc limit 1");
    const anchor={id:cursor,user:"88",time};
    const packet={...profile,kind:"page",cursor,rows:[anchor]};
    assert.equal((await send({...packet,cursor:"0"})).status,409);
    const broken={...packet,rows:[anchor,{...anchor,id:"9007199254740996"},{...anchor,id:"9007199254740996"}]};
    await assert.rejects(commit({c,p,d,request_nonce:randomUUID(),packet:broken}),/invalid mark/);
    assert.equal((await report()).daily,112);
    assert.equal((await send({...packet,rows:[{...anchor,user:"42"}]})).status,409);
    assert.equal((await report()).device.fault,"conflict");
    assert.equal((await send(seek)).status,409);
    await db.exec("update rh_clock.devices set fault=null");
    assert.equal((await send({...packet,rows:[]})).status,409);
    assert.equal((await report()).device.fault,"missing_anchor");
    assert.equal((await report()).device.cursor,cursor);
    assert.equal((await report()).daily,112);
  });
});
