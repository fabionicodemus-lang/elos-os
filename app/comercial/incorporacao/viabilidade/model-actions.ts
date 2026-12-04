"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireCompanyPermission } from "@/lib/workspace";
import { normalizeModel, studyColumns } from "@/lib/commercial/feasibility-model.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Saves the step-by-step study (model v2). Creates it when there is no study id yet. */
export async function saveFeasibilityModel(_state: { error: string | null }, form: FormData): Promise<{ error: string | null }> {
  const { supabase, companyId } = await requireCompanyPermission("commercial.incorporation.manage");
  const raw = String(form.get("model") ?? "");
  if (!raw || raw.length > 400000) return { error: "O estudo excede o limite de dados." };
  let model;
  try { model = normalizeModel(JSON.parse(raw)); } catch { return { error: "Não foi possível ler o estudo. Recarregue a página." }; }
  if (!model.info.name) return { error: "Informe o nome do estudo." };
  const studyId = String(form.get("study_id") ?? "");
  const entityId = String(form.get("legal_entity_id") ?? "");
  if ((studyId && !UUID.test(studyId)) || (entityId && !UUID.test(entityId))) return { error: "Cadastro inválido." };
  const { data, error } = await supabase.rpc("commercial_save_feasibility_model", {
    p_company: companyId, p_study: studyId || null, p_columns: studyColumns(model), p_model: model,
    p_expected: String(form.get("updated_at") ?? "") || null, p_entity: entityId || null,
  });
  if (error) return { error: error.code === "23505" ? "Já existe um estudo com este código. Escolha outro código." : error.message };
  const saved = studyId || (data as { study_id?: string } | null)?.study_id;
  if (!saved) return { error: "O estudo não foi salvo. Tente novamente." };
  revalidatePath("/comercial/incorporacao/viabilidade");
  revalidatePath(`/comercial/incorporacao/viabilidade/${saved}`);
  redirect(`/comercial/incorporacao/viabilidade/${saved}?success=${encodeURIComponent("Estudo salvo.")}`);
}
