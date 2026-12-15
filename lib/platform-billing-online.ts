import type { Agreement, Movement, Ticket } from "./platform-billing-sicredi";

const root="https://api-parceiro.sicredi.com.br";
const path="/cobranca/boleto/v1/boletos";
const digits=(v:unknown)=>String(v??"").replace(/\D/g,"");
export function onlineEnabled() {
  return Boolean(process.env.ELOS_SICREDI_ONLINE==="enabled" && process.env.ELOS_SICREDI_API_KEY?.trim()
    && process.env.ELOS_SICREDI_ACCESS_CODE?.trim() && process.env.VERCEL_ENV==="production");
}
export async function bankSession(a:Agreement) {
  if (!onlineEnabled()) throw new Error("Cobrança Online ainda não habilitada.");
  const key=process.env.ELOS_SICREDI_API_KEY!.trim();
  const request=(url:string,init:RequestInit)=>fetch(root+url,{...init,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(9000)});
  const response=await request("/auth/openapi/token",{method:"POST",headers:{"x-api-key":key,context:"COBRANCA","Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({grant_type:"password",scope:"cobranca",username:a.beneficiary+a.cooperative,password:process.env.ELOS_SICREDI_ACCESS_CODE!.trim()})});
  const token=response.ok?(await response.json()).access_token:null;
  if(!token || typeof token!=="string") throw new Error("Autenticação bancária indisponível.");
  const headers={authorization:"Bearer "+token,"x-api-key":key,cooperativa:a.cooperative,posto:a.post,accept:"application/json"};
  return {
    async lookup(t:Ticket) {
      const query=new URLSearchParams({codigoBeneficiario:a.beneficiary,nossoNumero:t.number});
      const res=await request("/cobranca/boleto/v2/boletos?"+query,{headers:{...headers,"data-movimento":"true"}});
      if(res.status===404) return null;
      if(!res.ok) throw new Error("Consulta indisponível.");
      const json=await res.json();
      const rows=Array.isArray(json)?json:json?._content??[json];
      if(!Array.isArray(rows)||rows.length!==1||!rows[0]) throw new Error("Consulta ambígua.");
      return rows[0];
    },
    async register(t:Ticket) {
      const res=await request(path,{method:"POST",headers:{...headers,"Content-Type":"application/json"},
        body:JSON.stringify({codigoBeneficiario:a.beneficiary,tipoCobranca:"NORMAL",especieDocumento:"OUTROS",nossoNumero:t.number,
          seuNumero:t.reference,idTituloEmpresa:t.reference,valor:Number(t.amount),dataVencimento:t.due_date,
          pagador:{tipoPessoa:t.payer_document.length===11?"PESSOA_FISICA":"PESSOA_JURIDICA",documento:t.payer_document,
            nome:t.payer_name,endereco:t.address.street,cidade:t.address.city,uf:t.address.state,cep:t.address.zip}})});
      if(res.status!==201) throw new Error("Registro não confirmado.");
    },
    async pdf(line:string) {
      const res=await request(path+"/pdf?linhaDigitavel="+digits(line),{headers:{...headers,accept:"application/pdf"}});
      if(!res.ok || !res.headers.get("content-type")?.includes("application/pdf")) throw new Error("PDF indisponível.");
      const bytes=new Uint8Array(await res.arrayBuffer());
      if(Buffer.from(bytes.subarray(0,5)).toString()!=="%PDF-") throw new Error("Documento inválido.");
      return bytes;
    },
  };
}
type BankResult = {
  nossoNumero:string; seuNumero:string; idTituloEmpresa:string; valorNominal:number; dataVencimento:string;
  pagador?:{documento:string}; codigoBeneficiario?:string; situacao?:string; situação?:string;
  linhaDigitavel:string; codigoBarras:string; dadosLiquidacao?:{valorLiquidacao?:number;dataLiquidacao?:string};
};
export function verifiedMovement(t:Ticket, r:BankResult|null, expected:{line:string;barcode:string}, today:string):Movement {
  if(!r || String(r.nossoNumero)!==t.number || r.seuNumero!==t.reference || r.idTituloEmpresa!==t.reference ||
    Number(r.valorNominal)!==Number(t.amount) || r.dataVencimento!==t.due_date || digits(r.pagador?.documento)!==t.payer_document ||
    (r.codigoBeneficiario!=null && String(r.codigoBeneficiario)!==t.agreement.beneficiary) ||
    digits(r.linhaDigitavel)!==digits(expected.line) || digits(r.codigoBarras)!==expected.barcode)
    throw new Error("Dados bancários não confirmados.");
  const state=String(r.situacao??r.situação??"").trim().toUpperCase();
  const active=["EM CARTEIRA","VENCIDO"].includes(state);
  const settled=state==="LIQUIDADO" && r.dadosLiquidacao?.dataLiquidacao && Number(r.dadosLiquidacao.valorLiquidacao)===Number(t.amount);
  return {number:t.number,reference:t.reference,document:t.payer_document,due:t.due_date,cents:Math.round(t.amount*100),
    code:active?"02":settled?"06":"99",paid:settled?Math.round(t.amount*100):0,
    date:settled?r.dadosLiquidacao!.dataLiquidacao!:today,reason:state.slice(0,50)};
}
