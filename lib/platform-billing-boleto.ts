import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { Ticket } from "./platform-billing-sicredi";

const mm = 72/25.4;
const patterns = ["00110","10001","01001","11000","00101","10100","01100","00011","10010","01010"];
export function interleaved(barcode: string) {
  if (!/^7489\d{40}$/.test(barcode)) throw new Error("Código bancário inválido.");
  let result="0000";
  for (let i=0;i<44;i+=2) {
    const bars=patterns[Number(barcode[i])], spaces=patterns[Number(barcode[i+1])];
    for(let j=0;j<5;j++) result+=bars[j]+spaces[j];
  }
  return [...result+"100"].map(bit=>bit==="1"?3:1);
}
export async function boletoPdf(t: Ticket, line: string, barcode: string) {
  const doc=await PDFDocument.create(), page=doc.addPage([210*mm,297*mm]);
  const font=await doc.embedFont(StandardFonts.Helvetica), bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const a=t.agreement, addr=t.address, ink=rgb(.05,.13,.12), teal=rgb(0,.42,.38);
  const due=t.due_date.split("-").reverse().join("/"), issued=t.issued.split("-").reverse().join("/");
  const money=Number(t.amount).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
  const account=[a.cooperative,a.post,a.beneficiary].join(".");
  const number=t.number.slice(0,2)+"/"+t.number.slice(2,8)+"-"+t.number.slice(8);
  const payer=t.payer_name+"  |  "+t.payer_document;
  const address=[addr.street,addr.district,addr.city+" - "+addr.state,"CEP "+addr.zip].filter(Boolean).join(", ");
  const beneficiary=a.name+"  |  CNPJ "+a.document;
  function text(value:string,x:number,y:number,w:number,size=10,strong=false,color=ink) {
    const face=strong?bold:font;
    const safe=value.replace(/[^\x20-\x7e\u00a0-\u00ff]/g," ");
    page.drawText(safe,{x,y,font:face,size:Math.min(size,w*size/Math.max(face.widthOfTextAtSize(safe,size),1)),color});
  }
  function box(x:number,y:number,w:number,label:string,value:string) {
    page.drawRectangle({x,y,width:w,height:35,borderColor:ink,borderWidth:.45});
    text(label,x+5,y+23,w-10,7); text(value,x+5,y+8,w-10,10,true);
  }
  text("Elos OS",24,786,260,25,true,teal);
  text("RECIBO DO PAGADOR",403,788,165,12,true);
  text(t.description,24,750,540,14,true);
  box(24,689,546,"Beneficiário",beneficiary);
  box(24,654,546,"Pagador",payer);
  text(address,29,637,535,10);
  box(24,580,180,"Agência / Código do beneficiário",account);
  box(204,580,180,"Nosso número",number);
  box(384,580,186,"Nº do documento",t.reference);
  box(24,545,273,"Vencimento",due);box(297,545,273,"Valor do documento",money);
  text("Autenticação mecânica",450,522,120,8);
  page.drawLine({start:{x:18,y:462},end:{x:577,y:462},dashArray:[3,3],thickness:.5});
  text("SICREDI",22,423,76,15,true,teal);
  text("| 748-X |",100,423,65,14,true);
  text(line,170,423,403,13,true);
  box(20,380,400,"Local de pagamento","PAGAVEL PREFERENCIALMENTE EM CANAIS ELETRONICOS DA SUA INSTITUICAO FINANCEIRA");
  box(420,380,155,"Vencimento",due);
  box(20,345,400,"Beneficiário",beneficiary);box(420,345,155,"Agência / Código do beneficiário",account);
  box(20,310,92,"Data do documento",issued);box(112,310,105,"Nº do documento",t.reference);
  box(217,310,60,"Espécie doc.","OS");box(277,310,45,"Aceite","N");
  box(322,310,98,"Data processamento",issued);box(420,310,155,"Nosso número",number);
  box(20,275,96,"Uso do banco","");box(116,275,87,"Carteira","1 - Simples");box(203,275,58,"Espécie","R$");
  box(261,275,77,"Quantidade","");box(338,275,82,"Valor","");box(420,275,155,"(=) Valor do documento",money);
  page.drawRectangle({x:20,y:135,width:400,height:140,borderColor:ink,borderWidth:.45});
  text("Instruções de responsabilidade do beneficiário",25,261,380,8);
  text("Sem juros, multa, desconto ou protesto.",25,238,380,10);
  text(t.description,25,219,380,10);
  ["(-) Desconto / Abatimento","(-) Outras deduções","(+) Mora / Multa","(=) Valor cobrado"].forEach((label,i)=>box(420,240-35*i,155,label,""));
  text("Pagador / CPF ou CNPJ",24,119,400,8);
  text(payer,24,103,540,10,true);text(address,24,88,540,10);
  text("Autenticação mecânica - Ficha de compensação",363,61,210,8,true);
  const widths=interleaved(barcode), unit=103*mm/widths.reduce((s,v)=>s+v,0);
  let x=5*mm;
  widths.forEach((v,i)=>{
    if (i%2===0) page.drawRectangle({x,y:5.5*mm,width:unit*v,height:13*mm,color:rgb(0,0,0)});
    x+=unit*v;
  });
  return doc.save();
}
