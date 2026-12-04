import { redirect } from 'next/navigation';
import { loadElosIaActionProposal } from './action-executor';
import type { resolveActiveWorkspace } from '@/lib/workspace';

type Client = Awaited<ReturnType<typeof resolveActiveWorkspace>>['supabase'];
export async function loadNativeDraft(supabase: Client, companyId: string, id: string | undefined, kind: string) {
  if (!id) return {draft:null,error:null};
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return {draft:null,error:'Documento preparado inválido.'};
  const draft = await loadElosIaActionProposal(supabase, companyId, id);
  if (!draft || draft.action_type !== kind) return {draft:null,error:'Documento não encontrado nesta construtora.'};
  const permission = await supabase.rpc('has_company_permission', {target_company_id:companyId,target_permission:draft.required_permission});
  if (permission.data !== true) return {draft:null,error:'Você não tem permissão para revisar este cadastro.'};
  if (draft.status === 'executed') {
    if (draft.result?.status === 'deleted') return {draft:null,error:'Este estudo foi excluído. Prepare uma nova importação.'};
    const destinations:Record<string,{id:unknown;path:string}>={
      commercial_feasibility_import:{id:draft.result?.study_id,path:'/comercial/incorporacao/viabilidade/'},
      commercial_sale_create:{id:draft.result?.sale_id,path:'/comercial/vendas/'},
      engineering_budget_create:{id:draft.result?.budget_id,path:'/engenharia/orcamentos/'},
    };
    if(kind === 'execution_contract_measurement') return {draft:{...draft, projectName:''},error:null};
    // The quotations page keeps the proposal's project even if the header changed in another tab.
    if(kind === 'procurement_supplier_offer') return {draft:{...draft,projectName:''},error:null};
    const destination=destinations[kind];
    if(destination&&typeof destination.id==='string'&&/^[0-9a-f-]{36}$/i.test(destination.id))redirect(destination.path+destination.id);
  }
  if (draft.status !== 'pending_review' || new Date(draft.expires_at).getTime() <= Date.now()) return {draft:null,error:'Esta preparação expirou ou foi encerrada. Peça à IA para preparar novamente.'};
  const project = await supabase.from('projects').select('id,name').eq('company_id',companyId).eq('id',draft.project_id).maybeSingle();
  if (!project.data) return {draft:null,error:'O empreendimento deste documento não está disponível.'};
  return {draft:{...draft, projectName:project.data.name as string},error:null};
}
