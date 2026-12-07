"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireCompanyPermission } from "@/lib/workspace";
import { isUuid } from "@/lib/eobra-import/resolution.mjs";
import { safeImportDatabaseMessage } from "@/lib/eobra-import/server";
const PATH="/configuracoes/importacoes/baixas-eobra";
export async function reconcileHistoricalSettlement(form: FormData) {
 const {supabase,companyId}=await requireCompanyPermission("admin.company.manage");
 const receipt=String(form.get("receivable")??""),evidence=String(form.get("evidence")??""),hash=String(form.get("preview_hash")??"");
 if(form.get("company_id")!==companyId||!isUuid(receipt)||!isUuid(evidence)||!/^[a-f0-9]{64}$/.test(hash)||form.get("confirm_review")!=="on")redirect(`${PATH}?error=Confira+a+empresa+e+a+prévia+antes+de+confirmar.`);
 const result=await supabase.rpc("reconcile_eobra_historical_settlement",{p_company_id:companyId,p_receivable_id:receipt,p_evidence_record_id:evidence,p_preview_hash:hash});
 const params=new URLSearchParams({receivable:receipt,evidence});
 if(result.error){params.set("error",safeImportDatabaseMessage(result.error));redirect(`${PATH}?${params}`);}
 for(const path of [PATH,"/financeiro/contas-a-receber","/comercial/vendas","/dashboard","/configuracoes/importacoes/correcao-eobra"])revalidatePath(path);
 params.set("success","Quitação histórica reconciliada com os movimentos existentes.");redirect(`${PATH}?${params}`);
}
