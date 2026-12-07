import * as XLSX from 'xlsx';
import {studyFields,reportedFields,unitFields,areaFields,resolveFeasibilityImport} from './feasibility-import.mjs';

const fold=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const required=['study','reported','unit_types','construction_areas'];
const reserved=[...required,'observations','warnings'];
export function structuredFeasibilityTarget(question,studyName,projects,activeProjectId){
 const normalize=v=>fold(v).replace(/[^a-z0-9]+/g,' ').trim();
 const q=normalize(question),document=normalize(studyName);
 const projectKeys=p=>{
  const name=normalize(p.name),first=name.split(' ')[0];
  return [name,normalize(p.code),...(!['residencial','edificio','condominio','empreendimento'].includes(first)&&first.length>=4?[first]:[])].filter(k=>k.length>=3);
 };
 const matches=(text,p)=>projectKeys(p).some(k=>` ${text} `.includes(` ${k} `));
 const mentioned=projects.filter(p=>matches(q,p));
 if(mentioned.length>1)return null;
 // Only a plain import request can bypass interpretation. Extra instructions,
 // amounts, exclusions or scenario choices must still go through the model.
 let intent=` ${q} `;
 for(const key of mentioned.flatMap(projectKeys).sort((a,b)=>b.length-a.length))intent=intent.replaceAll(` ${key} `,' ');
 const words=new Set('importar importe importa importacao lancar lance cadastrar cadastre registrar registre preparar prepare preencher preencha autopreencher autocompletar leia ler extrair extraia quero queria preciso gostaria pode por favor porfavor esse este essa esta o a os as um uma de do da dos das para pra pro no na nos nas ao a usar usarmos utilizar utilizarmos com todos todas dados informacoes estudo estudos viabilidade planilha arquivo documento anexo anexado enviada enviado em obra empreendimento sistema elos os e me mim nos aqui'.split(' '));
 if(!intent.trim().split(/\s+/).every(word=>words.has(word)))return null;
 const target=mentioned[0]??projects.find(p=>p.id===activeProjectId);
 if(!target)return null;
 const origin=projects.filter(p=>matches(document,p));
 if(!mentioned.length&&origin.some(p=>p.id!==target.id))return null;
 return {obra:target.name};
}
function rows(sheet){
 const result=new Map();
 for(const [address,cell] of Object.entries(sheet)){
  if(!/^[A-Z]+[1-9]\d*$/.test(address)||!cell||(!cell.f&&(cell.v==null||cell.v==='')))continue;
  const {r,c}=XLSX.utils.decode_cell(address);
  if(!result.has(r))result.set(r,[]);
  result.get(r).push({address,c,cell});
 }
 return [...result].sort(([a],[b])=>a-b).map(([r,entries])=>({r,entries:entries.sort((a,b)=>a.c-b.c)}));
}

// Only the explicit Elos interchange contract is eligible for direct import.
// Ordinary spreadsheets still use model extraction. No formulas, instructions,
// external links or auxiliary totals are executed as part of this parser.
export function readStructuredFeasibilityWorkbook(book){
 const names=new Map(book.SheetNames.map(name=>[fold(name),name]));
 if(!required.every(key=>names.has(key)))return null;
 const payload={study:{},reported:{},unit_types:[],construction_areas:[],observations:[],warnings:[]};
 const warn=message=>{if(!payload.warnings.includes(message))payload.warnings.push(message);};
 const observe=(label,value,source)=>{
  if(String(value).length>4000||String(label).length>300||String(source).length>300)throw Error(`Texto extenso demais em ${source}; divida a observação em linhas.`);
  payload.observations.push({label:String(label),value:String(value),source:String(source)});
 };
 const raw=(entry,source)=>{
  const cell=entry?.cell;
  if(!cell)return null;
  if(cell.t==='e'||cell.f&&(cell.v==null||cell.t==='z')){warn(`Célula ${source} sem resultado legível. O campo ficará em branco; recalcule e salve a planilha para preenchê-lo.`);return null;}
  if(cell.v==null||cell.v==='')return null;
  return cell.v instanceof Date?cell.v.toISOString().slice(0,10):cell.v;
 };
 const typed=(entry,key,type,source)=>{
  let value=raw(entry,source);
  if(value==null)return null;
  if(type==='number'||type==='integer'){
   if(typeof value==='string'){
    const text=value.trim().replace(/^R\$\s*/,'').replace(/\s*%$/,'');
    const valid=text.includes(',')?/^-?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(text):/^-?\d+(?:\.\d+)?$/.test(text)&&!/^\-?\d{1,3}\.\d{3}$/.test(text);
    if(!valid)throw Error(`Número ambíguo ou inválido em ${source}. Use uma célula numérica.`);
    value=Number(text.includes(',')?text.replace(/\./g,'').replace(',','.'):text);
   }else if(key.endsWith('_pct')&&/%/.test(String(entry.cell.z??'').replace(/"[^"]*"/g,'').replace(/\\./g,'')))value*=100;
   if(!Number.isFinite(value))throw Error(`Número inválido em ${source}.`);
  }else if(String(value).length>4000)throw Error(`Texto extenso demais em ${source}.`);
  return value;
 };
 try{
  if(new Set(book.SheetNames.map(fold)).size!==book.SheetNames.length)throw Error('Há abas com nomes duplicados. Identifique um único conjunto de dados do estudo.');
  for(const key of reserved){
   const name=names.get(key);if(!name)continue;
   const table=rows(book.Sheets[name]);if(!table.length)throw Error(`A aba ${name} está sem cabeçalho.`);
   const headers=new Map(table[0].entries.map(e=>[fold(e.cell.v),e.c]));
   if(headers.size!==table[0].entries.length)throw Error(`Cabeçalhos duplicados em ${name}.`);
   if(['study','reported'].includes(key)){
    if(!headers.has('campo elos os')||!headers.has('valor'))throw Error(`A aba ${name} precisa das colunas Campo Elos OS e Valor.`);
    const definitions=new Map((key==='study'?studyFields:reportedFields).map(([k,label,type])=>[k,{label,type}]));const seen=new Set();
    for(const row of table.slice(1)){
     const field=String(raw(row.entries.find(e=>e.c===headers.get('campo elos os')),name)??'').trim();
     if(!field)throw Error(`Linha ${row.r+1} de ${name} sem Campo Elos OS.`);
     if(seen.has(field))throw Error(`Campo duplicado em ${name}: ${field}. Escolha um valor antes de importar.`);seen.add(field);
     const cell=row.entries.find(e=>e.c===headers.get('valor'));
     const source=`${name}!${XLSX.utils.encode_cell({r:row.r,c:headers.get('valor')})}`;
     const extra=row.entries.filter(e=>e.c!==headers.get('valor')&&e.c!==headers.get('campo elos os')).map(e=>raw(e,`${name}!${e.address}`)).filter(v=>v!=null).join(' · ');
     if(definitions.has(field)){
      const def=definitions.get(field);payload[key][field]=typed(cell,field,def.type,source);
      observe(def.label,`${payload[key][field]??'Não informado'}${extra?' · '+extra:''}`,source);
     }else{observe(`Campo adicional: ${field}`,`${raw(cell,source)??'Não informado'}${extra?' · '+extra:''}`,source);warn(`O campo ${field} não tem correspondência no formulário e foi preservado em observações.`);}
    }
   }else if(['unit_types','construction_areas','observations'].includes(key)){
    const defs=key==='unit_types'?unitFields:key==='construction_areas'?areaFields:[['label','','text'],['value','','text'],['source','','text']];
    const mandatory=key==='observations'?['label','value','source']:['name',...defs.filter(([, ,type])=>type!=='text').map(([k])=>k)];
    if(!mandatory.every(k=>headers.has(k)))throw Error(`Cabeçalhos incompletos na aba ${name}. Confira as colunas do modelo Elos.`);
    if(table.length-1>150)throw Error(`A aba ${name} ultrapassa o limite de 150 linhas. Nenhuma linha foi importada parcialmente.`);
    for(const row of table.slice(1)){
     const record={};
     for(const [field,,type] of defs){const entry=row.entries.find(e=>e.c===headers.get(field));record[field]=typed(entry,field,type,`${name}!${entry?.address??`linha ${row.r+1}`}`);}
     if(key==='observations')observe(record.label??'',record.value??'',record.source??`${name}!${row.r+1}`);
     else{
      record.source=`${name}!${row.r+1}${record.source?' · '+record.source:''}`;
      if(record.source.length>4000)throw Error(`Referência extensa demais na linha ${row.r+1} de ${name}.`);
      payload[key].push(record);
      for(const [header,c] of headers)if(!defs.some(([k])=>k===header)){const entry=row.entries.find(e=>e.c===c);if(entry)observe(`${name} · ${record.name??row.r+1} · ${header}`,raw(entry,`${name}!${entry.address}`)??'Não informado',`${name}!${entry.address}`);}
     }
    }
   }else{
    if(headers.size!==1||!['pendencia / alerta','warnings','warning'].some(h=>headers.has(h)))throw Error('Confira o cabeçalho da aba warnings.');
    for(const row of table.slice(1)){if(row.entries.length!==1)throw Error(`Confira a linha ${row.r+1} da aba warnings.`);const entry=row.entries[0];warn(String(raw(entry,`${name}!${entry.address}`)??'Alerta sem texto legível.'));}
   }
  }
  // Preserve supporting tables as evidence, without counting their quantities,
  // barter units or costs a second time in the native study collections.
  for(const name of book.SheetNames.filter(name=>!reserved.includes(fold(name)))){
   const table=rows(book.Sheets[name]);let part='',chunk=1;
   for(const row of table){
    let line=row.entries.map(e=>`${e.address}=${JSON.stringify(raw(e,`${name}!${e.address}`))}${e.cell.f?` [fórmula salva: ${e.cell.f}]`:''}`).join(' | ')+'\n';
    while(line.length){const remaining=3800-part.length;part+=line.slice(0,remaining);line=line.slice(remaining);if(part.length===3800){observe(`Memória auxiliar · ${name} · ${chunk++}`,part,name);part='';}}
   }
   if(part)observe(`Memória auxiliar · ${name} · ${chunk}`,part,name);
  }
  if(payload.observations.length>150||payload.warnings.length>49)throw Error('O documento excede a capacidade de observações/alertas do estudo. Divida as memórias auxiliares; nenhum dado foi omitido silenciosamente.');
  if(payload.warnings.some(w=>w.length>1000))throw Error('Há um alerta com mais de 1.000 caracteres. Divida o texto em linhas.');
  warn('Planilha estruturada Elos lida diretamente. Valores, campos vazios e alertas preservados; memórias auxiliares não foram somadas novamente.');
  return {data:resolveFeasibilityImport(payload),error:null};
 }catch(error){return {data:null,error:error instanceof Error?error.message:'Confira a estrutura da planilha do estudo.'};}
}
