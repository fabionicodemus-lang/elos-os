"use server";

import { revalidatePath } from "next/cache";
import { requireCompanyPermission } from "@/lib/workspace";

const PATH = "/financeiro/central-cobranca";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMPORTED = ["eobra", "eobra_snapshot"];

type Row = Record<string, unknown>;
export type CollectionDetail = {
  today: string;
  canManage: boolean;
  canReconcile: boolean;
  item: Row;
  components: Row | null;
  contact: { email: string | null; phone: string | null } | null;
  channelMode: string | null;
  channelError: boolean;
  policies: Array<{ sale_id: string | null; fine_percent: number | string }>;
  policyError: boolean;
  saleLabel: string | null;
  events: Row[];
  importRecords: Array<{ external_id: string; bank_identifier: string | null; bank_agreement: string | null }>;
  charges: Row[];
  selectedChargeId: string | null;
  charge: Row | null;
  history: Row[];
  messages: Row[];
  allocations: Row[];
  candidates: Row[];
};
export type PanelResult = { ok: boolean; message: string };

function todayInSaoPaulo() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/**
 * Carrega somente a parcela aberta, em duas rodadas paralelas.
 * A lista da página não é consultada de novo.
 */
export async function loadCollectionDetail(receivableId: string, chargeId?: string | null): Promise<{ data?: CollectionDetail; error?: string }> {
  if (!UUID.test(receivableId) || (chargeId && !UUID.test(chargeId))) return { error: "Parcela inválida." };
  const { supabase, companyId } = await requireCompanyPermission("receivables.view");
  const [view, components, charges, events, imports, manager, reconciler] = await Promise.all([
    supabase.from("finance_collection_center").select("receivable_id,project_id,sale_id,client_id,client_name,unit_code,project_name,description,due_date,receivable_status,source_system,balance,adjusted_amount,paid_amount,collection_id,collection_status,import_reviewed").eq("company_id", companyId).eq("receivable_id", receivableId).maybeSingle(),
    supabase.from("receivables").select("amount,correction_amount,installment_interest_amount,late_fee_amount,other_accrual_amount,discount_amount,adjusted_amount,paid_amount").eq("company_id", companyId).eq("id", receivableId).maybeSingle(),
    supabase.from("finance_collections").select("id,status,amount,due_date,bank_account_id,created_at").eq("company_id", companyId).eq("receivable_id", receivableId).order("created_at", { ascending: false }).limit(100),
    supabase.from("finance_collection_detail_events").select("id,kind,before_values,after_values,reason,created_at").eq("company_id", companyId).eq("receivable_id", receivableId).order("created_at", { ascending: false }).limit(20),
    supabase.from("integration_import_records").select("external_id,integration_import_rows(normalized_data)").eq("company_id", companyId).eq("entity_kind", "receivable").eq("target_id", receivableId).limit(3),
    supabase.rpc("has_company_permission", { target_company_id: companyId, target_permission: "receivables.manage" }),
    supabase.rpc("has_company_permission", { target_company_id: companyId, target_permission: "finance.bank_accounts.reconcile" }),
  ]);
  if (view.error || !view.data) return { error: "Não foi possível carregar a parcela. Atualize a página e tente novamente." };
  const item = view.data as Row & { project_id: string; client_id: string | null; sale_id: string | null; collection_id: string | null; source_system: string | null };
  const canManage = manager.data === true;
  const canReconcile = reconciler.data === true;
  const chargeRows = (charges.data ?? []) as Array<Row & { id: string; bank_account_id: string }>;
  const selected = chargeRows.find((c) => c.id === chargeId) ?? chargeRows.find((c) => c.id === item.collection_id) ?? null;
  const cid = selected?.id ?? null;
  const saleId = item.sale_id && UUID.test(item.sale_id) ? item.sale_id : null;
  const empty = Promise.resolve({ data: [] as Row[], error: null });
  const [charge, history, messages, allocations, candidates, preference, contact, policies, sale] = await Promise.all([
    cid ? supabase.from("finance_collections").select("*").eq("company_id", companyId).eq("id", cid).maybeSingle() : Promise.resolve({ data: null, error: null }),
    cid ? supabase.from("finance_collection_history").select("*").eq("company_id", companyId).eq("collection_id", cid).order("created_at", { ascending: false }).limit(100) : empty,
    cid ? supabase.from("finance_collection_messages").select("*,finance_collection_message_events(*)").eq("company_id", companyId).eq("collection_id", cid).order("scheduled_at").limit(100) : empty,
    cid ? supabase.from("finance_collection_allocations").select("*").eq("company_id", companyId).eq("collection_id", cid).order("created_at").limit(100) : empty,
    cid && canManage && canReconcile && selected ? supabase.from("finance_reconciliation_links").select("id,amount,finance_bank_transactions!inner(id,bank_account_id,transaction_date,direction,description,transaction_type,status)").eq("company_id", companyId).is("reversed_at", null).eq("finance_bank_transactions.bank_account_id", selected.bank_account_id).eq("finance_bank_transactions.status", "reconciled").order("created_at", { ascending: false }).limit(100) : empty,
    item.client_id ? supabase.from("finance_collection_client_preferences").select("channel_mode").eq("company_id", companyId).eq("project_id", item.project_id).eq("client_id", item.client_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    item.client_id ? supabase.from("clients").select("email,phone").eq("company_id", companyId).eq("id", item.client_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    supabase.from("finance_late_fee_policies").select("sale_id,fine_percent").eq("company_id", companyId).eq("project_id", item.project_id).or(saleId ? `sale_id.is.null,sale_id.eq.${saleId}` : "sale_id.is.null"),
    saleId ? supabase.from("sales").select("number,contract_number").eq("company_id", companyId).eq("id", saleId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const saleRow = sale.data as { number: string | null; contract_number: string | null } | null;
  return {
    data: {
      today: todayInSaoPaulo(),
      canManage,
      canReconcile,
      item,
      components: (components.data as Row | null) ?? null,
      contact: (contact.data as CollectionDetail["contact"]) ?? null,
      channelMode: (preference.data as { channel_mode: string } | null)?.channel_mode ?? null,
      channelError: Boolean(preference.error),
      policies: (policies.data as CollectionDetail["policies"]) ?? [],
      policyError: Boolean(policies.error),
      saleLabel: saleRow ? saleRow.contract_number || saleRow.number : null,
      events: (events.data as Row[]) ?? [],
      importRecords: IMPORTED.includes(item.source_system ?? "") ? ((imports.data ?? []) as Array<{ external_id: string; integration_import_rows: unknown }>).map((r) => {
        const row = (Array.isArray(r.integration_import_rows) ? r.integration_import_rows[0] : r.integration_import_rows) as { normalized_data?: { bank_identifier?: string; bank_agreement?: string } } | null;
        return { external_id: r.external_id, bank_identifier: row?.normalized_data?.bank_identifier ?? null, bank_agreement: row?.normalized_data?.bank_agreement ?? null };
      }) : [],
      charges: chargeRows,
      selectedChargeId: cid,
      charge: (charge.data as Row | null) ?? null,
      history: (history.data as Row[]) ?? [],
      messages: (messages.data as Row[]) ?? [],
      allocations: (allocations.data as Row[]) ?? [],
      candidates: (candidates.data as Row[]) ?? [],
    },
  };
}

async function run(rpc: string, args: Record<string, unknown>, success: string): Promise<PanelResult> {
  const { supabase, companyId } = await requireCompanyPermission("receivables.manage");
  const { error } = await supabase.rpc(rpc, { p_company: companyId, ...args });
  revalidatePath(PATH);
  revalidatePath("/financeiro/contas-a-receber");
  revalidatePath("/financeiro/gestao-inadimplencias");
  return error ? { ok: false, message: error.message } : { ok: true, message: success };
}
const text = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);
const uuidOrNull = (value: unknown) => (typeof value === "string" && UUID.test(value) ? value : null);
const money = (value: unknown) => {
  const n = Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

export async function saveClientChannels(receivable: string, mode: string) {
  if (!UUID.test(receivable)) return { ok: false, message: "Parcela inválida." };
  return run("collection_save_channels", { p_receivable: receivable, p_mode: text(mode, 20) }, "Preferência de envio salva.");
}

/** Multa e desconto manuais. Se a parcela veio do eObra sem conferência, a confirmação do usuário registra a conferência antes. */
export async function adjustInstallment(input: { receivable: string; lateFee: string | number; discount: string | number; reason: string; confirmNoEobraBoleto?: boolean }): Promise<PanelResult> {
  if (!UUID.test(input.receivable)) return { ok: false, message: "Parcela inválida." };
  const lateFee = money(input.lateFee), discount = money(input.discount), reason = text(input.reason);
  if (!Number.isFinite(lateFee) || !Number.isFinite(discount) || lateFee < 0 || discount < 0) return { ok: false, message: "Informe multa e desconto em reais (zero ou mais)." };
  if (reason.length < 5) return { ok: false, message: "Escreva a justificativa (mínimo de 5 caracteres)." };
  if (input.confirmNoEobraBoleto) {
    const review = await run("collection_review_import", { p_receivable: input.receivable, p_reason: `Sem boleto ativo no eObra, confirmado ao ajustar multa/desconto. ${reason}`.slice(0, 500) }, "");
    if (!review.ok) return review;
  }
  return run("collection_adjust_amount", { p_receivable: input.receivable, p_late_fee: lateFee, p_discount: discount, p_reason: reason }, "Multa e desconto salvos. O valor atualizado da parcela foi recalculado.");
}

export async function saveLateFeePolicy(input: { project: string; sale: string | null; percent: string | number | null; reason: string }): Promise<PanelResult> {
  if (!UUID.test(input.project)) return { ok: false, message: "Empreendimento inválido." };
  const percent = input.percent === null || input.percent === "" ? null : Number(String(input.percent).replace(",", "."));
  if (percent !== null && (!Number.isFinite(percent) || percent < 0 || percent > 20)) return { ok: false, message: "Informe a multa entre 0% e 20%." };
  return run("collection_save_late_fee_policy", { p_project: input.project, p_sale: uuidOrNull(input.sale), p_percent: percent === null ? null : Math.round(percent * 10000) / 10000, p_reason: text(input.reason) }, percent === null ? "Padrão de multa removido." : "Padrão de multa salvo.");
}

export async function reviewImportedInstallment(receivable: string, reason: string) {
  if (!UUID.test(receivable)) return { ok: false, message: "Parcela inválida." };
  return run("collection_review_import", { p_receivable: receivable, p_reason: text(reason) }, "Conferência registrada.");
}
export async function prepareInstallment(receivable: string) {
  if (!UUID.test(receivable)) return { ok: false, message: "Parcela inválida." };
  return run("collection_prepare", { p_receivable: receivable }, "Cobrança preparada. Nenhum boleto foi registrado ou enviado.");
}
export async function commandCharge(collection: string, action: string, reason: string) {
  if (!UUID.test(collection) || !["request", "suspend", "cancel"].includes(action)) return { ok: false, message: "Intervenção inválida." };
  return run("collection_command", { p_id: collection, p_action: action, p_reason: text(reason) || null }, "Intervenção registrada.");
}
export async function allocateEvidence(input: { collection: string; link: string; fee: string | null; reversal: string | null; reason: string }) {
  if (!UUID.test(input.collection) || !UUID.test(input.link)) return { ok: false, message: "Selecione o vínculo conciliado." };
  return run("collection_allocate", { p_id: input.collection, p_link: input.link, p_fee: uuidOrNull(input.fee), p_reversal: uuidOrNull(input.reversal), p_reason: text(input.reason) }, "Evidência vinculada.");
}
