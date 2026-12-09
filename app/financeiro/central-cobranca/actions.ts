"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireCompanyPermission } from "@/lib/workspace";

const PATH = "/financeiro/central-cobranca";
const value = (f: FormData, key: string) => String(f.get(key) ?? "").trim();
const nullable = (f: FormData, key: string) => value(f, key) || null;

async function execute(f: FormData, rpc: string, args: Record<string, unknown>) {
  const { supabase, companyId } = await requireCompanyPermission("receivables.manage");
  const { error } = await supabase.rpc(rpc, { p_company: companyId, ...args });
  revalidatePath(PATH);
  revalidatePath("/financeiro/contas-a-receber");
  revalidatePath("/financeiro/gestao-inadimplencias");
  const query = new URLSearchParams({ [error ? "error" : "success"]: error?.message ?? "Operação registrada." });
  for (const key of ["project", "account", "client", "unit", "status", "from", "to", "page"]) {
    if (f.has("filter_" + key)) query.set(key, value(f, "filter_" + key));
  }
  const detail = value(f, "receivable");
  if (detail) query.set("detail", detail);
  redirect(`${PATH}?${query}${detail ? "#detalhe" : ""}`);
}

export async function saveConfig(f: FormData) {
  await execute(f, "collection_config", { p_project: value(f, "project"), p_sale: nullable(f, "sale"), p_account: value(f, "account"), p_provider: value(f, "provider"), p_agreement: value(f, "agreement"), p_reason: nullable(f, "reason"), p_email: nullable(f, "email"), p_whatsapp: nullable(f, "whatsapp"), p_time: value(f, "reminder_time") });
}
export async function prepare(f: FormData) {
  await execute(f, "collection_prepare", { p_receivable: value(f, "receivable") });
}
export async function reviewImport(f: FormData) {
  await execute(f, "collection_review_import", { p_receivable: value(f, "receivable"), p_reason: value(f, "reason") });
}
export async function command(f: FormData) {
  await execute(f, "collection_command", { p_id: value(f, "collection"), p_action: value(f, "command"), p_reason: nullable(f, "reason") });
}
export async function allocate(f: FormData) {
  await execute(f, "collection_allocate", { p_id: value(f, "collection"), p_link: value(f, "link"), p_fee: nullable(f, "fee"), p_reversal: nullable(f, "reversal"), p_reason: value(f, "reason") });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const safeFilter = (s: string) => s.slice(0, 80).replace(/[,%()_*]/g, " ").trim();

export async function preparePeriod(f: FormData) {
  const { supabase, companyId } = await requireCompanyPermission("receivables.manage");
  const filters = new URLSearchParams();
  for (const key of ["project", "account", "client", "unit", "status", "from", "to"]) {
    filters.set(key, value(f, key));
  }
  const from = value(f, "from"), to = value(f, "to");
  const project = value(f, "project"), account = value(f, "account");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to ||
    (project !== "all" && !UUID.test(project)) || (account && !UUID.test(account))) {
    filters.set("error", "Selecione um período e empreendimento válidos.");
    redirect(`${PATH}?${filters}`);
  }
  const { data, error } = await supabase.rpc("collection_prepare_period", {
    p_company: companyId, p_project: project === "all" ? null : project,
    p_account: account || null, p_from: from, p_to: to,
    p_client: safeFilter(value(f, "client")), p_unit: safeFilter(value(f, "unit")),
    p_status: value(f, "status"),
  });
  revalidatePath(PATH);
  revalidatePath("/financeiro/contas-a-receber");
  revalidatePath("/financeiro/gestao-inadimplencias");
  if (error) filters.set("error", error.message);
  else {
    const result = data as { prepared: number; skipped: number; failures: Record<string, number> };
    const reasons = Object.entries(result.failures ?? {}).map(([reason, count]) => `${count}: ${reason}`).join(" · ");
    filters.set(result.skipped ? "error" : "success", `${result.prepared} cobrança(s) preparada(s); ${result.skipped} pendência(s). Nenhum boleto registrado ou enviado.${reasons ? " " + reasons : ""}`);
  }
  redirect(`${PATH}?${filters}`);
}

export async function saveChannels(f: FormData) {
  await execute(f, "collection_save_channels", { p_receivable: value(f, "receivable"), p_mode: value(f, "channel_mode") });
}
export async function adjustAmount(f: FormData) {
  await execute(f, "collection_adjust_amount", { p_receivable: value(f, "receivable"), p_late_fee: value(f, "late_fee"), p_discount: value(f, "discount"), p_reason: value(f, "reason") });
}
