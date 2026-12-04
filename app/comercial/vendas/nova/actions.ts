"use server";
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {requireCompanyPermission} from '@/lib/workspace';
import {normalizeSaleDraft} from '@/lib/elos-ia/sale-draft.mjs';
export async function saveNativeSale(_state:{error:string|null},form:FormData):Promise<{error:string|null}>{
 const {supabase,companyId}=await requireCompanyPermission('sales.manage');
 let payload;try{const raw=String(form.get('payload')??'');if(raw.length>500000)throw Error('Plano de parcelas muito extenso.');payload=normalizeSaleDraft(JSON.parse(raw));}catch(e){return {error:e instanceof Error?e.message:'Dados inválidos.'};}
 const {data,error}=await supabase.rpc('commercial_create_native_sale',{p_company:companyId,p_project:String(form.get('project_id')??''),p_request:String(form.get('request_id')??''),p_proposal:String(form.get('proposal_id')??'')||null,p_data:payload});
 if(error||!data?.sale_id)return {error:error?.message??'Não foi possível salvar a venda.'};
 for(const path of ['/comercial/vendas','/comercial/planos-de-pagamento','/financeiro/contas-a-receber','/elos-ia/acoes'])revalidatePath(path);
 redirect(`/comercial/vendas/${data.sale_id}?success=${encodeURIComponent('Venda e parcelas cadastradas.')}`);
}
