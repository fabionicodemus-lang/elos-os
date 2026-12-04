import {NativeDocumentSource} from '@/components/native-document-source';
import Link from 'next/link';
import {AppShell} from '@/components/app-shell';
import {requireCompanyPermission} from '@/lib/workspace';
import {loadNativeDraft} from '@/lib/elos-ia/native-draft';
import {normalizeFeasibilityImport} from '@/lib/elos-ia/feasibility-import.mjs';
import {FeasibilityStudyEditor} from '../study-editor';
import '../feasibility.css';
export default async function NewFeasibilityPage({searchParams}:{searchParams:Promise<{proposta_ia?:string}>}){
 const params=await searchParams;const {supabase,company,companyId}=await requireCompanyPermission('commercial.incorporation.manage');
 const {draft,error:draftError}=await loadNativeDraft(supabase,companyId,params.proposta_ia,'commercial_feasibility_import');
 const initial=normalizeFeasibilityImport(draft?.payload??{});const code=String(initial.study.code??'').trim();
 const [entities,existing]=await Promise.all([supabase.from('legal_entities').select('id,legal_name,trade_name').eq('company_id',companyId).eq('status','active'),code?supabase.from('commercial_feasibility_studies').select('id,name,code').eq('company_id',companyId).ilike('code',code.replace(/[\\%_]/g,'\\$&')).maybeSingle():Promise.resolve({data:null})]);
 return <AppShell activeGroup="commercial" activeItem="feasibility" eyebrow="Comercial · Incorporação" title="Criar estudo de viabilidade" description={`${company.name}${draft?' · '+draft.projectName:''}`} actions={<Link className="elos-button" href="/comercial/incorporacao/viabilidade">Todos os estudos</Link>}><NativeDocumentSource supabase={supabase} companyId={companyId} proposalId={draft?.id}/>{draftError?<p className="auth-message error">{draftError}</p>:<FeasibilityStudyEditor initial={initial} proposalId={draft?.id} sourceFile={draft?String(draft.preview.sourceFile??'Documento'):null} entities={entities.data??[]} existingStudy={existing.data??undefined}/>}</AppShell>;
}
