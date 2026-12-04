import type {ElosIaActionToolContext} from './action-tools';
import {matchUniqueCandidate} from './action-utils.mjs';
import {normalizeSaleDraft,exactUniqueFact,expandInstallmentSeries} from './sale-draft.mjs';
import {fetchAllRows} from '@/lib/supabase-pagination';
const object=(properties:Record<string,unknown>)=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)});
const str={type:['string','null']},num={type:['number','null']};
export const saleActionProperties={
 obra:{...str,description:'Empreendimento do contrato. null usa a obra selecionada.'},arquivo_origem:{...str,description:'Nome exato do anexo.'},
 number:{...str,description:'Número da venda, somente se informado.'},contract_number:str,sale_date:{...str,description:'AAAA-MM-DD. null se ausente.'},total_amount:num,commission_pct:num,broker_name:str,notes:{...str,description:'Preserve cláusulas, ressalvas e condições sem campo específico.'},
 buyers:{type:'array',maxItems:20,items:object({name:str,tax_id:str,person_type:{type:['string','null'],enum:['PF','PJ','OTHER',null]},email:str,phone:str,address:str,city:str,state:str,role:{type:['string','null'],enum:['buyer','co_buyer','spouse','guarantor','assignee','representative','other',null]},ownership_percent:num}),description:'Todos os compradores e intervenientes. Primeiro é o comprador principal/responsável pelas parcelas, somente quando identificado. Se ambíguo, registre aviso.'},
 units:{type:'array',maxItems:30,items:object({code:str,allocated_amount:num}),description:'Todas as unidades do contrato. Principal primeiro. Não divida valores entre unidades sem evidência.'},
 installments:{type:'array',maxItems:600,items:object({description:str,category:{type:['string','null'],enum:['entry','monthly','reinforcement','keys','post_keys','other',null]},due_date:{...str,description:'Vencimento AAAA-MM-DD. null se não informado.'},amount:num,interest_rate_monthly:num,notes:str}),description:'Uma linha para CADA parcela, incluindo entrada, reforços e chaves. Expanda séries somente se quantidade, valor e regra dos vencimentos estiverem explícitos. Preserve pendências; nunca marque pagamento por existir parcela no contrato.'},
 installment_series:{type:'array',maxItems:30,items:object({description:str,category:{type:['string','null'],enum:['entry','monthly','reinforcement','keys','post_keys','other',null]},count:num,interval_months:num,first_due_date:{...str,description:'AAAA-MM-DD.'},amount:{...num,description:'Valor de CADA parcela, não o total da série.'},interest_rate_monthly:num,notes:str}),description:'Use para séries explícitas (ex.: 60 mensais e reforços anuais). Não repita estas parcelas em installments. O sistema expande datas com ajuste para o último dia do mês.'},
 adjustment:object({mode:{type:['string','null'],enum:['none','phased',null],description:'none SOMENTE se o contrato declarar ausência de correção. phased se há índice. null quando não identificado.'},base_month:{...str,description:'AAAA-MM-01 da base contratual; null se ausente.'},keys_month:{...str,description:'AAAA-MM-01 das chaves; null se ausente.'},pre_index:str,post_index:str,pre_interval:num,post_interval:num,pre_lag:num,post_lag:num,start_month:num,limit_rule:{type:['string','null'],enum:['current_month','due_month',null]},reason:{...str,description:'Transcrição resumida das condições de correção, juros e referência da página.'}}),
 warnings:{type:'array',items:{type:'string'},description:'Ausências, ambiguidades e divergências, sem bloquear a preparação do formulário.'},
};
export async function prepareSale(context:ElosIaActionToolContext,args:Record<string,unknown>){
 const requested=String(args.obra??'');
 const project=requested?matchUniqueCandidate(requested,context.projects,p=>[p.name,p.code]).match:context.projects.find(p=>p.id===context.activeProjectId);
 if(!project)throw Error('Identifique o empreendimento do contrato antes de preparar a venda.');
 const source=typeof args.arquivo_origem==='string'?args.arquivo_origem:context.attachmentNames.length===1?context.attachmentNames[0]:null;
 if(source&&!context.attachmentNames.includes(source))throw Error('O documento de origem não pertence a esta conversa.');
 const series=Array.isArray(args.installment_series)?args.installment_series as Record<string,unknown>[]:[];
 const seriesWarnings:string[]=[],expanded:Record<string,unknown>[]=[];
 for(const group of series){try{expanded.push(...expandInstallmentSeries(group));}catch{seriesWarnings.push(`Confira série ${String(group.description??'sem descrição')}: ${JSON.stringify(group)}. Não foi possível expandi-la com segurança.`);}}
 const installments=[...(Array.isArray(args.installments)?args.installments:[]),...expanded];
 if(installments.length>600)throw Error('O documento supera 600 parcelas. Divida os contratos antes de preparar.');
 const payload=normalizeSaleDraft({...args,installments});payload.warnings.push(...seriesWarnings);
 const [clients,units,indices]=await Promise.all([
  fetchAllRows<Record<string,unknown>>(async(from,to)=>{const r=await context.supabase.from('clients').select('id,name,tax_id').eq('company_id',context.companyId).eq('status','active').order('id').range(from,to);return {data:r.data??[],error:r.error};}),
  fetchAllRows<Record<string,unknown>>(async(from,to)=>{const r=await context.supabase.from('units').select('id,code').eq('company_id',context.companyId).eq('project_id',project.id).eq('status','available').order('id').range(from,to);return {data:r.data??[],error:r.error};}),
  context.supabase.from('correction_indices').select('id,name').eq('company_id',context.companyId).eq('status','active'),
 ]);
 if(clients.error||units.error||indices.error)throw Error('Não foi possível conferir os cadastros da construtora.');
 for(const buyer of payload.buyers){
  const tax=buyer.tax_id.toUpperCase().replace(/[^A-Z0-9]/g,'');
  buyer.client_id=tax?exactUniqueFact(tax,clients.data.map(c=>({...c,tax_id:String(c.tax_id??'').toUpperCase().replace(/[^A-Z0-9]/g,'')})),['tax_id']):exactUniqueFact(buyer.name,clients.data,['name']);
  if(!buyer.client_id)payload.warnings.push(`Confira o cadastro do comprador ${buyer.name||'não identificado'} ou escolha cadastrar novo.`);
 }
 for(const unit of payload.units){unit.unit_id=exactUniqueFact(unit.code,units.data,['code']);if(!unit.unit_id)payload.warnings.push(`Selecione a unidade correspondente a ${unit.code||'unidade não identificada'}.`);}
 payload.adjustment.pre_index_id=exactUniqueFact(payload.adjustment.pre_index,indices.data??[],['name']);payload.adjustment.post_index_id=exactUniqueFact(payload.adjustment.post_index,indices.data??[],['name']);
 const inserted=await context.supabase.from('ai_action_proposals').insert({company_id:context.companyId,project_id:project.id,turn_id:context.turnId,persona:context.persona,action_type:'commercial_sale_create',required_permission:'sales.manage',title:`Venda · ${payload.contract_number||payload.buyers[0]?.name||project.name}`,summary:`${payload.buyers.length} comprador(es), ${payload.units.length} unidade(s) e ${payload.installments.length} parcela(s) para revisar.`,payload,preview:{kind:'commercial_sale_create',sourceFile:source,project:{id:project.id,label:project.name},warnings:payload.warnings},created_by:context.userId}).select('id').single();
 if(inserted.error||!inserted.data)throw Error(inserted.error?.message??'Não foi possível preparar a venda.');
 if(source)await context.supabase.rpc('ai_link_action_attachment',{p_turn_id:context.turnId,p_proposal_id:inserted.data.id,p_file_name:source});
 return {acao_preparada:true,action_id:inserted.data.id,pagina_revisao:`/comercial/vendas/nova?proposta_ia=${inserted.data.id}`,instrucao:'A venda será aberta no formulário normal de vendas com compradores, unidades, condições e parcelas preenchidos para revisão. Nenhuma venda, parcela, pagamento ou boleto foi gravado. O usuário confirma ao salvar.',avisos:payload.warnings};
}
