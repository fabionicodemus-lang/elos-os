import { REPORT_TOOL, reportToolSchemas, reportInstructions, generateFinancialReport } from "./report-tool";
import { isFinancialReportRequest, type ReportCard } from "@/lib/reports/catalog.mjs";
// Elos IA — orquestração de uma pergunta (somente servidor).
import { isFeasibilityImportRequest } from "./feasibility-import.mjs";
import {structuredFeasibilityTarget} from './feasibility-structured-workbook.mjs';
import { prepareStructuredFeasibility, extractFeasibilityOnce, feasibilityChecklist, isFeasibilityChecklistQuestion, isFeasibilityDocumentFollowup, FEASIBILITY_TOOL, FEASIBILITY_TIMEOUT_MS, FEASIBILITY_EXTRACTION_INSTRUCTIONS } from "./feasibility-chat.mjs";
import { isFeasibilitySpreadsheet, readFeasibilityWorkbook, enrichFeasibilityFromWorkbook, MAX_FEASIBILITY_WORKBOOK_CHARS, type FeasibilityWorkbook } from "./feasibility-workbook.mjs";
import { resolveActiveWorkspace } from "@/lib/workspace";
import { runAgentTurn, trimHistory, emptyUsage, type AgentUsage, type AgentToolTrace } from "./agent-loop.mjs";
import { getRoutedElosIaConfig, type ElosIaConfig } from "./config";
import { selectModelProfile } from "./model-routing.mjs";
import { createOpenAiResponse, friendlyOpenAiError } from "./openai";
import { buildElosIaInstructions, getElosIaPersona, type ElosIaPersonaKey } from "./personas";
import { elosIaToolLabel, elosIaToolSchemas, runElosIaTool, type ElosIaProject, type ElosIaToolContext } from "./tools";
import { checkElosIaQuota, estimateElosIaUsageCost, loadElosIaUsage, quotaView, recordElosIaUsage, type ElosIaQuotaView } from "./usage";
import { copyFeasibilitySource, elosIaAttachmentContent, parseElosIaAttachments, registerElosIaAttachments, ELOS_IA_ATTACHMENT_BUCKET } from "./attachments";
import { elosIaActionToolLabel, elosIaActionToolSchemas, elosIaActionToolsForPersona, isElosIaActionTool, runElosIaActionTool, type ElosIaActionToolContext } from "./action-tools";
import { elosIaFinanceToolLabel, elosIaFinanceToolSchemas, elosIaFinanceToolsForPersona, isElosIaFinanceTool, runElosIaFinanceTool } from "./finance-tools";
import { elosIaFinanceActionToolLabel, elosIaFinanceActionToolSchemas, elosIaFinanceActionToolsForPersona, isElosIaFinanceActionTool, runElosIaFinanceActionTool } from "./finance-action-tools";
import {scheduleToolsForPersona,scheduleActionToolSchemas,isScheduleActionTool,scheduleActionToolLabel,runScheduleActionTool,type ScheduleActionContext} from "./schedule-action-tools";
import { elosIaWorksiteToolLabel, elosIaWorksiteToolSchemas, elosIaWorksiteToolsForPersona, isElosIaWorksiteTool, runElosIaWorksiteTool } from "./worksite-tools";
import { elosIaCommercialToolLabel, elosIaCommercialToolSchemas, elosIaCommercialToolsForPersona, isElosIaCommercialTool, runElosIaCommercialTool } from "./commercial-tools";
import { buildElosIaVisuals, type ElosIaVisual, type ElosIaToolObservation } from "./visuals.mjs";

type Workspace = Awaited<ReturnType<typeof resolveActiveWorkspace>>;
const ANSWER_DEADLINE_MS = 55_000;
const HARD_DEADLINE_MS = 100_000;

export type ElosIaAccess = { workspace: Workspace; privileged: boolean; can: (permission: string) => boolean; allowed: boolean };
export type ElosIaActionView = {
  id:string; actionType:string; title:string; summary:string|null; preview:Record<string,unknown>; status:string;
  requiredPermission:string; canExecute:boolean; createdAt:string; expiresAt:string;
};
export type ElosIaAnswer =
  | { ok:true; text:string; persona:ElosIaPersonaKey; consultas:Array<{nome:string;ok:boolean}>; quota:ElosIaQuotaView; actions:ElosIaActionView[]; visuals:ElosIaVisual[]; reports?:ReportCard[] }
  | { ok:false; status:number; error:string; quota?:ElosIaQuotaView };

export function elosIaToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export async function resolveElosIaAccess(): Promise<ElosIaAccess> {
  const workspace = await resolveActiveWorkspace();
  const privileged = workspace.roleKey === "owner" || workspace.roleKey === "admin";
  const granted = new Set<string>();
  if (!privileged && workspace.role.id) {
    const { data, error } = await workspace.supabase.from("role_permissions").select("permission_key").eq("role_id", workspace.role.id).eq("allowed", true);
    if (error) console.error("[elos-ia] Falha ao ler permissões do papel:", error.message);
    for (const row of (data ?? []) as { permission_key: string }[]) granted.add(row.permission_key);
  }
  const can = (permission: string) => {
    if (privileged || granted.has(permission)) return true;
    if (!permission.endsWith(".view")) return false;
    const base = permission.slice(0, -5);
    if (granted.has(`${base}.manage`)) return true;
    if (base.startsWith("execution.") && granted.has(`${base}.approve`)) return true;
    return base === "execution.measurements" && granted.has(`${base}.finance`);
  };
  return { workspace, privileged, can, allowed: privileged || can("ai.assistant.use") };
}

export async function loadElosIaProjects(workspace: Workspace): Promise<ElosIaProject[]> {
  const { data, error } = await workspace.supabase.from("projects").select("id, name, code, city, status").eq("company_id", workspace.companyId).neq("status", "archived").order("name");
  if (error) console.error("[elos-ia] Falha ao listar obras:", error.message);
  return (data ?? []) as ElosIaProject[];
}

function finalText(text: string, status: "ok" | "incomplete" | "empty") {
  if (status === "incomplete") return text ? `${text}\n\n*(Resposta cortada pelo limite de tokens desta pergunta.)*` : "A resposta foi interrompida pelo limite de tokens desta pergunta. Tente uma pergunta mais específica.";
  if (!text) return "Não consegui montar uma resposta com os dados consultados. Tente reformular a pergunta.";
  return text;
}
function toolLabel(name:string){
  if(name===REPORT_TOOL)return "Relatório financeiro em PDF";
  if(isElosIaCommercialTool(name))return elosIaCommercialToolLabel(name);
  if(isScheduleActionTool(name))return scheduleActionToolLabel(name);
  if(isElosIaFinanceActionTool(name))return elosIaFinanceActionToolLabel(name);
  if(isElosIaActionTool(name))return elosIaActionToolLabel(name);
  if(isElosIaFinanceTool(name))return elosIaFinanceToolLabel(name);
  if(isElosIaWorksiteTool(name))return elosIaWorksiteToolLabel(name);
  return elosIaToolLabel(name as never);
}

async function loadTurnActions(access:ElosIaAccess,turnId:string):Promise<ElosIaActionView[]> {
  const { workspace }=access;
  const query=await workspace.supabase.from("ai_action_proposals")
    .select("id,action_type,title,summary,preview,status,required_permission,created_at,expires_at,result")
    .eq("company_id",workspace.companyId).eq("turn_id",turnId).order("created_at");
  if(query.error){console.error("[elos-ia] Falha ao ler ações preparadas:",query.error.message);return [];}
  return (query.data??[]).map((row)=>({
    id:row.id,actionType:row.action_type,title:row.title,summary:row.summary,preview:row.action_type==="execution_material_request" && row.result?{...row.preview,number:row.result.number}:(row.preview??{}) as Record<string,unknown>,status:row.status,
    requiredPermission:row.required_permission,canExecute:access.can(row.required_permission),createdAt:row.created_at,expiresAt:row.expires_at,
  }));
}

export async function answerElosIaQuestion(input: { persona: unknown; question: unknown; routingQuestion?:unknown; history: unknown; attachments?:unknown; feasibilityProposalId?:unknown }): Promise<ElosIaAnswer> {
  const startedAt = Date.now();
  const access = await resolveElosIaAccess();
  const { workspace } = access;
  if (!access.allowed) return { ok:false,status:403,error:"Você não tem permissão para usar o Elos IA. Peça o acesso ao administrador da empresa." };
  const persona=getElosIaPersona(input.persona);
  if(!persona)return {ok:false,status:400,error:"Persona inválida."};
  const question=typeof input.question==="string"?input.question.trim():"";
  if(!question)return {ok:false,status:400,error:"Escreva uma pergunta."};
  let attachmentInputs;
  try{attachmentInputs=parseElosIaAttachments(input.attachments);}catch(error){return {ok:false,status:400,error:error instanceof Error?error.message:"Revise os anexos."};}
  const proposalId=typeof input.feasibilityProposalId==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.feasibilityProposalId)?input.feasibilityProposalId:null;
  const reread=!attachmentInputs.length&&isFeasibilityDocumentFollowup(input.routingQuestion??question,Boolean(proposalId));
  const profile=selectModelProfile(input.routingQuestion??question,attachmentInputs.length>0||reread,input.history);
  const config:ElosIaConfig=getRoutedElosIaConfig(profile);
  if(question.length>config.maxQuestionChars)return {ok:false,status:400,error:`A pergunta passou de ${config.maxQuestionChars} caracteres. Resuma e envie de novo.`};

  let usageSnapshot;
  try{usageSnapshot=await loadElosIaUsage(workspace.companyId,workspace.userId);}catch(error){console.error("[elos-ia]",error);return {ok:false,status:503,error:"Não foi possível conferir a cota do Elos IA agora. Tente novamente em instantes."};}
  if(!attachmentInputs.length&&!reread&&isFeasibilityChecklistQuestion(input.routingQuestion??question,Boolean(proposalId))){
    if(!access.can("commercial.incorporation.view"))return {ok:false,status:403,error:"Você não tem permissão para consultar estudos de viabilidade."};
    const reply=(text:string,actions:ElosIaActionView[]=[]):ElosIaAnswer=>({ok:true,text,persona:persona.key,consultas:[{nome:"Estudo de viabilidade salvo",ok:actions.length>0}],quota:quotaView(config,usageSnapshot),actions,visuals:[]});
    if(!workspace.projectId)return reply("Selecione o empreendimento do estudo para consultar as pendências.");
    let query=workspace.supabase.from("ai_action_proposals").select("id,action_type,title,summary,payload,preview,status,required_permission,created_at,expires_at")
      .eq("company_id",workspace.companyId).eq("project_id",workspace.projectId).eq("created_by",workspace.userId)
      .eq("action_type","commercial_feasibility_import").in("status",["pending_review","executed"]);
    if(proposalId)query=query.eq("id",proposalId);
    const {data,error}=await query.order("created_at",{ascending:false}).limit(proposalId?1:2);
    if(error)return {ok:false,status:503,error:"Não foi possível consultar o estudo salvo. Tente novamente."};
    if(!data?.length)return reply("Não localizei uma preparação sua para o empreendimento selecionado. Abra o estudo em Ações pendentes ou envie o documento.");
    if(!proposalId&&data.length>1)return reply("Há mais de um estudo preparado para este empreendimento. Abra a conversa em que o cartão do estudo aparece ou selecione o estudo na lista de ações.");
    const row=data[0];
    let payload=row.payload;
    if(row.status==="executed"){
      const saved=await workspace.supabase.from("commercial_feasibility_imports").select("reviewed_payload").eq("company_id",workspace.companyId).eq("project_id",workspace.projectId).eq("proposal_id",row.id).maybeSingle();
      if(saved.error||!saved.data)return {ok:false,status:503,error:"Não foi possível ler a última revisão salva do estudo."};
      payload=saved.data.reviewed_payload;
    }
    try{
      return reply((row.status==="executed"?"**Pendências da última revisão salva do estudo:**":"**Pendências da preparação salva do estudo:**")+"\n\n"+feasibilityChecklist(payload),[{
        id:row.id,actionType:row.action_type,title:row.title,summary:row.summary,preview:row.preview??{},status:row.status,
        requiredPermission:row.required_permission,canExecute:access.can(row.required_permission)&&row.status==="pending_review"&&new Date(row.expires_at)>new Date(),createdAt:row.created_at,expiresAt:row.expires_at,
      }]);
    }catch{return {ok:false,status:422,error:"O estudo salvo contém dados que precisam de conferência na página de revisão."};}
  }
  const quota=checkElosIaQuota(config,usageSnapshot);

  const [projects, profileResult] = await Promise.all([
    loadElosIaProjects(workspace),
    workspace.supabase.from("profiles").select("full_name").eq("id",workspace.userId).maybeSingle(),
  ]);
  const activeProject=projects.find((project)=>project.id===workspace.projectId)??null;
  const today=elosIaToday();
  const turnId=crypto.randomUUID();
  let registeredAttachments=[] as Awaited<ReturnType<typeof registerElosIaAttachments>>;
  try{
    if(reread){
      if(!access.can('commercial.incorporation.manage')||!elosIaActionToolsForPersona(persona.key).includes(FEASIBILITY_TOOL))return {ok:false,status:403,error:'Você não tem permissão para preparar estudos de viabilidade.'};
      if(!activeProject||!proposalId)return {ok:false,status:400,error:'Selecione o empreendimento e o estudo original ou anexe o PDF novamente.'};
      attachmentInputs=await copyFeasibilitySource({supabase:workspace.supabase,companyId:workspace.companyId,projectId:activeProject.id,userId:workspace.userId,proposalId,turnId});
    }
    registeredAttachments=await registerElosIaAttachments({supabase:workspace.supabase,companyId:workspace.companyId,projectId:activeProject?.id??null,userId:workspace.userId,turnId,attachments:attachmentInputs});
  }catch(error){console.error("[elos-ia] Falha nos anexos",error);return {ok:false,status:400,error:error instanceof Error?error.message:"Não foi possível preparar os anexos."};}

  const toolContext:ElosIaToolContext={supabase:workspace.supabase,companyId:workspace.companyId,activeProjectId:activeProject?.id??null,projects,today,can:access.can,cache:new Map()};
  const actionContext:ElosIaActionToolContext={...toolContext,userId:workspace.userId,turnId,persona:persona.key,attachmentNames:registeredAttachments.map((file)=>file.fileName)};
  const baseInstructions=buildElosIaInstructions(persona,{today,companyName:workspace.company.name,activeProjectLabel:activeProject?[activeProject.code,activeProject.name].filter(Boolean).join(" · "):null,projectCount:projects.length,userName:profileResult.data?.full_name?.trim()||workspace.email.split("@")[0]||"Usuário",roleName:workspace.role.name??workspace.roleKey});
  const reportsEnabled=persona.key==="diretoria"||persona.key==="financeiro";
  const instructions=baseInstructions+(reportsEnabled?"\n"+reportInstructions:"");
  const reports:ReportCard[]=[];
  const actionTools=elosIaActionToolsForPersona(persona.key);
  const scheduleTools=scheduleToolsForPersona(persona.key);
  const financeTools=elosIaFinanceToolsForPersona(persona.key);
  const financeActionTools=elosIaFinanceActionToolsForPersona(persona.key);
  const worksiteTools=elosIaWorksiteToolsForPersona(persona.key);
  const commercialTools=elosIaCommercialToolsForPersona(persona.key);
  let tools=[...reportToolSchemas(reportsEnabled),...scheduleActionToolSchemas(scheduleTools),...elosIaToolSchemas(persona.tools),...elosIaWorksiteToolSchemas(worksiteTools),...elosIaFinanceToolSchemas(financeTools),...elosIaActionToolSchemas(actionTools),...elosIaFinanceActionToolSchemas(financeActionTools),...elosIaCommercialToolSchemas(commercialTools)];
  const routingQuestion=input.routingQuestion??question;
  let feasibilityRequest=reread||isFeasibilityImportRequest(routingQuestion,actionContext.attachmentNames,question);
  const workbooks=new Map<string,FeasibilityWorkbook>();
  if(feasibilityRequest||registeredAttachments.some(file=>isFeasibilitySpreadsheet(file.fileName))){
    try{
      for(const file of registeredAttachments.filter(file=>isFeasibilitySpreadsheet(file.fileName))){
        const downloaded=await workspace.supabase.storage.from(ELOS_IA_ATTACHMENT_BUCKET).download(file.path);
        if(downloaded.error||!downloaded.data)throw new Error('Não foi possível baixar a planilha de origem.');
        const workbook=readFeasibilityWorkbook(new Uint8Array(await downloaded.data.arrayBuffer()),file.fileName);
        workbooks.set(file.id,workbook);
      }
      feasibilityRequest=feasibilityRequest||isFeasibilityImportRequest(routingQuestion,actionContext.attachmentNames,question,[...workbooks.values()].some(book=>book.looksLikeStudy));
    }catch(error){
      console.error('[elos-ia] Falha na leitura da planilha',error);
      return {ok:false,status:400,error:'Não foi possível ler a planilha completa. Salve o documento em formato Excel (.xlsx) e envie novamente; nenhum estudo foi criado.'};
    }
  }
  if(feasibilityRequest&&(!actionTools.includes(FEASIBILITY_TOOL)||!access.can("commercial.incorporation.manage")))return {ok:false,status:403,error:"Você não tem permissão para preparar estudos de viabilidade."};
  if(feasibilityRequest) {
    tools=tools.filter(tool=>tool.name==="preparar_estudo_viabilidade");
    if([...workbooks.values()].some(book=>!book.cellCount||book.tooLarge)||[...workbooks.values()].reduce((n,book)=>n+book.text.length,0)>MAX_FEASIBILITY_WORKBOOK_CHARS)return {ok:false,status:400,error:'A planilha está vazia ou contém dados demais para uma análise integral em uma única importação. Envie uma cópia somente com as abas relevantes ao estudo (sem alterar o conteúdo delas). Nenhum estudo parcial foi criado.'};
  }
  if(!feasibilityRequest&&([...workbooks.values()].some(book=>!book.cellCount||book.tooLarge)||[...workbooks.values()].reduce((n,book)=>n+book.text.length,0)>MAX_FEASIBILITY_WORKBOOK_CHARS))return {ok:false,status:400,error:'A planilha está vazia ou supera o limite de leitura integral. Envie as abas relevantes ao cadastro. Nenhum cadastro foi criado.'};
  // A single explicit Elos template is deterministic. Mixed documents still
  // need extraction so no attachment or scenario is silently ignored.
  const structured=feasibilityRequest&&registeredAttachments.length===1&&workbooks.size===1&&![...workbooks.values()][0].multipleScenarios?[...workbooks.values()][0].structuredStudy:null;
  if(structured?.error)return {ok:false,status:422,error:`Confira a planilha estruturada: ${structured.error} Nenhum estudo foi criado.`,quota:quotaView(config,usageSnapshot)};
  const structuredStudy=structured?.data?.study as Record<string,unknown>|undefined;
  const structuredTarget=structured?.data?structuredFeasibilityTarget(routingQuestion,structuredStudy?.name,projects,activeProject?.id??null):null;
  const structuredArgs=structured?.data&&structuredTarget?{...structured.data,...structuredTarget,arquivo_origem:registeredAttachments[0].fileName}:null;
  if(!structuredArgs){
    if(!config.apiKey)return {ok:false,status:503,error:"O Elos IA ainda não foi ativado: falta configurar a chave da OpenAI no servidor."};
    if(!quota.allowed)return {ok:false,status:429,error:quota.message,quota:quotaView(config,usageSnapshot)};
  }
  const spreadsheetTexts=new Map([...workbooks].map(([id,book])=>[id,book.text]));
  const userContent=elosIaAttachmentContent(question,registeredAttachments,spreadsheetTexts);

  const observations: ElosIaToolObservation[] = [];
  let nextSequence = 0;
  let materialAttempted=false;
  const runObservedTool = async (name: string, args: Record<string, unknown>) => {
    // Sequence is assigned before await: runAgentTurn executes each round in parallel.
    const sequence = nextSequence++;
    if(name==="preparar_solicitacao_materiais"){
      if(materialAttempted)return {erro:"Use a primeira resposta e aguarde o usuário. Não tente outra lista neste turno."};
      materialAttempted=true;
    }
    const result = await (
      name===REPORT_TOOL ? (reportsEnabled?generateFinancialReport({...toolContext,userId:workspace.userId,companyName:workspace.company.name},args,reports):Promise.resolve({erro:"Relatórios financeiros não disponíveis neste perfil."}))
      : isScheduleActionTool(name) ? runScheduleActionTool(actionContext as ScheduleActionContext,scheduleTools,name,args)
      : isElosIaFinanceActionTool(name) ? runElosIaFinanceActionTool(actionContext,financeActionTools,name,args)
      : isElosIaActionTool(name) ? runElosIaActionTool(actionContext,actionTools,name,args)
      : isElosIaFinanceTool(name) ? runElosIaFinanceTool(toolContext,financeTools,name,args)
      : isElosIaWorksiteTool(name) ? runElosIaWorksiteTool(toolContext,worksiteTools,name,args)
      : isElosIaCommercialTool(name) ? runElosIaCommercialTool(toolContext,commercialTools,name,args)
      : runElosIaTool(toolContext,persona.tools,name,args)
    );
    observations.push({ sequence, name, args, result });
    return result;
  };

  const record=async(status:"ok"|"incomplete"|"empty"|"error",usage:AgentUsage,trace:AgentToolTrace[])=>{
    const estimatedCostUsd=estimateElosIaUsageCost(config,usage);
    await recordElosIaUsage({companyId:workspace.companyId,projectId:activeProject?.id??null,userId:workspace.userId,persona:persona.key,model:config.model,status,usage,estimatedCostUsd,toolsUsed:trace.map((item)=>item.name),durationMs:Date.now()-startedAt});
    return estimatedCostUsd;
  };

  function materialAnswer(actions:ElosIaActionView[]){
    const request=actions.find(a=>a.actionType==="execution_material_request");
    if(!request)return null;
    if(request.status==="executed"&&request.preview.number)return `Solicitação **${request.preview.number}** criada e enviada para aprovação.`;
    const items=Array.isArray(request.preview.items)?request.preview.items:[];
    const count=items.filter(item=>!item.inputId).length;
    const notices=["Preparei a prévia da solicitação."];
    if(count)notices.push(count===1?"Um insumo precisa de cadastro.":`${count} insumos precisam de cadastro.`);
    if(!request.preview.neededDate)notices.push("Informe a data de necessidade no cartão.");
    if(items.some(item=>item.suggested||!item.serviceId))notices.push("Confira o serviço de cada item.");
    notices.push(count?"O botão confirma os novos cadastros e envia a solicitação para aprovação.":"Clique em **Enviar para aprovação** para criar a solicitação.");
    return notices.join(" ");
  }
  let firstModelCall=true;
  const requestText=String(routingQuestion).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
  const forceMaterials=actionTools.includes("preparar_solicitacao_materiais")
    && /^(?:(?:por favor|quero|preciso|pode|vamos|me)\s+)*(?:fazer|faca|faz|criar|crie|cria|abrir|abra|abre|montar|monte|lancar|lance|gerar|gere|preparar|prepare|registrar|registre)\s+(?:(?:uma|a|nova)\s+)*solicitacao (?:de )?(?:materia(?:l|is)|insumos?)\b/.test(requestText)
    && /\d/.test(requestText);
  const forceReport=reportsEnabled&&isFinancialReportRequest(input.routingQuestion??question,input.history);
  try{
    const result=structuredArgs?await prepareStructuredFeasibility(structuredArgs,runObservedTool):feasibilityRequest?await extractFeasibilityOnce(
      ()=>createOpenAiResponse({config,instructions:instructions+"\n"+FEASIBILITY_EXTRACTION_INSTRUCTIONS,input:[{role:"user",content:userContent}],tools,toolChoice:{type:"function",name:FEASIBILITY_TOOL},timeoutMs:startedAt+FEASIBILITY_TIMEOUT_MS-Date.now(),requestTimeoutMs:FEASIBILITY_TIMEOUT_MS}),
      runObservedTool,
      args=>{
        const workbook=typeof args.arquivo_origem==='string'?[...workbooks.values()].find(book=>book.fileName===args.arquivo_origem):registeredAttachments.length===1?[...workbooks.values()][0]:undefined;
        return workbook?enrichFeasibilityFromWorkbook(args,workbook):args;
      }
    ):await runAgentTurn({
      callModel:({input:items,toolChoice})=>{
        const forcedTool=forceMaterials?"preparar_solicitacao_materiais":forceReport?REPORT_TOOL:null;
        const choice=firstModelCall&&forcedTool&&toolChoice!=="none"?{type:"function" as const,name:forcedTool}:toolChoice; firstModelCall=false;
        return createOpenAiResponse({config,instructions,input:items,tools,toolChoice:choice,timeoutMs:startedAt+HARD_DEADLINE_MS-Date.now()});
      },
      runTool:runObservedTool,
      history:trimHistory(input.history),question,userContent,maxRounds:config.maxRounds,turnTokenBudget:config.turnTokenBudget,deadlineAt:startedAt+ANSWER_DEADLINE_MS,
    });
    const estimatedCostUsd=await record(result.status,result.usage,result.toolTrace);
    const actions=await loadTurnActions(access,turnId);
    const visuals=buildElosIaVisuals({
      question,
      // A successful query can still be rejected by the loop's turn-data budget.
      // Do not display charts for denied, failed or rejected tool output.
      observations:observations.filter((observation)=>{
        const trace=result.toolTrace[observation.sequence];
        return trace?.ok && trace.name===observation.name;
      }),
      today,
      generatedAt:new Date(startedAt).toISOString(),
    });
    return {ok:true,text:materialAnswer(actions)??finalText(result.text,result.status),persona:persona.key,consultas:result.toolTrace.map((item)=>({nome:toolLabel(item.name),ok:item.ok})),quota:quotaView(config,usageSnapshot,result.usage.totalTokens,estimatedCostUsd),actions,visuals,reports};
  }catch(error){
    const partial=error as {usage?:AgentUsage;toolTrace?:AgentToolTrace[]};
    const usage=partial.usage??emptyUsage();
    console.error("[elos-ia] Falha ao responder:",error);
    const estimatedCostUsd=await record("error",usage,partial.toolTrace??[]);
    if(materialAttempted){
      const actions=await loadTurnActions(access,turnId),text=materialAnswer(actions);
      if(text)return {ok:true,text,persona:persona.key,consultas:[{nome:"Solicitação de materiais",ok:true}],quota:quotaView(config,usageSnapshot,usage.totalTokens,estimatedCostUsd),actions,visuals:[]};
    }
    if(reports.length)return {ok:true,text:"O relatório foi gerado com os dados do sistema. Abra o PDF para conferir os indicadores, o detalhamento e os avisos de cobertura.",persona:persona.key,consultas:[{nome:"Relatório financeiro em PDF",ok:true}],quota:quotaView(config,usageSnapshot,usage.totalTokens,estimatedCostUsd),actions:[],visuals:[],reports};
    // If the study was already saved, retain its card even when a later step fails.
    if(feasibilityRequest){
      const actions=await loadTurnActions(access,turnId);
      if(actions.length)return {ok:true,text:"O estudo foi preparado e salvo para revisão. Abra o cartão para conferir os dados.",persona:persona.key,consultas:[{nome:toolLabel(FEASIBILITY_TOOL),ok:true}],quota:quotaView(config,usageSnapshot,usage.totalTokens,estimatedCostUsd),actions,visuals:[]};
    }
    return {ok:false,status:502,error:friendlyOpenAiError(error,feasibilityRequest),quota:quotaView(config,usageSnapshot,usage.totalTokens,estimatedCostUsd)};
  }
}
