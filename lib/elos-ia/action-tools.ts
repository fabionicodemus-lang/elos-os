import { materialProperties, prepareMaterialRequest } from "./material-request";
import {saleActionProperties,prepareSale} from './sale-action-tool';
import {budgetActionProperties,prepareBudget} from './budget-action-tool';
import { feasibilityActionProperties, prepareFeasibility } from "./feasibility-action-tool";
import type { ElosIaPersonaKey } from "./personas";
import type { ElosIaToolContext } from "./tools";
import { allocateSharedAmount, buildMeasurementPreview, matchUniqueCandidate } from "./action-utils.mjs";

export type ElosIaActionToolName = "preparar_solicitacao_materiais" | "preparar_cotacao_fornecedor" | "preparar_medicao_contrato" | "preparar_estudo_viabilidade" | "preparar_venda" | "preparar_orcamento_obra";
export type ElosIaActionToolContext = ElosIaToolContext & {
  materialCommand?:string;
  userId:string;
  turnId:string;
  persona:ElosIaPersonaKey;
  attachmentNames:string[];
};

type ToolArgs=Record<string,unknown>;
type ToolResult=Record<string,unknown>;
type ActionDefinition={
  name:ElosIaActionToolName;
  label:string;
  description:string;
  permissions:string[];
  properties:Record<string,Record<string,unknown>>;
  run:(context:ElosIaActionToolContext,args:ToolArgs)=>Promise<ToolResult>;
};

class ActionToolError extends Error {}

function text(value:unknown){return typeof value==="string"?value.trim():"";}
function nullableText(value:unknown){const valueText=text(value);return valueText||null;}
function num(value:unknown,fallback=0){const parsed=Number(value??fallback);return Number.isFinite(parsed)?parsed:fallback;}
function nullableInt(value:unknown){if(value==null||value==="")return null;const parsed=Number(value);return Number.isInteger(parsed)?parsed:null;}
function date(value:unknown){const raw=text(value);return /^\d{4}-\d{2}-\d{2}$/.test(raw)?raw:null;}

function projectLabel(project:{code:string|null;name:string}){return [project.code,project.name].filter(Boolean).join(" · ");}
function resolveProject(context:ElosIaActionToolContext,raw:unknown){
  const requested=text(raw);
  if(!requested){
    const active=context.projects.find((project)=>project.id===context.activeProjectId);
    if(active)return active;
    if(context.projects.length===1)return context.projects[0];
    throw new ActionToolError("Selecione uma obra no cabeçalho ou informe o nome da obra para preparar o lançamento.");
  }
  const matched=matchUniqueCandidate(requested,context.projects,(project)=>[project.code,project.name,projectLabel(project)]);
  if(!matched.match)throw new ActionToolError(matched.reason==="ambiguous"?`Mais de uma obra combina com "${requested}".`:`Não encontrei a obra "${requested}".`);
  return matched.match;
}

function resolveSourceFile(context:ElosIaActionToolContext,raw:unknown){
  const requested=text(raw);
  if(!requested)return context.attachmentNames.length===1?context.attachmentNames[0]:null;
  const match=matchUniqueCandidate(requested,context.attachmentNames,(name)=>[name]);
  if(!match.match)throw new ActionToolError(`Não encontrei o arquivo "${requested}" entre os anexos desta pergunta.`);
  return match.match;
}

async function createProposal(context:ElosIaActionToolContext,input:{
  projectId:string;actionType:"procurement_supplier_offer"|"execution_contract_measurement";title:string;summary:string;payload:Record<string,unknown>;preview:Record<string,unknown>;sourceFile:string|null;
}){
  const insert=await context.supabase.from("ai_action_proposals").insert({
    company_id:context.companyId,project_id:input.projectId,turn_id:context.turnId,persona:context.persona,
    action_type:input.actionType,required_permission:"pending-trigger",title:input.title,summary:input.summary,
    payload:input.payload,preview:input.preview,created_by:context.userId,
  }).select("id,status,required_permission,title,summary,preview,created_at,expires_at").single();
  if(insert.error||!insert.data)throw new ActionToolError(insert.error?.message||"Não foi possível preparar a ação para revisão.");
  let attachmentWarning:string|null=null;
  if(input.sourceFile){
    const linked=await context.supabase.rpc("ai_link_action_attachment",{p_turn_id:context.turnId,p_proposal_id:insert.data.id,p_file_name:input.sourceFile});
    if(linked.error)attachmentWarning="O lançamento foi preparado, mas o arquivo-fonte não pôde ser vinculado ao cartão de revisão.";
  }
  return {...insert.data,attachmentWarning};
}

function strictObject(properties:Record<string,Record<string,unknown>>){return {type:"object",additionalProperties:false,properties,required:Object.keys(properties)};}
const nullableString={type:["string","null"]};
const nullableNumber={type:["number","null"]};
const nullableInteger={type:["integer","null"]};

const QUOTE_ITEM_SCHEMA=strictObject({
  item:{type:"string",description:"Código ou descrição do item exatamente como aparece na proposta do fornecedor."},
  quantidade:{type:["number","null"],description:"Quantidade ofertada no documento; null se ausente, nunca copie a quantidade solicitada."},
  preco_unitario:{type:["number","null"],description:"Preço unitário bruto do item; null se ausente."},
  desconto_percentual:{type:["number","null"],description:"Desconto percentual do item; null quando não informado."},
  imposto_percentual:{type:["number","null"],description:"Imposto acrescido ao item; null quando não informado."},
  marca:{type:["string","null"]},fabricante:{type:["string","null"]},
  prazo_entrega_dias:{type:["integer","null"]},
  atende_especificacao:{type:["boolean","null"],description:"Use true somente quando o documento comprovar aderência técnica; false quando divergir e null quando não for possível confirmar."},
  observacoes_tecnicas:{type:["string","null"]},
});

const MEASUREMENT_ITEM_SCHEMA=strictObject({
  servico:{type:"string",description:"Código ou descrição do serviço medido."},
  local:{type:["string","null"],description:"Pavimento/local quando necessário para diferenciar itens iguais."},
  quantidade:{type:["number","null"],description:"Quantidade executada nesta medição, não o acumulado; null se ausente."},
  observacoes:{type:["string","null"]},
});

type QuoteRow={id:string;quotation_number:string;title:string;status:string;award_mode:string};
type QuoteSupplier={supplier_id:string;supplier_name:string;status:string};
type QuoteItem={id:string;input_code:string;input_name:string;unit_snapshot:string;quantity_to_quote:number};
type ContractRow={id:string;contract_number:string;title:string;supplier_id:string;status:string;start_date:string;end_date:string;current_value:number;measured_value:number;retention_percent:number;guarantee_percent:number};
type ContractItem={id:string;service_code:string;service_name:string;location_name:string|null;unit_snapshot:string;contracted_quantity:number;measured_quantity:number;unit_price:number};

async function prepareSupplierQuote(context:ElosIaActionToolContext,args:ToolArgs):Promise<ToolResult>{
  const project=resolveProject(context,args.obra);
  const quotesResult=await context.supabase.from('procurement_material_quotations').select('id,quotation_number,title,status,award_mode').eq('company_id',context.companyId).eq('project_id',project.id).eq('status','collecting').order('created_at',{ascending:false});
  if(quotesResult.error)throw new ActionToolError(quotesResult.error.message);
  const quotes=(quotesResult.data??[]) as QuoteRow[],requested=text(args.cotacao);
  const quote=!requested&&quotes.length===1?quotes[0]:matchUniqueCandidate(requested,quotes,row=>[row.quotation_number,row.title]).match;
  const [suppliersResult,itemsResult]=quote?await Promise.all([
    context.supabase.from('procurement_material_quotation_suppliers').select('supplier_id,supplier_name,status').eq('company_id',context.companyId).eq('project_id',project.id).eq('quotation_id',quote.id),
    context.supabase.from('procurement_material_quotation_items').select('id,input_code,input_name,unit_snapshot,quantity_to_quote').eq('company_id',context.companyId).eq('project_id',project.id).eq('quotation_id',quote.id).order('sort_order'),
  ]):[{data:[],error:null},{data:[],error:null}];
  if(suppliersResult.error||itemsResult.error)throw new ActionToolError(suppliersResult.error?.message||itemsResult.error?.message);
  const suppliers=(suppliersResult.data??[]) as QuoteSupplier[],quoteItems=(itemsResult.data??[]) as QuoteItem[];
  // No unnamed supplier is inferred merely because only one was invited.
  const supplier=matchUniqueCandidate(text(args.fornecedor),suppliers,row=>[row.supplier_name]).match;
  const extracted=Array.isArray(args.itens)?args.itens as Array<Record<string,unknown>>:[];
  if(!extracted.length||extracted.length>1000)throw new ActionToolError('Informe de 1 a 1.000 itens da proposta.');
  const nullableNumeric=(v:unknown)=>v==null||v===''?null:num(v);
  const rows=extracted.map(raw=>({
    quotation_item_id:matchUniqueCandidate(text(raw.item),quoteItems,row=>[row.input_code,row.input_name,`${row.input_code} ${row.input_name}`]).match?.id??'',
    item_name:text(raw.item),quantity_offered:nullableNumeric(raw.quantidade),unit_price:nullableNumeric(raw.preco_unitario),
    discount_percent:nullableNumeric(raw.desconto_percentual),tax_percent:nullableNumeric(raw.imposto_percentual),
    brand:nullableText(raw.marca),manufacturer:nullableText(raw.fabricante),delivery_days:nullableInt(raw.prazo_entrega_dias),
    meets_specification:raw.atende_especificacao===true,technical_notes:nullableText(raw.observacoes_tecnicas),
  }));
  const weights=rows.map(r=>Math.max(0,Number(r.quantity_offered)*Number(r.unit_price)*(1-Number(r.discount_percent)/100)*(1+Number(r.tax_percent)/100)));
  const freight=allocateSharedAmount(Math.max(0,num(args.frete_total)),weights),other=allocateSharedAmount(Math.max(0,num(args.outros_custos_total)),weights);
  const items=rows.map((r,i)=>({...r,freight_amount:freight[i],other_cost_amount:other[i]}));
  const warnings:string[]=[];
  if(!quote)warnings.push('Selecione a cotação que receberá esta proposta.');
  if(!supplier)warnings.push('Selecione o fornecedor convidado correspondente ao documento.');
  if(items.some(r=>!r.quotation_item_id||r.quantity_offered==null||r.unit_price==null))warnings.push('Complete os vínculos, quantidades e preços pendentes no formulário.');
  if(num(args.frete_total)||num(args.outros_custos_total))warnings.push('Frete e outros custos foram rateados entre os itens; confira a distribuição.');
  const sourceFile=resolveSourceFile(context,args.arquivo_origem);
  const payload={quotationId:quote?.id??null,supplierId:supplier?.supplier_id??null,supplierName:text(args.fornecedor),quotationName:requested,
    proposalNumber:nullableText(args.numero_proposta),proposalDate:date(args.data_proposta),validityDate:date(args.validade),paymentTerms:nullableText(args.condicao_pagamento),deliveryDays:nullableInt(args.prazo_entrega_dias),freightTerms:nullableText(args.condicao_frete),warrantyTerms:nullableText(args.garantia),notes:nullableText(args.observacoes),items};
  const total=weights.reduce((sum,v)=>sum+v,0)+num(args.frete_total)+num(args.outros_custos_total);
  const preview={kind:'procurement_supplier_offer',project:{id:project.id,label:projectLabel(project)},quotation:{id:quote?.id,number:quote?.quotation_number,title:quote?.title??requested},supplier:{id:supplier?.supplier_id,name:supplier?.supplier_name??text(args.fornecedor)},sourceFile,warnings,total,
    items:items.map((r,i)=>({id:i,name:r.item_name,quantity:r.quantity_offered,unitPrice:r.unit_price,freight:r.freight_amount,otherCost:r.other_cost_amount,total:r.quantity_offered==null||r.unit_price==null?null:weights[i]+r.freight_amount+r.other_cost_amount}))};
  const proposal=await createProposal(context,{projectId:project.id,actionType:'procurement_supplier_offer',title:`Proposta · ${text(args.fornecedor)||'Conferir fornecedor'}`,summary:`${items.length} itens extraídos para revisar na cotação.`,payload,preview,sourceFile});
  return {acao_preparada:true,action_id:proposal.id,avisos:[...warnings,...(proposal.attachmentWarning?[proposal.attachmentWarning]:[])],instrucao:'O formulário normal da proposta será aberto preenchido. Resolva vínculos e campos ausentes ali. Nenhuma proposta foi gravada na cotação nem compra aprovada.'};
}

async function prepareContractMeasurement(context:ElosIaActionToolContext,args:ToolArgs):Promise<ToolResult>{
 const project=resolveProject(context,args.obra);
 const contractsResult=await context.supabase.from("execution_service_contracts").select("id,contract_number,title,supplier_id,status,start_date,end_date,current_value,measured_value,retention_percent,guarantee_percent").eq("company_id",context.companyId).eq("project_id",project.id).in("status",["active","suspended"]).order("contract_number");
 if(contractsResult.error)throw new ActionToolError(contractsResult.error.message);
 const contracts=(contractsResult.data??[]) as ContractRow[],requested=text(args.contrato);
 const contract=!requested&&contracts.length===1?contracts[0]:matchUniqueCandidate(requested,contracts,row=>[row.contract_number,row.title,`${row.contract_number} ${row.title}`]).match;
 const warnings:string[]=[];
 if(!contract)warnings.push(`Selecione o contrato correspondente a ${requested||'este documento'}.`);
 const periodStart=date(args.inicio_periodo),periodEnd=date(args.fim_periodo);
 if(!periodStart||!periodEnd)warnings.push('Complete o período da medição.');
 const itemsResult=contract?await context.supabase.from("execution_service_contract_items").select("id,service_code,service_name,location_name,unit_snapshot,contracted_quantity,measured_quantity,unit_price").eq("company_id",context.companyId).eq("project_id",project.id).eq("contract_id",contract.id).order("sort_order"):{data:[],error:null};
 if(itemsResult.error)throw new ActionToolError(itemsResult.error.message);
 const contractItems=(itemsResult.data??[]) as ContractItem[],extracted=Array.isArray(args.itens)?args.itens as Array<Record<string,unknown>>:[];
 const allExtractedItems=extracted.map(raw=>({service:text(raw.servico),location:text(raw.local),current_quantity:raw.quantidade==null?null:num(raw.quantidade),notes:nullableText(raw.observacoes)}));
 const selected:Array<ContractItem&{current_quantity:number;notes:string|null}>=[],unmappedItems:typeof allExtractedItems=[];const seen=new Set<string>();
 for(const raw of allExtractedItems){
  const key=raw.location?`${raw.service} ${raw.location}`:raw.service;
  const found=matchUniqueCandidate(key,contractItems,row=>raw.location?[`${row.service_code} ${row.location_name??''}`,`${row.service_name} ${row.location_name??''}`,`${row.service_code} ${row.service_name} ${row.location_name??''}`]:[row.service_code,row.service_name,`${row.service_code} ${row.service_name}`]).match;
  if(!found||seen.has(found.id)||raw.current_quantity==null||raw.current_quantity<=0){unmappedItems.push(raw);continue;}
  seen.add(found.id);selected.push({...found,current_quantity:raw.current_quantity,notes:raw.notes});
 }
 if(unmappedItems.length)warnings.push(`${unmappedItems.length} serviço(s) precisam ser vinculados ou conferidos no formulário.`);
 const tax=num(args.retencao_impostos),advance=num(args.desconto_adiantamento),other=num(args.outros_descontos);
 const calculated=buildMeasurementPreview({contract:contract??{current_value:0,measured_value:0,retention_percent:0,guarantee_percent:0},items:selected,taxWithholding:tax,advanceDeduction:advance,otherDiscount:other});
 const sourceFile=resolveSourceFile(context,args.arquivo_origem);
 const payload={contractId:contract?.id??null,periodStart,periodEnd,taxWithholding:tax,advanceDeduction:advance,otherDiscount:other,notes:nullableText(args.observacoes),contractorNotes:nullableText(args.observacoes_empreiteiro),items:selected.map(item=>({contract_item_id:item.id,current_quantity:item.current_quantity,notes:item.notes})),allExtractedItems,unmappedItems,overContractConfirmed:false};
 const preview={kind:'execution_contract_measurement',project:{id:project.id,label:projectLabel(project)},contract:{id:contract?.id,number:contract?.contract_number??requested,title:contract?.title??'Conferir contrato'},sourceFile,periodStart,periodEnd,items:calculated.rows.map(r=>({id:r.id,code:r.service_code,name:r.service_name,previousQuantity:r.previousQuantity,currentQuantity:r.currentQuantity,accumulatedQuantity:r.accumulatedQuantity,contractedQuantity:r.contractedQuantity,currentAmount:r.currentAmount,unit:r.unit_snapshot})),gross:calculated.gross,net:calculated.net,warnings};
 const proposal=await createProposal(context,{projectId:project.id,actionType:'execution_contract_measurement',title:`Medição · ${contract?.contract_number??requested??project.name}`,summary:`${extracted.length} serviços extraídos. Revise o período, vínculo e quantidades no formulário.`,payload,preview,sourceFile});
 return {acao_preparada:true,action_id:proposal.id,pagina_revisao:`/execucao/medicoes-contratos?proposta_ia=${proposal.id}`,avisos:warnings,instrucao:'O formulário normal de medição será aberto com os dados extraídos. Campos ausentes e serviços sem vínculo devem ser completados ali, antes de salvar. Nenhuma medição foi lançada ou aprovada.'};
}

const ACTIONS:ActionDefinition[]=[
  {
    name:"preparar_solicitacao_materiais",label:"Solicitação de materiais",
    permissions:["execution.material_requests.manage","inputs.view","budgets.view","services.view"],
    description:"Cria a prévia da solicitação de materiais de obra no chat. Use para solicitar insumos, mesmo sem data. Envie todos os materiais juntos, preservando especificações e unidades. Não use para consultar solicitações, cotar, comprar ou aprovar.",
    properties:materialProperties,run:prepareMaterialRequest,
  },
 {name:'preparar_orcamento_obra',label:'Preparar orçamento de obra',permissions:['budgets.manage'],description:'Extrai orçamento executivo/analítico de obra em planilha, PDF, foto ou texto e preenche a criação normal de revisão do orçamento para conferência. Preserve todos os grupos, itens, quantidades, custos unitários MAT/MO/equipamentos/outros, BDI, totais e fontes. Não use para estudo de viabilidade nem proposta de fornecedor. Não aprova nem substitui orçamento base.',properties:budgetActionProperties,run:prepareBudget},
 {name:"preparar_venda",label:"Preparar venda",permissions:["sales.manage","receivables.manage"],description:"Extrai contrato de venda e abre o formulário normal de Nova venda para revisão humana. Preencha compradores, todas as unidades, condições, correção, juros e cada parcela. Não grava a venda nem emite boletos. Dados ausentes ficam null. Use quando pedirem importar/cadastrar contrato de venda.",properties:saleActionProperties,run:prepareSale},
  {name:"preparar_estudo_viabilidade",label:"Preparar estudo de viabilidade",permissions:["commercial.incorporation.manage"],description:"Lê estudo de viabilidade anexado ou descrito e prepara uma página editável para confirmação humana. Use sempre que pedirem importar/lançar viabilidade. Não exige baseline aprovado, orçamento, preços ou unidades cadastradas. Extraia fatos do documento; campos ausentes ficam null, divergências viram avisos. Não aprova o estudo, não cria empreendimento nem substitui baseline.",properties:feasibilityActionProperties,run:prepareFeasibility},
  {
    name:"preparar_cotacao_fornecedor",label:"Preparar proposta de fornecedor",permissions:["procurement.quotations.manage"],
    description:"Prepara, mas NÃO lança ainda, uma proposta de fornecedor dentro de uma cotação de materiais em coleta. Use quando o usuário enviar orçamento em PDF, foto, planilha ou texto. Faça um chamado por fornecedor. Nunca invente item, preço, quantidade, condição ou fornecedor; use null quando um campo opcional não estiver no documento.",
    properties:{
      obra:{...nullableString,description:"Nome/código da obra; null usa a obra ativa."},cotacao:{...nullableString,description:"Número ou título da cotação; null se não identificado; a escolha pode ser feita no formulário."},fornecedor:{...nullableString,description:"Fornecedor identificado no documento; null se não identificado no documento."},arquivo_origem:{...nullableString,description:"Nome exato do PDF/foto/planilha usado para esta proposta; null se a origem for somente texto."},
      numero_proposta:{...nullableString},data_proposta:{...nullableString,description:"AAAA-MM-DD ou null."},validade:{...nullableString,description:"AAAA-MM-DD ou null."},condicao_pagamento:{...nullableString},prazo_entrega_dias:{...nullableInteger},condicao_frete:{...nullableString},garantia:{...nullableString},observacoes:{...nullableString},frete_total:{...nullableNumber,description:"Frete total do documento; será rateado entre itens. null se não informado/embutido."},outros_custos_total:{...nullableNumber},itens:{type:"array",items:QUOTE_ITEM_SCHEMA,minItems:1},
    },run:prepareSupplierQuote,
  },
  {
    name:"preparar_medicao_contrato",label:"Preparar medição de contrato",permissions:["execution.measurements.manage"],
    description:"Prepara, mas NÃO lança/submete/aprova ainda, uma medição de contrato de serviço a partir de planilha, PDF, foto ou texto. Quantidades são sempre desta medição, não acumuladas. Nunca confirme automaticamente estouro do contrato.",
    properties:{
      obra:{...nullableString,description:"Nome/código da obra; null usa a obra ativa."},contrato:{...nullableString,description:"Número ou título do contrato; null apenas se houver um único contrato ativo/suspenso."},arquivo_origem:{...nullableString,description:"Nome exato do arquivo usado; null se a origem for somente texto."},inicio_periodo:{type:["string","null"],description:"Data inicial AAAA-MM-DD."},fim_periodo:{type:["string","null"],description:"Data final AAAA-MM-DD."},retencao_impostos:{...nullableNumber,description:"Valor monetário de retenção tributária adicional; null se não informado."},desconto_adiantamento:{...nullableNumber},outros_descontos:{...nullableNumber},observacoes:{...nullableString},observacoes_empreiteiro:{...nullableString},itens:{type:"array",items:MEASUREMENT_ITEM_SCHEMA,minItems:1},
    },run:prepareContractMeasurement,
  },
];
const BY_NAME=new Map(ACTIONS.map((tool)=>[tool.name,tool]));

export function elosIaActionToolsForPersona(persona:ElosIaPersonaKey):ElosIaActionToolName[]{
  if(persona==="clientes")return [];
  if(persona==="financeiro")return ["preparar_cotacao_fornecedor","preparar_estudo_viabilidade","preparar_venda","preparar_orcamento_obra"];
  return ["preparar_solicitacao_materiais","preparar_cotacao_fornecedor","preparar_medicao_contrato","preparar_estudo_viabilidade","preparar_venda","preparar_orcamento_obra"];
}
export function elosIaActionToolLabel(name:string){return BY_NAME.get(name as ElosIaActionToolName)?.label??name;}
export function elosIaActionToolPermissions(name:ElosIaActionToolName){return BY_NAME.get(name)?.permissions??[];}
export function isElosIaActionTool(name:string):name is ElosIaActionToolName{return BY_NAME.has(name as ElosIaActionToolName);}
export function elosIaActionToolSchemas(names:ElosIaActionToolName[]){
  return names.map((name)=>BY_NAME.get(name)).filter((tool):tool is ActionDefinition=>Boolean(tool)).map((tool)=>({
    type:"function" as const,name:tool.name,description:tool.description,strict:true,
    parameters:{type:"object",additionalProperties:false,properties:tool.properties,required:Object.keys(tool.properties)},
  }));
}
export async function runElosIaActionTool(context:ElosIaActionToolContext,allowed:ElosIaActionToolName[],name:string,args:ToolArgs):Promise<ToolResult>{
  const tool=BY_NAME.get(name as ElosIaActionToolName);
  if(!tool||!allowed.includes(tool.name))return {erro:`A ação "${name}" não está disponível para esta persona.`};
  const missing=tool.permissions.filter((permission)=>!context.can(permission));
  if(missing.length)return {erro:`Seu papel não possui permissão para preparar esta ação (${missing.join(", ")}).`};
  try{return await tool.run(context,args);}catch(error){return {erro:error instanceof Error?error.message:"Não foi possível preparar a ação."};}
}
