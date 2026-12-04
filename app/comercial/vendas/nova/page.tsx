import {NativeDocumentSource} from '@/components/native-document-source';
import Link from 'next/link';
import {AppShell} from '@/components/app-shell';
import {requireCompanyPermission} from '@/lib/workspace';
import {loadNativeDraft} from '@/lib/elos-ia/native-draft';
import {normalizeSaleDraft} from '@/lib/elos-ia/sale-draft.mjs';
import {fetchAllRows} from '@/lib/supabase-pagination';
import {SaleForm} from './sale-form';
import './sale-form.css';
export default async function NewSalePage({searchParams}:{searchParams:Promise<{proposta_ia?:string}>}){
 const params=await searchParams;const {supabase,companyId,company,projectId:activeProjectId}=await requireCompanyPermission('sales.manage');
 const {draft,error:draftError}=await loadNativeDraft(supabase,companyId,params.proposta_ia,'commercial_sale_create');const projectId=draft?.project_id??activeProjectId;
 const [project,clients,units,indices,createClient]=await Promise.all([
 projectId?supabase.from('projects').select('name').eq('company_id',companyId).eq('id',projectId).maybeSingle():Promise.resolve({data:null}),
 fetchAllRows<{id:string;name:string}>(async(from,to)=>{const r=await supabase.from('clients').select('id,name,tax_id').eq('company_id',companyId).eq('status','active').order('name').order('id').range(from,to);return {data:r.data?.map(c=>({id:c.id,name:c.name+(c.tax_id?' · '+c.tax_id:'')}))??[],error:r.error};}),
 projectId?fetchAllRows<{id:string;name:string}>(async(from,to)=>{const r=await supabase.from('units').select('id,code,tower').eq('company_id',companyId).eq('project_id',projectId).eq('status','available').order('code').order('id').range(from,to);return {data:r.data?.map(u=>({id:u.id,name:[u.code,u.tower].filter(Boolean).join(' · ')}))??[],error:r.error};}):Promise.resolve({data:[],error:null}),
 supabase.from('correction_indices').select('id,name').eq('company_id',companyId).eq('status','active').order('name'),
 supabase.rpc('has_company_permission',{target_company_id:companyId,target_permission:'clients.manage'}),
 ]);
 const requestId=draft?.id??crypto.randomUUID();const initial=normalizeSaleDraft(draft?.payload);if(!initial.number)initial.number=initial.contract_number||`VEN-${requestId.slice(0,8).toUpperCase()}`;
 if(clients.error||units.error||indices.error)throw Error('Não foi possível carregar os cadastros da venda.');
 return <AppShell activeGroup="commercial" activeItem="sales" eyebrow="Comercial" title="Nova venda" description={`${company.name} · ${project.data?.name??'Selecione o empreendimento'}`} actions={<Link className="elos-button" href="/comercial/vendas">Todas as vendas</Link>}>
 <NativeDocumentSource supabase={supabase} companyId={companyId} proposalId={draft?.id}/>
 {draftError?<p className="auth-message error">{draftError}</p>:projectId&&project.data?<SaleForm initial={initial} projectId={projectId} requestId={requestId} proposalId={draft?.id} sourceFile={draft?String(draft.preview.sourceFile??'Documento'):undefined} clients={clients.data} units={units.data} indices={indices.data??[]} canCreateClient={createClient.data===true}/>:<p className="auth-message">Selecione a obra no cabeçalho para cadastrar a venda.</p>}
 </AppShell>;
}
