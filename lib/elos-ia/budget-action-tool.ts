import {normalizeBudgetDraft,budgetDraftIssues} from './budget-draft.mjs';
import {matchUniqueCandidate} from './action-utils.mjs';
import type {ElosIaActionToolContext} from './action-tools';
const s={type:['string','null']},n={type:['number','null']};
const object=(properties:Record<string,unknown>)=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)});
export const budgetActionProperties={
 obra:{...s,description:'Nome/código da obra; null usa a obra ativa.'},arquivo_origem:{...s,description:'Nome exato do arquivo anexado.'},
 code:s,name:s,version:s,reference_date:{...s,description:'Data-base AAAA-MM-DD; null se ausente.'},area_m2:n,bdi_percentage:n,notes:s,
 groups:{type:'array',items:object({code:{type:'string'},name:{type:'string'},parent_code:s,notes:s})},
 items:{type:'array',minItems:1,maxItems:2000,description:'Todos os serviços/itens do orçamento, sem duplicar subtotais dos grupos. Preserve as casas decimais. Null quando ausente. Não converta custo total em custo unitário sem evidência.',items:object({
 code:s,description:{type:'string'},unit:s,group_code:s,quantity:n,material_unit_cost:n,labor_unit_cost:n,equipment_unit_cost:n,other_unit_cost:n,
 unit_price:{...n,description:'Custo unitário total do serviço. Se não houver divisão MAT/MO, mantenha essa divisão null.'},document_total:n,notes:s,source:{...s,description:'Aba/célula ou página de origem; só informe se conhecida.'},
 })},
};
export async function prepareBudget(context:ElosIaActionToolContext,args:Record<string,unknown>){
 const requested=typeof args.obra==='string'?args.obra.trim():'';
 const project=requested?matchUniqueCandidate(requested,context.projects,p=>[p.code,p.name]).match:context.projects.find(p=>p.id===context.activeProjectId)??(context.projects.length===1?context.projects[0]:null);
 if(!project)throw Error('Informe a obra do orçamento.');
 const data=normalizeBudgetDraft(args);
 if(!data.items.length||data.items.length>2000)throw Error('O orçamento deve conter de 1 a 2.000 itens; divida documentos maiores por etapa.');
 const source=typeof args.arquivo_origem==='string'?args.arquivo_origem:context.attachmentNames.length===1?context.attachmentNames[0]:null;
 if(source&&!context.attachmentNames.includes(source))throw Error('Arquivo de origem não encontrado nesta mensagem.');
 const issues=budgetDraftIssues(data);const warnings=[...issues.errors,...issues.warnings];
 const inserted=await context.supabase.from('ai_action_proposals').insert({company_id:context.companyId,project_id:project.id,turn_id:context.turnId,persona:context.persona,action_type:'engineering_budget_create',required_permission:'pending-trigger',title:`Orçamento de obra · ${data.name||project.name}`,summary:`${data.items.length} itens para revisar na criação do orçamento.`,payload:data,preview:{kind:'engineering_budget_create',sourceFile:source,project:{id:project.id,label:project.name},warnings,itemCount:data.items.length},created_by:context.userId}).select('id').single();
 if(inserted.error||!inserted.data)throw Error(inserted.error?.message||'Não foi possível preparar o orçamento.');
 if(source){const linked=await context.supabase.rpc('ai_link_action_attachment',{p_turn_id:context.turnId,p_proposal_id:inserted.data.id,p_file_name:source});if(linked.error)warnings.push('Não foi possível vincular o arquivo de origem.');}
 return {acao_preparada:true,action_id:inserted.data.id,avisos:warnings,instrucao:'O formulário normal de criação do orçamento será aberto preenchido. O usuário confere, corrige e salva a revisão em rascunho. Nenhum orçamento base foi alterado.'};
}
