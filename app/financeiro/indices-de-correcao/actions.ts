"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCompanyPermission } from "@/lib/workspace";
import { newIndexHistoryRows, parseIndexHistory } from "@/lib/cub-sc/history-import.mjs";

const PATH = "/financeiro/indices-de-correcao";

function pageUrl(message: string, type: "error" | "success" = "error") {
  const params = new URLSearchParams({ [type]: message });
  return `${PATH}?${params.toString()}`;
}

function parseDecimal(value: FormDataEntryValue | null) {
  const raw = String(value ?? "").trim().replace(/\s/g, "");
  if (!raw) return Number.NaN;
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  return Number(normalized);
}

export async function createCubIndex(formData: FormData) {
  const {supabase,companyId,userId}=await requireCompanyPermission('indices.manage');
  if(formData.get('company_id')!==companyId) redirect(pageUrl('A empresa selecionada mudou. Atualize a página.'));
  const {error}=await supabase.from('correction_indices').upsert({company_id:companyId,code:'CUB-SC',name:'CUB-SC',value_type:'index_number',unit_label:'R$/m²',source_name:'Histórico conferido pela construtora',status:'active',created_by:userId},{onConflict:'company_id,code',ignoreDuplicates:true});
  if(error) redirect(pageUrl(error.message));
  revalidatePath(PATH);
  redirect(pageUrl('Cadastro CUB-SC disponível. Importe e confira a série mensal antes de vincular parcelas.','success'));
}

export async function importCorrectionHistory(formData: FormData) {
  const {supabase,companyId,userId}=await requireCompanyPermission('indices.manage');
  if(formData.get('company_id')!==companyId) redirect(pageUrl('A empresa selecionada mudou. Atualize a página.'));
  const indexId=String(formData.get('correction_index_id')??'');
  const source=String(formData.get('source_notes')??'').trim();
  if(!source||source.length>1000||formData.get('confirm_review')!=='on') redirect(pageUrl('Informe a origem e confirme a conferência do histórico.'));
  const {data:index,error:indexError}=await supabase.from('correction_indices').select('id,code,value_type').eq('id',indexId).eq('company_id',companyId).eq('status','active').maybeSingle();
  if(indexError||!index) redirect(pageUrl('Índice indisponível na empresa ativa.'));
  let rows: {reference_month:string;value:string}[];
  try { rows=parseIndexHistory(String(formData.get('history')??''),index.value_type); }
  catch(error) { redirect(pageUrl(error instanceof Error?error.message:'Histórico inválido.')); }
  const {data:existing,error:readError}=await supabase.from('correction_index_values').select('reference_month,value').eq('company_id',companyId).eq('correction_index_id',index.id).gte('reference_month',rows[0].reference_month).lte('reference_month',rows[rows.length-1].reference_month).limit(600);
  if(readError) redirect(pageUrl('Não foi possível conferir os valores existentes.'));
  let pending: typeof rows;
  try {pending=newIndexHistoryRows(rows,existing??[]);}
  catch(error) {redirect(pageUrl(error instanceof Error?error.message:'Conflito no histórico.'));}
  if(pending.length) {
    // One INSERT is atomic. A concurrent conflicting insert fails rather than
    // overwriting a historical month or partially writing this batch.
    const {error}=await supabase.from('correction_index_values').insert(pending.map(row=>({...row,company_id:companyId,correction_index_id:index.id,notes:source,created_by:userId})));
    if(error) redirect(pageUrl(error.code==='23505'?'O histórico mudou durante a conferência. Confira e envie novamente.':error.message));
  }
  revalidatePath(PATH);
  revalidatePath('/configuracoes/importacoes/correcao-eobra');
  redirect(pageUrl(`${index.code}: ${pending.length} competências incluídas; ${rows.length-pending.length} já iguais. Vincule e confira as regras das parcelas para habilitar sua continuidade.`,'success'));
}

export async function saveCorrectionIndexValue(formData: FormData) {
  const correctionIndexId = String(formData.get("correction_index_id") ?? "");
  const referenceMonthInput = String(formData.get("reference_month") ?? "");
  const value = parseDecimal(formData.get("value"));
  const notes = String(formData.get("notes") ?? "").trim() || null;

  if (!correctionIndexId || !/^\d{4}-\d{2}$/.test(referenceMonthInput) || !Number.isFinite(value)) {
    redirect(pageUrl("Informe índice, mês de referência e valor válido."));
  }

  const referenceMonth = `${referenceMonthInput}-01`;
  const { supabase, companyId, userId } = await requireCompanyPermission("indices.manage");

  const { data: correctionIndex } = await supabase
    .from("correction_indices")
    .select("id, code")
    .eq("id", correctionIndexId)
    .eq("company_id", companyId)
    .eq("status", "active")
    .maybeSingle();

  if (!correctionIndex) {
    redirect(pageUrl("O índice selecionado não pertence à empresa ativa."));
  }

  const { error } = await supabase
    .from("correction_index_values")
    .upsert(
      {
        company_id: companyId,
        correction_index_id: correctionIndexId,
        reference_month: referenceMonth,
        value,
        notes,
        created_by: userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "company_id,correction_index_id,reference_month" },
    );

  if (error) redirect(pageUrl(error.message));

  revalidatePath(PATH);
  revalidatePath("/comercial/planos-de-pagamento");
  revalidatePath("/comercial/vendas");
  redirect(pageUrl(`${correctionIndex.code} de ${referenceMonthInput} salvo com sucesso.`, "success"));
}

export async function configureCubAutomation(formData: FormData) {
  const { supabase, companyId } = await requireCompanyPermission("indices.manage");
  const { error } = await supabase.rpc("cub_sc_configure", {
    p_company: companyId,
    p_index: String(formData.get("correction_index_id") ?? ""),
    p_series: String(formData.get("series") ?? ""),
    p_enabled: formData.get("enabled") === "true",
  });
  if (error) redirect(pageUrl(error.message));
  revalidatePath(PATH);
  redirect(pageUrl("Configuração do CUB salva. A busca ocorre nos dias 1 a 3, até localizar a publicação do mês.", "success"));
}
