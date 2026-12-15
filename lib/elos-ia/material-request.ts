import type { ElosIaActionToolContext } from "./action-tools";
import { fetchAllRows } from "../supabase-pagination";
import { normalizeActionText as normalize } from "./action-utils.mjs";

const optional = { type: ["string", "null"] };
const fields = {
  material: { type: "string", description: "Descrição completa no singular. Preserve medidas, espessura, acabamento e marca. Use código somente quando fornecido pelo usuário." },
  quantidade: { type: ["number", "null"] },
  unidade: { ...optional, description: "Unidade solicitada, sem converter. Objetos contados, como cubetas, usam un." },
  servico: { ...optional, description: "Serviço ou grupo informado para este item. Se comum, use o campo geral." },
  observacoes: optional,
};
export const materialProperties = {
  obra: { ...optional, description: "Obra informada ou null para a ativa." },
  data_necessidade: { ...optional, description: "AAAA-MM-DD. Se não informada use null. O cartão permite completar a data." },
  servico: { ...optional, description: "Serviço, centro de custo ou grupo informado, por exemplo estrutura. Não invente." },
  observacoes: optional,
  itens: { type: "array", minItems: 1, maxItems: 100, items: { type: "object", properties: fields, required: Object.keys(fields), additionalProperties: false } },
};

type Input = { id: string; code: string; description: string; unit: string };
type Service = { id: string; code: string; description: string };
type BudgetRow = {
  service: Service | null;
  group: { name: string; code: string } | null;
  compositions: { lines: { input_id: string }[] }[];
};
const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";
const unitAliases: Record<string,string> = {
  unidade:"un", unidades:"un", und:"un", unid:"un", pecas:"un", peca:"un", pc:"un",
  chapas:"chapa", metros:"m", metro:"m", "metro cubico":"m³", "metros cubicos":"m³",
  "metro quadrado":"m²", "metros quadrados":"m²", m3:"m³", m2:"m²", sacos:"saco", litros:"l", litro:"l",
};
function unitKey(value: string) {
  const key = normalize(value.normalize("NFKC"));
  return Object.hasOwn(unitAliases, key) ? unitAliases[key] : key;
}
function terms(value: string) {
  return normalize(value.normalize("NFKC").replace(/(\d)[,.](\d)/g, "$1d$2").replace(/(\d)(mm|cm|m)\b/gi,"$1 $2"))
    .split(" ").filter(w => w && !["da","de","do","para","em"].includes(w)).map(w => w.length>3 ? w.replace(/s$/, "") : w);
}
// Direct submission is authorized by the current plain-text command alone.
// The model cannot grant this with a flag, a previous turn or an attachment.
export function directRequest(question:string,date:string,today:string,project:string,rows:{
  requested:string;description:string;code:string|null;unit:string;quantity:number;
  serviceId:string|null;suggested:boolean;scope:string;notes:string;
}[]) {
  if(!date || !rows.length || /[?]/.test(question))return false;
  const lines=question.trim().split(/[:\n;]+/).map(s=>s.trim()).filter(Boolean);
  const head=lines.shift()?.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase()??"";
  if(lines.length!==rows.length)return false;
  const command=/^(?:por favor,? )?(?:(?:faca|fazer|faz|criar|crie|abrir|abra|gere|gerar|registre|registrar|envie|enviar) (?:uma |a )?solicitacao de (?:material|materiais|insumos)|solicite|solicitar)\b/;
  if(!command.test(head))return false;
  const br=date.split("-").reverse().join("/");
  const day=date===today?"hoje":date===new Date(Date.parse(today)+86400000).toISOString().slice(0,10)?"amanha":"";
  const explicit=[br,date,day].find(v=>v && head.split(/\s+/).includes(v));
  if(!explicit)return false;
  let context=normalize(head.replace(command,"").replace(explicit,""));
  // Reject extra instructions, other projects and unmatched qualifiers.
  const scopes=new Set(rows.map(r=>normalize(r.scope)).filter(Boolean));
  if(scopes.size>1)return false;
  for(const scope of scopes){
    if(!(" "+context+" ").includes(" "+scope+" "))return false;
    context=context.replace(scope," ");
  }
  const remaining=normalize(context).split(" ").filter(w=>!["","a","o","para","na","no","da","do","de","obra","dia","em","entrega"].includes(w));
  if(remaining.length && !(" "+normalize(project)+" ").includes(" "+remaining.join(" ")+" "))return false;
  return rows.every((row,index)=>{
    if(!row.code || !row.serviceId || row.suggested || row.notes)return false;
    const match=lines[index].match(/^[-•]?\s*(\d+(?:,\d+)?)\s*([^\s]+)\s+(?:de\s+)?(.+)$/i);
    if(!match || Number(match[1].replace(",","."))!==row.quantity || unitKey(match[2])!==unitKey(row.unit))return false;
    const label=match[3].trim().toLowerCase();
    return label===row.code.toLowerCase() || label===row.description.toLowerCase();
  });
}
function matches(label: string, row: Service) {
  const words = terms(label), candidate = terms(row.description);
  return (clean(row.code).toLowerCase() === label.toLowerCase()) || (words.length>0 && words.every(w => candidate.includes(w)));
}
function unique<T extends {id:string}>(values:T[]) {
  return Array.from(new Map(values.map(v => [v.id,v])).values());
}
function resolveItem(raw:Record<string,unknown>, inputs:Input[], rows:BudgetRow[], common:string, allowNew:boolean) {
  const description=clean(raw.material), unit=unitKey(clean(raw.unidade)), quantity=raw.quantidade;
  if(!description || typeof quantity!=="number" || !Number.isFinite(quantity) || quantity<=0 || quantity>=1e12 || Number(quantity.toFixed(6))!==quantity)
    throw new Error(`Confira a descrição e a quantidade de ${description || "cada material"}.`);
  const candidates=inputs.filter(i=>matches(description,i));
  const compatible=candidates.filter(i=>!unit || unitKey(i.unit)===unit);
  const exact=compatible.filter(i=>i.code.toLowerCase()===description.toLowerCase() || i.description.toLowerCase()===description.toLowerCase());
  const options=exact.length ? exact : compatible;
  if(options.length>1) throw new Error(`Qual insumo usar para ${description}? ${options.slice(0,6).map(i=>i.code+" · "+i.description+" ("+i.unit+")").join(" / ")}`);
  const input=options[0];
  if(!input && (!unit || !allowNew || candidates.some(i=>i.code.toLowerCase()===description.toLowerCase()))) {
    throw new Error(`Sem correspondência para ${description} (${unit || "unidade a informar"}). ${!unit?"Informe a unidade.":!allowNew?"É preciso permissão para cadastrar o insumo.":"Confira o código e a unidade."}`);
  }
  const scope=clean(raw.servico)||common;
  const byGroup=scope ? rows.filter(r=>r.group && [r.group.code,r.group.name].some(v=>normalize(v)===normalize(scope))) : [];
  const byService=scope ? rows.filter(r=>r.service && [r.service.code,r.service.description].some(v=>normalize(v)===normalize(scope))) : [];
  const eligible=!scope ? rows : byService.length ? byService : byGroup.length ? byGroup : rows.filter(r=>r.service && matches(scope,r.service));
  const linked=input ? eligible.filter(r=>[r.compositions].flat().some(c=>c?.lines?.some(l=>l.input_id===input.id))) : [];
  const services=unique((linked.length ? linked : eligible).flatMap(r=>r.service?[r.service]:[]));
  if(!services.length) throw new Error(`Não encontrei serviço ativo para ${scope || description} no orçamento base. Informe o serviço ou código.`);
  const service=services.length===1 && (scope||linked.length) ? services[0] : null;
  return { description:input?.description??description, requested:description, inputId:input?.id??null, code:input?.code??null,
    quantity, unit:input?.unit??unit, notes:clean(raw.observacoes), scope, service, services };
}

export async function prepareMaterialRequest(ctx:ElosIaActionToolContext, args:Record<string,unknown>) {
  const requested=normalize(args.obra);
  const projects=ctx.projects.filter(p=>requested ? [p.code,p.name,[p.code,p.name].join(" ")].some(v=>normalize(v)===requested) : p.id===ctx.activeProjectId);
  if(requested && !projects.length) projects.push(...ctx.projects.filter(p=>(" "+normalize(p.name)+" ").includes(" "+requested+" ")));
  if(projects.length!==1) throw new Error("Informe o nome completo de uma única obra ou selecione a obra no cabeçalho.");
  const project=projects[0];
  if(ctx.activeProjectId && project.id!==ctx.activeProjectId) throw new Error("A obra informada difere da obra ativa. Selecione a obra correta antes de solicitar.");
  if(!Array.isArray(args.itens)||!args.itens.length||args.itens.length>100) throw new Error("Informe de 1 a 100 materiais na solicitação.");
  const date=clean(args.data_necessidade);
  if(date && (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date || date<ctx.today))
    throw new Error("Informe uma data de necessidade válida, a partir de hoje.");
  const {supabase,companyId}=ctx;
  const budget=await supabase.from("engineering_budgets").select("id,code").eq("company_id",companyId).eq("project_id",project.id)
    .eq("is_base",true).eq("status","approved").maybeSingle();
  if(budget.error||!budget.data) throw new Error("Não foi possível identificar um único orçamento base aprovado para esta obra.");
  const budgetId=budget.data.id;
  const [catalog,budgetItems]=await Promise.all([
    fetchAllRows<Input>(async (from,to)=>await supabase.from("engineering_inputs").select("id,code,description,unit")
      .eq("company_id",companyId).eq("status","active").in("category",["material","equipment","freight","other"]).order("id").range(from,to)),
    fetchAllRows<BudgetRow>(async (from,to)=>{
      const result=await supabase.from("engineering_budget_items")
        .select("service:engineering_services!inner(id,code,description),group:engineering_budget_groups(name,code),compositions:engineering_budget_item_compositions(lines:engineering_budget_item_composition_items(input_id))")
        .eq("company_id",companyId).eq("project_id",project.id).eq("budget_id",budgetId).eq("status","active")
        .eq("service.company_id",companyId).eq("service.status","active").eq("compositions.status","active").eq("compositions.lines.status","active")
        .order("id").range(from,to);
      return {data:result.data as unknown as BudgetRow[],error:result.error};
    }),
  ]);
  if(catalog.error||budgetItems.error) throw new Error("Falha ao conferir insumos e serviços do orçamento. Nenhum material foi solicitado.");
  const issues:string[]=[];
  const items=args.itens.flatMap(raw=>{
    try{return [resolveItem(raw,catalog.data,budgetItems.data,clean(args.servico),ctx.can("inputs.manage"))];}
    catch(error){issues.push(error instanceof Error?error.message:"Confira os itens.");return [];}
  });
  if(issues.length) return {erro:issues.join("\n"),instrucao:"Pergunte apenas pelas pendências e preserve todos os itens na próxima mensagem. Não faça uma solicitação parcial."};
  const centers=unique(items.flatMap(i=>i.services)).sort((a,b)=>a.code.localeCompare(b.code));
  const lines=items.map(({services,service,...item})=>{
    const related=unique(items.flatMap(i=>i.scope===item.scope && i.service && services.some(s=>s.id===i.service?.id)?[i.service]:[]));
    const suggested=service??(item.scope && related.length===1?related[0]:null);
    return {...item,serviceId:suggested?.id??null,suggested:!service && Boolean(suggested),choices:services.map(s=>s.id)};
  });
  const preview={kind:"execution_material_request",project:project.name,budgetId,budgetCode:budget.data.code,neededDate:date||null,
    notes:clean(args.observacoes),items:lines,centers};
  const direct=ctx.activeProjectId===project.id && !ctx.attachmentNames.length && !preview.notes &&
    directRequest(ctx.materialCommand??"",date,ctx.today,project.name,lines);
  const result=await supabase.from("ai_action_proposals").insert({
    company_id:companyId,project_id:project.id,turn_id:ctx.turnId,created_by:ctx.userId,persona:ctx.persona,
    action_type:preview.kind,required_permission:"execution.material_requests.manage",title:"Solicitação de materiais · "+project.name,
    summary:lines.length+(lines.length===1?" item · ":" itens · ")+budget.data.code,payload:preview,preview,
  }).select("id").single();
  if(result.error||!result.data)throw new Error("Não foi possível salvar a prévia da solicitação. Nenhum item foi lançado.");
  if(direct) {
    const submitted=await supabase.rpc("ai_submit_material_request",{p_proposal:result.data.id,p_company:companyId,p_project:project.id,
      p_review:{neededDate:date,services:lines.map(i=>i.serviceId),createInputs:false,automatic:true}});
    if(!submitted.error && submitted.data?.number)return {solicitacao_criada:true,numero:submitted.data.number,obra:project.name,
      instrucao:"Informe o número da solicitação enviada para aprovação. Não houve aprovação nem compra."};
    return {erro:submitted.error?.message||"Confira o estado da solicitação no cartão antes de repetir o envio."};
  }
  return {acao_preparada:true,action_id:result.data.id,obra:project.name,novos_insumos:lines.filter(i=>!i.inputId).map(i=>i.description),
    data_pendente:!date,servico_pendente:lines.some(i=>!i.serviceId||i.suggested),
    instrucao:"Solicitação pronta no cartão do chat. Informe o que precisa ser conferido no cartão antes de enviar para aprovação. Ainda não foi registrada."};
}
