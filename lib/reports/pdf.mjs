import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { money } from './financial.mjs';

const color = hex => rgb(...hex.match(/[a-f0-9]{2}/gi).map(n=>parseInt(n,16)/255));
const C={ink:color('16211f'),muted:color('5f7d79'),teal:color('008780'),dark:color('0f1c1b'),pale:color('e2f1ef'),paper:color('f3f6f5'),line:color('e5eae8'),white:rgb(1,1,1),amber:color('b47b27'),red:color('b64c40')};
// Bundle the official fonts; a PDF must not depend on fonts on the viewer's PC.
let fonts;
function loadFonts(){
  fonts??=Promise.all([
    readFile(join(process.cwd(),'node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff')),
    readFile(join(process.cwd(),'node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-600-normal.woff')),
  ]).catch(error=>{fonts=undefined;throw error;});return fonts;
}
const clean = value => String(value??'').replace(/[\u2010-\u2015\u2212]/g,'-').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();

export async function renderFinancialPdf(report, branding) {
  const pdf=await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const bytes=await loadFonts();
  const regular=await pdf.embedFont(bytes[0],{subset:true}), bold=await pdf.embedFont(bytes[1],{subset:true});
  pdf.setTitle(`${report.title} | ${branding.scope}`); pdf.setAuthor(branding.companyName); pdf.setCreator('Elos OS'); pdf.setLanguage('pt-BR');
  const generated=new Date(branding.generatedAt);pdf.setCreationDate(generated);
  const timestamp=generated.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
  const landscape=report.kind==='fluxo_de_caixa';const W=landscape?841.89:595.28,H=landscape?595.28:841.89,M=36,CW=W-M*2;
  const accent=report.kind.startsWith('inadimplencia')?C.amber:C.teal;
  let page,y; const logos=[];
  for(const value of [branding.companyLogo,branding.projectLogo]){
    if(typeof value==='string'&&value.length<350100&&/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value)){
      try{logos.push(await pdf.embedPng(value));}catch{logos.push(null);}
    }else logos.push(null);
  }
  const safe=value=>[...clean(value)].map(char=>{try{regular.encodeText(char);return char;}catch{return '?';}}).join('');
  function text(value,x,top,size=10,font=regular,fill=C.ink){page.drawText(safe(value),{x,y:H-top-size,font,size,color:fill});}
  function rect(x,top,w,h,fill){page.drawRectangle({x,y:H-top-h,width:w,height:h,color:fill});}
  function line(x,top,w,fill=C.line){page.drawLine({start:{x,y:H-top},end:{x:x+w,y:H-top},thickness:.6,color:fill});}
  function fit(value,x,top,width,size=10,font=regular,fill=C.ink,align='left'){
    let s=safe(value);while(size>6.5&&font.widthOfTextAtSize(s,size)>width)size-=.25;
    if(font.widthOfTextAtSize(s,size)>width){while(s&&font.widthOfTextAtSize(s+'...',size)>width)s=s.slice(0,-1);s+='...';}
    text(s,align==='right'?x+width-font.widthOfTextAtSize(s,size):x,top,size,font,fill);
  }
  function wrap(value,width,size=9,font=regular){
    const words=safe(value).split(' '), lines=[];let current='';
    for(const word of words){
      if(font.widthOfTextAtSize((current?current+' ':'')+word,size)<=width){current+=(current?' ':'')+word;continue;}
      if(current){lines.push(current);current='';}
      for(const ch of word){if(font.widthOfTextAtSize(current+ch,size)>width&&current){lines.push(current);current='';}current+=ch;}
    }
    if(current||!lines.length)lines.push(current);return lines;
  }
  function brandLogo(img,x,top,width,height){if(!img)return;const f=Math.min(width/img.width,height/img.height);page.drawImage(img,{x,y:H-top-img.height*f,width:img.width*f,height:img.height*f});}
  function newPage(first=false){
    page=pdf.addPage([W,H]);rect(0,0,W,5,accent);
    brandLogo(logos[0],M,22,150,40);brandLogo(logos[1],W-M-125,22,125,40);
    if(!logos[0])fit(branding.companyName,M,28,CW*.58,14,bold);
    if(!logos[1])fit(branding.scope,W-M-CW*.36,30,CW*.36,10,bold,C.muted,'right');
    line(M,74,CW);y=89;
    if(first){
      rect(M,y,CW,95,C.dark);text('FINANCEIRO / ELOS OS',M+18,y+13,8,bold,C.pale);
      fit(report.title,M+18,y+30,CW-36,25,bold,C.white);
      fit(report.party||report.subtitle,M+18,y+65,CW-36,11,regular,C.pale);y+=111;
      for(const s of [branding.scope,report.period,...(report.notes.some(n=>/parcial|incompleta/.test(n))?['ATENÇÃO: histórico parcial ou datas incompletas. Consulte os critérios de cobertura.']:[])]){for(const t of wrap(s,CW,10)){text(t,M,y,10,regular,C.muted);y+=14;}}
      y+=12;
    }else{fit(report.title,M,y,CW*.65,12,bold);fit(branding.scope,M+CW*.67,y,CW*.33,8,regular,C.muted,'right');y+=26;}
  }
  function ensure(height){if(y+height>H-54)newPage();}
  function paragraph(value,size=9,fill=C.muted){for(const row of wrap(value,CW,size)){ensure(size+7);text(row,M,y,size,regular,fill);y+=size+5;}y+=5;}
  function heading(value){ensure(44);text(value,M,y,13,bold);y+=24;}
  newPage(true);
  const columns=landscape?4:2,gap=10,mw=(CW-gap*(columns-1))/columns;
  report.metrics.forEach((m,i)=>{const col=i%columns;if(col===0)ensure(68);const x=M+col*(mw+gap);rect(x,y,mw,61,C.paper);rect(x,y,3,61,accent);fit(m.label,x+13,y+10,mw-26,9,regular,C.muted);fit(m.value,x+13,y+29,mw-26,19,bold);if(col===columns-1||i===report.metrics.length-1)y+=71;});
  y+=8;
  const chartRows=report.chart.rows??[];
  if(chartRows.length){
    for(let start=0;start<chartRows.length;){
      const rowHeight=report.chart.series.length>1?34:26;
      if(H-54-y<60+rowHeight*2)newPage();
      const chunkSize=Math.max(1,Math.min(12,Math.floor((H-54-y-60)/rowHeight)));
      const rows=chartRows.slice(start,start+chunkSize);
      ensure(60+rows.length*rowHeight);heading(report.chart.title+(start?' (continuação)':''));
      const legend=report.chart.series;legend.forEach((label,i)=>{rect(M+i*140,y+3,7,7,i?C.amber:accent);text(label,M+13+i*140,y,8,regular,C.muted);});y+=21;
      const max=Math.max(1,...chartRows.flatMap(r=>r.values.map(Math.abs))),labelW=100,valueW=106,barX=M+labelW,barW=CW-labelW-valueW-10;
      for(const row of rows){text(row.label,M,y+2,9,regular,C.muted);
        row.values.forEach((value,i)=>{const top=y+i*13;rect(barX,top+2,barW,8,C.paper);rect(barX,top+2,Math.abs(value)/max*barW,8,value<0?C.red:i?C.amber:accent);fit(money(value),barX+barW+10,top,valueW,8.5,regular,value<0?C.red:C.ink,'right');});y+=rowHeight;
      }y+=10;start+=rows.length;
    }
  }
  heading('Critérios e cobertura');
  report.notes.forEach(note=>paragraph(note));
  for(const s of report.sections){
    if(!s.rows.length)continue;
    newPage();heading(s.title);
    const widths=s.widths.map(w=>w*CW),fontSize=landscape?8:8.3;
    function tableHeader(){let x=M;rect(M,y,CW,29,C.dark);s.columns.forEach((label,i)=>{const lines=wrap(label,widths[i]-12,7,bold);lines.forEach((t,n)=>text(t,x+6,y+6+n*9,7,bold,C.white));x+=widths[i];});y+=29;}
    tableHeader();
    for(const [index,row] of s.rows.entries()){
      const cells=row.map((v,i)=>wrap(v,widths[i]-12,fontSize));
      const lineCount=Math.max(...cells.map(c=>c.length));
      // Very long imported names continue on subsequent pages, never clip.
      for(let offset=0;offset<lineCount;){
        if(y+27>H-54){newPage();heading(s.title+' (continuação)');tableHeader();}
        const count=Math.min(lineCount-offset,Math.max(1,Math.floor((H-54-y-14)/(fontSize+4))));
        const height=count*(fontSize+4)+14;
        rect(M,y,CW,height,index%2===0?C.paper:C.white);let x=M;
        cells.forEach((cell,i)=>{cell.slice(offset,offset+count).forEach((t,n)=>fit(t,x+6,y+7+n*(fontSize+4),widths[i]-12,fontSize,regular,C.ink,s.aligns[i]??'left'));x+=widths[i];});
        y+=height;line(M,y,CW);offset+=count;
      }
    }
    y+=12;paragraph(`${s.rows.length.toLocaleString('pt-BR')} registro(s) nesta tabela. Valores em reais (BRL).`,8);
  }
  const pages=pdf.getPages();pages.forEach((p,i)=>{page=p;line(M,H-35,CW);fit(`${branding.companyName} · Emitido em ${timestamp}`,M,H-26,CW-85,7,regular,C.muted);text(`${i+1} / ${pages.length}`,W-M-40,H-26,8,bold,C.muted);});
  return { bytes:await pdf.save(),pages:pages.length };
}
