import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {makeTicket,remittance,codes,parseReturn,fileName,documentValid} from "../../lib/platform-billing-sicredi.ts";
import {boletoPdf,interleaved} from "../../lib/platform-billing-boleto.ts";
import {verifiedMovement,onlineEnabled} from "../../lib/platform-billing-online.ts";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const a={document:"11222333000181",name:"Beneficiário Teste",cooperative:"1234",post:"12",beneficiary:"12345",account:"12345",digit:"6"};
const address={street:"Rua São João, 20",zip:"88210000",city:"Porto Belo",state:"SC",district:""};
const invoice={id:id(3),company_id:id(2),payer_document:"52998224725",payer_name:"Cliente de teste",amount:1499.99,due_date:"2027-01-11",description:"Teste"};
const t=makeTicket(invoice,address,a,"2026-12-15",1);
function response(ticket,code="02",paid=0) {
  const rows=remittance([ticket],1,"100000").split("\r\n");
  const set=(row,pos,val)=>rows[row]=rows[row].slice(0,pos-1)+val+rows[row].slice(pos-1+val.length);
  set(0,143,"2");set(1,9,"T");
  rows[2]=rows[2].slice(0,57).padEnd(240);set(2,14,"T "+code);set(2,58,"1"+ticket.reference);
  set(2,74,ticket.due_date.split("-").reverse().join("")+String(Math.round(ticket.amount*100)).padStart(15,"0"));
  set(2,133,"1"+ticket.payer_document.padStart(15,"0"));
  rows[3]=rows[3].slice(0,13).padEnd(240);set(3,14,"U "+code);
  set(3,78,String(paid).padStart(15,"0"));set(3,138,ticket.issued.split("-").reverse().join(""));
  return rows.join("\r\n");
}
test("remessa, identificação, datas, PDF e validação do retorno",async()=>{
  assert.ok(documentValid("11222333000181"));assert.equal(documentValid("52998224724"),false);
  assert.equal(fileName("12345","2026-12-15",1),"12345D15.001");
  assert.equal(fileName("12345","2026-10-02",3),"12345O02.003");
  const rem=remittance([t],1,"092315"),rows=rem.trimEnd().split("\r\n");
  assert.equal(rem.length,6*242); assert.equal(rows[2].slice(85,100),"000000000149999");
  assert.equal(rows[2].slice(37,46),t.number);assert.equal(rows[3].slice(73,89).trim(),"RUA SAO JOAO, 20");
  const {barcode,line}=codes(t);
  assert.equal(barcode.slice(5,19),"16880000149999");assert.equal(line.replace(/\D/g,"").length,47);
  assert.equal(interleaved(barcode).length,227);
  assert.equal(Buffer.from(await boletoPdf(t,line,barcode)).subarray(0,5).toString(),"%PDF-");
  assert.throws(()=>remittance([t,t],1,"100000"));
  assert.throws(()=>parseReturn(rem,a));
  assert.throws(()=>parseReturn(response(t),{...a,digit:"8"}));
  assert.throws(()=>parseReturn(response(t).replace("00002U","00002T"),a));
  assert.equal(parseReturn(response(t,"06",149999),a)[0].paid,149999);
  assert.throws(()=>makeTicket(invoice,{...address,zip:""},a,t.issued,1));
  assert.throws(()=>makeTicket(invoice,address,a,"2028-01-01",1));
});
test("API exige evidência do título exato e não ativa sozinha",()=>{
  assert.equal(onlineEnabled(),false);
  const expected=codes(t);
  const r={nossoNumero:t.number,seuNumero:t.reference,idTituloEmpresa:t.reference,valorNominal:t.amount,dataVencimento:t.due_date,
    pagador:{documento:t.payer_document},situacao:"EM CARTEIRA",linhaDigitavel:expected.line,codigoBarras:expected.barcode};
  assert.equal(verifiedMovement(t,r,expected,t.issued).code,"02");
  for(const change of [{pagador:{}},{valorNominal:1},{linhaDigitavel:"0"},{codigoBeneficiario:"00000"},{nossoNumero:"1"}])
    assert.throws(()=>verifiedMovement(t,{...r,...change},expected,t.issued));
});
test("reserva exclusiva, lote atômico, retorno idempotente, rejeição e liquidação",async()=>{
  const db=new PGlite(), owner=id(1), company=id(2);
  try {
    await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;"+
      "create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;"+
      "create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);create table public.companies(id uuid primary key,name text);"+
      "create table public.platform_admins(user_id uuid,status text);grant usage on schema auth to authenticated,service_role;grant select on platform_admins to service_role;");
    await db.query("insert into auth.users values($1,'fabio.nicodemus@gmail.com',now())",[owner]);
    await db.query("insert into platform_admins values($1,'active')",[owner]);
    await db.query("insert into companies values($1,'Cliente')",[company]);
    for(const file of ["20261211165133_platform_billing","20261211175110_platform_billing_services","20261215193925_platform_billing_sicredi"])
      await db.exec(readFileSync(new URL("../../supabase/migrations/"+file+".sql",import.meta.url),"utf8"));
    await db.query("insert into platform_billing_sicredi(agreement,created_by) values($1,$2)",[JSON.stringify(a),owner]);
    await db.query("select set_config('test.uid',$1,false)",[owner]);
    await db.exec("set role authenticated");
    const rpc=async(action,data,actor=owner)=>(await db.query("select platform_billing_bank($1,$2,$3::jsonb) as r",[actor,action,JSON.stringify(data)])).rows[0].r;
    await assert.rejects(rpc("return",[]),/permission denied/);
    await assert.rejects(db.query("select * from platform_billing_files"),/permission denied/);
    await db.query("insert into platform_billing_clients(company_id,name,document,billing_address) values($1,$2,$3,$4)",[company,invoice.payer_name,invoice.payer_document,JSON.stringify(address)]);
    const issued=(await db.query("select (now() at time zone 'America/Sao_Paulo')::date::text as day")).rows[0].day;
    const tickets=[];
    for(let n=1;n<=2;n++) {
      const {rows}=await db.query("insert into platform_billing_invoices(company_id,request_id,kind,period,description,amount,due_date) values($1,$2,'monthly',$3,'Teste',$4,$5) returning id",[company,id(n+10),"2026-0"+n+"-01",invoice.amount,issued]);
      tickets.push(makeTicket({...invoice,id:rows[0].id,due_date:issued},address,a,issued,n));
    }
    await db.exec("reset role;select set_config('test.uid','',false);set role service_role");
    const payload={tickets,company,address,issued,last:0,sequence:1,daily:1,filename:fileName(a.beneficiary,issued,1),body:remittance(tickets,1,"101010")};
    await assert.rejects(rpc("cnab",payload,id(9)),/restrito/);
    await assert.rejects(rpc("cnab",{...payload,tickets:[tickets[0],{...tickets[1],amount:1}]}),/alterada/);
    assert.equal((await db.query("select * from platform_billing_files")).rows.length,0);
    assert.equal((await rpc("cnab",payload)).count,2);
    await assert.rejects(rpc("cnab",payload),/desatualizada/);
    const entry=parseReturn(response(tickets[0]),a);
    assert.equal((await rpc("return",[{...entry[0],cents:123}])).unmatched,1);
    assert.equal((await rpc("return",entry)).changed,1);
    assert.equal((await rpc("return",entry)).skipped,1);
    const payment=parseReturn(response(tickets[0],"06",149999),a);
    assert.equal((await rpc("return",payment)).changed,1);
    assert.equal((await rpc("return",payment)).skipped,1);
    assert.equal((await rpc("return",parseReturn(response(tickets[1],"03"),a))).reviews,1);
    const rows=(await db.query("select status,paid_amount from platform_billing_invoices order by period")).rows;
    assert.deepEqual(rows.map(r=>[r.status,Number(r.paid_amount)]),[["paid",1499.99],["review",0]]);
  } finally {await db.close();}
});
