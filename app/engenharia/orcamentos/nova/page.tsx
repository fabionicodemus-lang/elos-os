import Link from 'next/link';
import {AppShell} from '@/components/app-shell';
import {NativeDocumentSource} from '@/components/native-document-source';
import {requireCompanyPermission} from '@/lib/workspace';
import {loadNativeDraft} from '@/lib/elos-ia/native-draft';
import {normalizeBudgetDraft} from '@/lib/elos-ia/budget-draft.mjs';
import {BudgetForm} from './budget-form';
import './budget-form.css';
export default async function NewBudgetPage({searchParams}:{searchParams:Promise<{proposta_ia?:string}>}){
 const params=await searchParams;const {supabase,companyId,company,projectId:activeProjectId}=await requireCompanyPermission('budgets.manage');
 const {draft,error}=await loadNativeDraft(supabase,companyId,params.proposta_ia,'engineering_budget_create');
 const projectId=draft?.project_id??activeProjectId;
 const project=projectId?await supabase.from('projects').select('name').eq('company_id',companyId).eq('id',projectId).maybeSingle():{data:null};
 const initial=normalizeBudgetDraft(draft?.payload);if(!draft)initial.version='R00';
 return <AppShell activeGroup="engineering" activeItem="budgets" eyebrow="Engenharia · Orçamento de Obras" title="Nova revisão do orçamento" description={`${company.name} · ${project.data?.name??'Selecione a obra'}`} actions={<Link className="elos-button" href="/engenharia/orcamentos">Todas as revisões</Link>}>
   <NativeDocumentSource supabase={supabase} companyId={companyId} proposalId={draft?.id}/>
   {error?<p className="auth-message error">{error}</p>:projectId&&project.data?<BudgetForm initial={initial} projectId={projectId} requestId={draft?.id??crypto.randomUUID()} proposalId={draft?.id}/>:<p className="auth-message">Selecione a obra no cabeçalho para criar a revisão.</p>}
 </AppShell>;
}
