'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireCompanyPermission } from '@/lib/workspace';
import { normalizeFeasibilityImport } from '@/lib/elos-ia/feasibility-import.mjs';
export async function confirmFeasibilityImport(_previous:{error:string|null},form:FormData):Promise<{error:string|null}>{
 const {supabase,companyId}=await requireCompanyPermission('commercial.incorporation.manage');
 if(form.get('confirmed')!=='yes')return {error:'Confirme a conferência dos dados antes de lançar.'};
 const proposalId=String(form.get('proposal_id')??'');
 if(!/^[0-9a-f-]{36}$/i.test(proposalId))return {error:'Preparação inválida.'};
 let payload;
 try{const raw=String(form.get('reviewed_payload')??'');if(raw.length>250000)throw Error('Documento muito extenso.');payload=normalizeFeasibilityImport(JSON.parse(raw));if(!payload.study.name)throw Error('Informe o nome do estudo.');}
 catch(error){return {error:error instanceof Error?error.message:'Revise os dados.'};}
 const result=await supabase.rpc('ai_confirm_feasibility_import',{p_company:companyId,p_proposal:proposalId,p_reviewed:payload});
 if(result.error){
  if(result.error.code==='23505'&&result.error.message.includes('commercial_feasibility_company_code_uq'))return {error:'Já existe um estudo com esse código nesta construtora. Abra o estudo existente em Comercial > Incorporação > Viabilidade para revisá-lo, ou informe um código diferente apenas se quiser criar outro estudo. Nenhum dado foi sobrescrito.'};
  return {error:result.error.message};
 }
 const studyId=result.data?.study_id;
 if(typeof studyId!=='string'||!/^[0-9a-f-]{36}$/i.test(studyId))return {error:'Não foi possível localizar o estudo cadastrado.'};
 for(const path of ['/elos-ia/acoes','/comercial/incorporacao/viabilidade',`/elos-ia/acoes/${proposalId}/viabilidade`])revalidatePath(path);
 redirect(`/comercial/incorporacao/viabilidade/${studyId}?success=${encodeURIComponent('Estudo importado em rascunho. Dados declarados e sua revisão preservados; baseline atual mantido.')}`);
}

export async function saveFeasibilityImportRevision(_previous:{error:string|null},form:FormData):Promise<{error:string|null}>{
 const {supabase,companyId}=await requireCompanyPermission('commercial.incorporation.manage');
 if(form.get('confirmed')!=='yes')return {error:'Confirme a revisão antes de salvar.'};
 const studyId=String(form.get('study_id')??'');const revision=Number(form.get('revision'));
 if(!/^[0-9a-f-]{36}$/i.test(studyId)||!Number.isInteger(revision)||revision<1)return {error:'Revisão inválida.'};
 let payload;
 try{const raw=String(form.get('reviewed_payload')??'');if(raw.length>250000)throw Error('Documento muito extenso.');payload=normalizeFeasibilityImport(JSON.parse(raw));}
 catch(error){return {error:error instanceof Error?error.message:'Revise os dados.'};}
 const result=await supabase.rpc('ai_revise_feasibility_import',{p_company:companyId,p_study:studyId,p_revision:revision,p_reviewed:payload,p_study_updated_at:String(form.get('study_updated_at')??'')||null});
 if(result.error)return {error:result.error.message};
 revalidatePath(`/comercial/incorporacao/viabilidade/${studyId}`);revalidatePath('/comercial/incorporacao/viabilidade');
 redirect(`/comercial/incorporacao/viabilidade/${studyId}?success=${encodeURIComponent('Revisão salva no mesmo estudo. Todas as linhas preservadas.')}`);
}
