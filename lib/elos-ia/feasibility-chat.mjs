import {studyFields,reportedFields,resolveFeasibilityImport,feasibilityImportWarnings} from './feasibility-import.mjs';
import {emptyUsage,addUsage,extractFunctionCalls} from './agent-loop.mjs';

export const FEASIBILITY_TOOL = 'preparar_estudo_viabilidade';
export const FEASIBILITY_TIMEOUT_MS = 210_000;
const clean = v=>String(v??'').replace(/[\r\n]+/g,' ').replace(/[\[\]<>*_`]/g,'').trim().slice(0,160);

export function isFeasibilityChecklistQuestion(question, hasContext=false) {
 const q=String(question??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const explicitlyStudy=/\b(estudo|viabilidade|cartao|rascunho)\b/.test(q);
 const followup=hasContext&&!/\b(pagar|receber|bolet\w*|obra|estoque|contrat\w*|saldo|caixa|cronograma)\b/.test(q)&&
  (/\b(dados|campos|preench\w*|complet\w*|coloc\w*|pendenc\w*)\b/.test(q)||/^(e |o que |oq )?falta[?!.\s]*$/.test(q));
 return /\b(falt\w*|pendenc\w*|incomplet\w*|preench\w*|complet\w*)\b/.test(q)
   && (explicitlyStudy||followup)
   && !/\b(import\w*|lanc\w*|cadastr\w*|grave|salve|alter\w*)\b/.test(q);
}

// Follow-ups that need the original file must not silently create a study from chat text.
export function isFeasibilityDocumentFollowup(question, hasContext=false) {
 const q=String(question??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const study=/\b(estudo|viabilidade|pdf|documento|arquivo|paginas?)\b/.test(q);
 const action=/\b(import\w*|reimport\w*|lanc\w*|relei\w*|leia|ler|extra\w*|reproces\w*|revis\w*|complet\w*)\b/.test(q);
 return hasContext&&study&&action&&(!isFeasibilityChecklistQuestion(question,true)||/\b(leia|ler|relei\w*|extra\w*|paginas?|pdf|documento|arquivo)\b/.test(q));
}

export function feasibilityChecklist(input) {
 const p=resolveFeasibilityImport(input);
 const fields=studyFields.filter(([key])=>key!=='notes'&&p.study[key]==null).map(([,label])=>label);
 const totals=reportedFields.filter(([key])=>p.reported[key]==null).map(([,label])=>label);
 const units=p.unit_types.flatMap((row,i)=>{
  const missing=[];
  if(!row.name)missing.push('nome');
  if(!(row.quantity>0))missing.push('quantidade');
  if(!(row.private_area_m2>0))missing.push('área privativa');
  if(!(row.sale_price_m2>0))missing.push('preço de venda por unidade ou m²');
  if(row.barter_units==null)missing.push('unidades de permuta');
  return missing.length?[`- ${clean(row.name)||'Tipologia '+(i+1)}: ${missing.join(', ')}.`]:[];
 });
 const areas=p.construction_areas.flatMap((row,i)=>{
  const missing=[];
  if(!row.name)missing.push('nome');
  if(row.area_m2==null)missing.push('área construída');
  if(row.cost_m2==null)missing.push('custo total ou por m²');
  return missing.length?[`- ${clean(row.name)||'Área '+(i+1)}: ${missing.join(', ')}.`]:[];
 });
 const lines=[`O estudo contém **${p.unit_types.length} tipologias e ${p.construction_areas.length} áreas de construção**.`,
  '**Premissas ainda não informadas (confirme se são aplicáveis):**',fields.length?fields.join('; ')+'.':'Nenhuma.',
  '**Totais declarados no documento:**',totals.length?'Não informados: '+totals.join('; ')+'.':'Todos preenchidos.',
  '**Tipologias:**',...(!p.unit_types.length?['- Nenhuma tipologia estruturada.']:units.length?units.slice(0,40):['- Nenhuma pendência de preenchimento.']),
  '**Áreas de construção:**',...(!p.construction_areas.length?['- Nenhuma área estruturada.']:areas.length?areas.slice(0,40):['- Nenhuma pendência de preenchimento.'])];
 if(units.length>40||areas.length>40)lines.push('As demais linhas estão disponíveis na página do estudo.');
 const warnings=feasibilityImportWarnings(p).slice(0,12).map(clean).filter(Boolean);
 if(warnings.length)lines.push('**Avisos para conferência:**',...warnings.map(w=>'- '+w));
 lines.push('Campos em branco não são valores zero. Nenhuma alteração foi lançada por esta consulta.');
 return lines.join('\n\n');
}

// Exactly one extraction call; persist only a completed, valid tool request.
// A second model answer is not required to display the saved action.
export async function extractFeasibilityOnce(callModel, runTool) {
 const usage=emptyUsage(),toolTrace=[];
 try {
  usage.modelCalls=1;
  const response=await callModel();
  addUsage(usage,response?.usage);
  if(response?.status==='incomplete')throw new Error('A leitura ficou incompleta. Tente novamente com o documento; nenhum estudo foi preparado.');
  if(response?.status!=='completed'||response.error)throw Error('Não foi possível concluir a leitura do documento.');
  const calls=extractFunctionCalls(response);
  if(calls.length!==1||calls[0].name!==FEASIBILITY_TOOL)throw Error('O modelo não retornou uma preparação válida do estudo.');
  const args=typeof calls[0].arguments==='string'?JSON.parse(calls[0].arguments):calls[0].arguments;
  if(!args||typeof args!=='object'||Array.isArray(args)||!args.study||!args.reported||!Array.isArray(args.unit_types)||!Array.isArray(args.construction_areas))throw Error('O modelo não retornou dados estruturados válidos.');
  const started=Date.now();
  const result=await runTool(FEASIBILITY_TOOL,args);
  const ok=result?.acao_preparada===true;
  toolTrace.push({name:FEASIBILITY_TOOL,args,ok,ms:Date.now()-started});
  if(!ok)throw Error(typeof result?.erro==='string'?result.erro:'Não foi possível preparar o estudo.');
  return {text:'**Estudo preparado para revisão.** Os dados lidos foram preservados no rascunho. Confira as pendências abaixo antes de confirmar o lançamento.\n\n'+feasibilityChecklist(args),status:'ok',usage,toolTrace};
 }catch(error){
  const err=error instanceof Error?error:new Error('Falha na leitura do documento.');
  err.usage=usage;err.toolTrace=toolTrace;throw err;
 }
}
