// Sicredi 748 · cobrança simples com registro, emissão pelo beneficiário.
export type Agreement = {
  name: string; document: string; cooperative: string; post: string; beneficiary: string;
  account: string; digit: string;
};
export type Address = { street: string; district: string; zip: string; city: string; state: string };
export type Charge = {
  id: string; company_id: string; payer_name: string; payer_document: string;
  amount: number; due_date: string; description: string;
};
export type Ticket = Charge & {
  address: Address; number: string; reference: string; issued: string; agreement: Agreement;
};
export type Movement = {
  number: string; reference: string; document: string; due: string; cents: number;
  code: string; paid: number; date: string; reason: string;
};
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function numeric(value: string | number, width: number) {
  const digits = String(value);
  check(/^\d+$/.test(digits) && digits.length <= width, "Número fora do limite do Sicredi.");
  return digits.padStart(width, "0");
}
function clean(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase()
    .replace(/[^A-Z0-9 .,&+/#()-]/g," ").replace(/\s+/g," ").trim();
}
function safeDate(value: string) {
  const d = Date.parse(value + "T00:00:00Z");
  check(Number.isFinite(d) && new Date(d).toISOString().slice(0,10) === value, "Data bancária inválida.");
  return d;
}
function bankDate(value: string) {
  safeDate(value);
  return value.split("-").reverse().join("");
}
function iso(value: string) {
  const date = value.slice(4) + "-" + value.slice(2,4) + "-" + value.slice(0,2);
  safeDate(date);
  return date;
}
export function documentValid(doc: string) {
  if (!/^(\d{11}|\d{14})$/.test(doc) || /^(\d)\1+$/.test(doc)) return false;
  for (let end = doc.length-2; end < doc.length; end++) {
    const sum = [...doc.slice(0,end)].reduce((n,d,i) => n + Number(d) *
      (doc.length === 11 ? end+1-i : 2+(end-1-i)%8), 0);
    if (Number(doc[end]) !== (sum%11 < 2 ? 0 : 11-sum%11)) return false;
  }
  return true;
}
function mod11(value: string, fallback = 0) {
  const sum = [...value].reverse().reduce((s,d,i) => s + Number(d)*(2+i%8),0);
  const dv = 11 - sum%11;
  return dv > 9 ? fallback : dv;
}
function field(value: string) {
  const sum = [...value].reverse().reduce((s,d,i) => {
    const v = Number(d) * (i%2 ? 1 : 2);
    return s + (v>9 ? v-9 : v);
  },0);
  return value.slice(0,5)+"."+value.slice(5)+(10-sum%10)%10;
}
export function makeTicket(charge: Charge, address: Address, agreement: Agreement, issued: string, seq: number): Ticket {
  const { cooperative, post, beneficiary, document, account, digit } = agreement;
  check(documentValid(document) && document.length===14 && /^\d{4}$/.test(cooperative) && /^\d{2}$/.test(post)
    && /^\d{5}$/.test(beneficiary) && /^\d{1,12}$/.test(account) && /^\d$/.test(digit)
    && clean(agreement.name), "Confira o convênio da Elos.");
  check(documentValid(charge.payer_document) && clean(charge.payer_name), "Confira o CPF/CNPJ e o nome do pagador.");
  check(clean(address.street) && clean(address.city) && /^\d{8}$/.test(address.zip) && address.zip !== "00000000"
    && /^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/.test(address.state),
    "Complete o endereço, CEP, cidade e UF no cadastro de cobrança.");
  check(clean(address.street).length<=40 && clean(address.city).length<=15 && clean(address.district).length<=15,
    "Abrevie o endereço para 40 caracteres, a cidade e o bairro para 15 cada.");
  check(safeDate(charge.due_date)>=safeDate(issued), "Há cobrança com vencimento passado. Confira a data antes de emitir.");
  check(charge.amount>0 && charge.amount<=99999999.99 && Math.abs(Math.round(charge.amount*100)-charge.amount*100)<0.00001,
    "Valor inválido para emissão.");
  check(seq>0 && seq<=99999, "Sequência esgotada. Confira a numeração com o Sicredi.");
  const base = issued.slice(2,4)+"2"+numeric(seq,5);
  const number = base + mod11(cooperative+post+beneficiary+base);
  const ticket = {...charge,address,agreement,issued,number,reference:"E"+number};
  codes(ticket);
  return ticket;
}
export function codes(t: Ticket) {
  const {cooperative,post,beneficiary} = t.agreement;
  const factor = 1000 + (safeDate(t.due_date)-safeDate("2025-02-22"))/86400000;
  check(factor>=1000 && factor<=9999,"Vencimento fora do ciclo bancário.");
  const amount = numeric(Math.round(t.amount*100),10);
  const raw = "11"+t.number+cooperative+post+beneficiary+"10";
  const free = raw+mod11(raw);
  const dv = mod11("7489"+factor+amount+free,1);
  const barcode = "7489"+dv+factor+amount+free;
  const line = [field("7489"+free.slice(0,5)),field(free.slice(5,15)),field(free.slice(15)),dv,factor+amount].join(" ");
  return {barcode,line};
}
export function fileName(beneficiary: string, date: string, daily: number) {
  const month = "123456789OND"[Number(date.slice(5,7))-1];
  return beneficiary+month+date.slice(8,10)+"."+numeric(daily,3);
}
function record(fields: Record<number,string>) {
  let line = "";
  for (const [pos,value] of Object.entries(fields)) {
    check(line.length < Number(pos) && /^[ -~]+$/.test(value),"Campo CNAB inválido.");
    line = line.padEnd(Number(pos)-1)+value;
  }
  check(line.length<=240,"Registro CNAB excedeu 240 posições.");
  return line.padEnd(240);
}
function accountField(a: Agreement) {
  return numeric(a.cooperative,5)+" "+numeric(a.account,12)+a.digit;
}
export function remittance(tickets: Ticket[], sequence: number, time: string) {
  check(tickets.length>0 && tickets.length<=25 && /^\d{6}$/.test(time),"Confira os títulos e o horário da remessa.");
  const {agreement:a,issued} = tickets[0];
  const date = bankDate(issued), cc = accountField(a), name = clean(a.name).slice(0,30);
  const lines = [
    record({1:"74800000",18:"2"+a.document,53:cc,73:name,103:"SICREDI",143:"1"+date+time+numeric(sequence,6)+"08101600"}),
    record({1:"74800011R01",14:"040",18:"2"+numeric(a.document,15),54:cc,74:name,184:numeric(sequence,8)+date+"00000000"}),
  ];
  const seen = new Set<string>();
  for (const t of tickets) {
    check(t.issued===issued && t.agreement.document===a.document && accountField(t.agreement)===cc
      && t.agreement.beneficiary===a.beneficiary && t.agreement.post===a.post && !seen.has(t.number),"Lote inconsistente.");
    seen.add(t.number);
    const addr = t.address;
    lines.push(record({1:"74800013"+numeric(lines.length-1,5)+"P 01",18:cc,38:t.number,58:"11122",63:t.reference,
      78:bankDate(t.due_date),86:numeric(Math.round(t.amount*100),15),101:"00000 99N"+date+"3"+"0".repeat(77),
      196:t.reference,221:"3001000090000000000"}));
    lines.push(record({1:"74800013"+numeric(lines.length-1,5)+"Q 01",18:(t.payer_document.length===11?"1":"2")+numeric(t.payer_document,15),
      34:clean(t.payer_name).slice(0,40),74:clean(addr.street),114:clean(addr.district)||" ",
      129:addr.zip,137:clean(addr.city),152:addr.state+"0",210:"000"}));
  }
  lines.push(record({1:"74800015",18:numeric(lines.length,6)+"0".repeat(92)}));
  lines.push(record({1:"74899999",18:"000001"+numeric(lines.length+1,6)+"000000"}));
  return lines.join("\r\n")+"\r\n";
}
export function parseReturn(content: string, a: Agreement) {
  const rows = content.replace(/\r?\n$/,"").split(/\r?\n/);
  const bad = "Retorno inválido. Confira o arquivo CNAB 240 de cobrança do Sicredi.";
  check(rows.length>=6 && rows.every(r=>r.length===240 && r.startsWith("748") && !/[\r\n\0]/.test(r)),bad);
  const [h,l] = rows, end = rows.length-2, cc = accountField(a);
  check(h.startsWith("74800000") && h[142]==="2" && l.startsWith("74800011T01"),bad);
  check(h.slice(17,32)==="2"+a.document && l.slice(17,33)==="2"+numeric(a.document,15)
    && h.slice(52,71)===cc && l.slice(53,72)===cc,"O retorno não pertence à conta da Elos.");
  check(rows[end].startsWith("74800015") && rows[end].slice(17,23)===numeric(end,6)
    && rows[end+1].startsWith("74899999") && rows[end+1].slice(17,29)==="000001"+numeric(rows.length,6),bad);
  const events: Movement[] = [];
  function amount(v: string) { check(/^\d{15}$/.test(v) && Number.isSafeInteger(Number(v)),bad); return Number(v); }
  for(let i=2;i<end;i+=2) {
    const t=rows[i], u=rows[i+1];
    check(t.startsWith("74800013"+numeric(i-1,5)+"T") && u?.startsWith("74800013"+numeric(i,5)+"U")
      && t.slice(17,36)===cc && t.slice(15,17)===u.slice(15,17),bad);
    const number=t.slice(37,57).trim(), type=t[132], doc=t.slice(133,148);
    check(/^\d{9}$/.test(number) && (type==="1" || type==="2") && /^\d{15}$/.test(doc),bad);
    const document=doc.slice(type==="1"?-11:-14);
    check(numeric(document,15)===doc,bad);
    events.push({number,reference:t.slice(58,73).trim(),document,due:iso(t.slice(73,81)),cents:amount(t.slice(81,96)),
      code:t.slice(15,17),paid:amount(u.slice(77,92)),date:iso(u.slice(137,145)),reason:t.slice(213,223).trim()});
  }
  return events;
}
