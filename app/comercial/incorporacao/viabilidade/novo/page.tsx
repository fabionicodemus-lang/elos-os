import {NativeDocumentSource} from '@/components/native-document-source';
import Link from 'next/link';
import {AppShell} from '@/components/app-shell';
import {requireCompanyPermission} from '@/lib/workspace';
import {loadNativeDraft} from '@/lib/elos-ia/native-draft';
import {normalizeFeasibilityImport} from '@/lib/elos-ia/feasibility-import.mjs';
import {FeasibilityStudyEditor} from '../study-editor';
import {FeasibilityModelEditor} from '../model-editor';
import {defaultModel,normalizeModel} from '@/lib/commercial/feasibility-model.mjs';
import '../feasibility.css';
export default async function NewFeasibilityPage({searchParams}:{searchParams:Promise<{proposta_ia?:string;copiar?:string}>}){
 const params=await searchParams;const {supabase,company,companyId}=await requireCompanyPermission('commercial.incorporation.manage');
 if(!params.proposta_ia){
  // Step-by-step study (model v2). "copiar" starts a new revision from an existing study.
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const [entities,source]=await Promise.all([supabase.from('legal_entities').select('id,legal_name,trade_name').eq('company_id',companyId).eq('status','active'),params.copiar&&uuid.test(params.copiar)?supabase.from('commercial_feasibility_studies').select('model,legal_entity_id').eq('company_id',companyId).eq('id',params.copiar).maybeSingle():Promise.resolve({data:null})]);
  const base=source.data?.model?normalizeModel(source.data.model):defaultModel();
  if(source.data?.model){const n=Number(String(base.info.revision).replace(/\D/g,''));base.info.revision=n?`R${String(n+1).padStart(2,'0')}`:'';base.info.code='';}
  return <AppShell activeGroup="commercial" activeItem="feasibility" eyebrow="Comercial · Incorporação" title={source.data?.model?'Nova revisão do estudo':'Criar estudo de viabilidade'} description={company.name} actions={<Link className="elos-button" href="/comercial/incorporacao/viabilidade">Todos os estudos</Link>}>
   <FeasibilityModelEditor initial={base} entities={entities.data??[]} legalEntityId={source.data?.legal_entity_id??null}/>
  </AppShell>;
 }
 const {draft,error:draftError}=await loadNativeDraft(supabase,companyId,params.proposta_ia,'commercial_feasibility_import');
 const initial=normalizeFeasibilityImport(draft?.payload??{});const code=String(initial.study.code??'').trim();
 const [entities,existing]=await Promise.all([supabase.from('legal_entities').select('id,legal_name,trade_name').eq('company_id',companyId).eq('status','active'),code?supabase.from('commercial_feasibility_studies').select('id,name,code').eq('company_id',companyId).ilike('code',code.replace(/[\\%_]/g,'\\$&')).maybeSingle():Promise.resolve({data:null})]);
 return <AppShell activeGroup="commercial" activeItem="feasibility" eyebrow="Comercial · Incorporação" title="Criar estudo de viabilidade" description={`${company.name}${draft?' · '+draft.projectName:''}`} actions={<Link className="elos-button" href="/comercial/incorporacao/viabilidade">Todos os estudos</Link>}><NativeDocumentSource supabase={supabase} companyId={companyId} proposalId={draft?.id}/>{draftError?<p className="auth-message error">{draftError}</p>:<FeasibilityStudyEditor initial={initial} proposalId={draft?.id} sourceFile={draft?String(draft.preview.sourceFile??'Documento'):null} entities={entities.data??[]} existingStudy={existing.data??undefined}/>}</AppShell>;
}
