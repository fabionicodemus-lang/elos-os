"use server";
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {requireCompanyPermission} from '@/lib/workspace';
import {normalizeFeasibilityImport} from '@/lib/elos-ia/feasibility-import.mjs';
export async function saveStudyEditor(_state:{error:string|null},form:FormData):Promise<{error:string|null}>{
 const {supabase,companyId}=await requireCompanyPermission('commercial.incorporation.manage');
 let payload;
 try{const raw=String(form.get('payload')??'');if(raw.length>250000)throw Error('O estudo excede o limite de dados.');payload=normalizeFeasibilityImport(JSON.parse(raw));if(!payload.study.name)throw Error('Informe o nome do estudo.');}catch(e){return {error:e instanceof Error?e.message:'Revise os campos.'};}
 const studyId=String(form.get('study_id')??'');const proposalId=String(form.get('proposal_id')??'');
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 if(studyId&&!uuid.test(studyId)||proposalId&&!uuid.test(proposalId))return {error:'Cadastro inválido.'};
 const result=proposalId?(studyId?await supabase.rpc('ai_revise_feasibility_import',{p_company:companyId,p_study:studyId,p_revision:Number(form.get('revision')),p_reviewed:payload,p_study_updated_at:String(form.get('updated_at')??'')||null}):await supabase.rpc('ai_confirm_feasibility_import',{p_company:companyId,p_proposal:proposalId,p_reviewed:payload})):await supabase.rpc('commercial_save_feasibility_draft',{p_company:companyId,p_study:studyId||null,p_data:payload,p_expected:String(form.get('updated_at')??'')||null,p_entity:String(form.get('legal_entity_id')??'')||null});
 if(result.error)return {error:result.error.code==='23505'?'Já existe um estudo com este código. Abra o cadastro existente ou escolha outro código.':result.error.message};
 const saved=studyId||result.data?.study_id;
 if(!saved||result.data?.status==='deleted')return {error:'O estudo não está disponível para edição.'};
 revalidatePath('/comercial/incorporacao/viabilidade');revalidatePath(`/comercial/incorporacao/viabilidade/${saved}`);revalidatePath('/elos-ia/acoes');
 redirect(`/comercial/incorporacao/viabilidade/${saved}?success=${encodeURIComponent('Estudo salvo em elaboração.')}`);
}
