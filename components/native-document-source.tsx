import type {resolveActiveWorkspace} from '@/lib/workspace';
import {ELOS_IA_ATTACHMENT_BUCKET} from '@/lib/elos-ia/attachments';
export async function NativeDocumentSource({supabase,companyId,proposalId}:{supabase:Awaited<ReturnType<typeof resolveActiveWorkspace>>['supabase'];companyId:string;proposalId?:string}){
 if(!proposalId)return null;
 const files=await supabase.from('ai_action_attachments').select('file_name,storage_path').eq('company_id',companyId).eq('proposal_id',proposalId).order('created_at');
 if(files.error)return <p className="auth-message">Não foi possível abrir o documento de origem. Ele continua disponível na conversa.</p>;
 if(!files.data?.length)return null;
 const signed=await Promise.all(files.data.map(async f=>({name:f.file_name,url:(await supabase.storage.from(ELOS_IA_ATTACHMENT_BUCKET).createSignedUrl(f.storage_path,3600)).data?.signedUrl})));
 return <div className="auth-message workspace-message">Documento de origem: {signed.map((f,i)=>f.url?<a key={i} href={f.url} target="_blank" rel="noopener noreferrer">{f.name}</a>:<span key={i}>{f.name} (abra pela conversa)</span>)}</div>;
}
