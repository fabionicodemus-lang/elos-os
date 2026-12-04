'use server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {requireCompanyPermission} from '@/lib/workspace';
import {normalizeBudgetDraft,budgetDraftIssues} from '@/lib/elos-ia/budget-draft.mjs';
import {linkBudgetItemsToCatalog} from '@/lib/budget-service-link';
export async function saveNativeBudget(_state:{error:string|null},form:FormData):Promise<{error:string|null}>{
 const {supabase,companyId,userId}=await requireCompanyPermission('budgets.manage');
 let payload;try{const raw=String(form.get('payload')??'');if(raw.length>700000)throw Error('Orçamento muito extenso; divida em revisões por etapa.');payload=normalizeBudgetDraft(JSON.parse(raw));}catch(e){return {error:e instanceof Error?e.message:'Dados inválidos.'};}
 const issues=budgetDraftIssues(payload);if(issues.errors.length)return {error:issues.errors.join(' ')};
 const accepted=form.get('accept_differences')==='on';if(issues.warnings.length&&!accepted)return {error:'Confira as divergências de totais antes de salvar.'};
 const {data,error}=await supabase.rpc('engineering_create_native_budget',{p_company:companyId,p_project:String(form.get('project_id')??''),p_request:String(form.get('request_id')??''),p_proposal:String(form.get('proposal_id')??'')||null,p_data:{...payload,acceptDifferences:accepted}});
 if(error||!data?.budget_id)return {error:error?.message??'Não foi possível salvar a revisão.'};
 const link=await linkBudgetItemsToCatalog({supabase,companyId,budgetId:data.budget_id,userId});
 for(const path of ['/engenharia/orcamentos','/elos-ia/acoes'])revalidatePath(path);
 const message=['Revisão salva em rascunho.',...link.warnings,link.error?'Revise os vínculos com o catálogo: '+link.error:''].filter(Boolean).join(' ');
 redirect(`/engenharia/orcamentos/${data.budget_id}?success=${encodeURIComponent(message)}`);
}
