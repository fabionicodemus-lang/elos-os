"use server";

import { createHash, randomUUID } from "node:crypto";
import { createSecureContext } from "node:tls";
import { createAuthAdminClient } from "@/lib/supabase/admin";
import { runSefazSync } from "@/lib/sefaz/sync";
import { parseNfeXml } from "@/lib/nfe-xml";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { encryptCertificatePassword } from "@/lib/sefaz-dfe";
import { requireCompanyPermission } from "@/lib/workspace";
import { importElectronicInvoice } from "./actions";

const PATH = "/financeiro/notas-eletronicas/sefaz";
function text(formData: FormData, key: string) { return String(formData.get(key) ?? "").trim(); }
function url(message: string, type: "success" | "error") { return `${PATH}?${new URLSearchParams({ [type]: message })}`; }
function cleanFileName(value: string) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_.-]+/g, "-").slice(0, 120) || "certificado.pfx"; }

export async function saveSefazConnection(formData: FormData) {
  const { supabase, companyId, projectId, userId } = await requireCompanyPermission("finance.invoices.manage");
  if (!projectId) redirect(url("Selecione uma obra antes de configurar a SEFAZ.", "error"));
  const project = await supabase.from("projects").select("legal_entity_id").eq("company_id", companyId).eq("id", projectId).maybeSingle();
  if (!project.data?.legal_entity_id) redirect(url("Vincule uma SPE ao empreendimento antes de configurar a SEFAZ.", "error"));
  const entity = await supabase.from("legal_entities").select("id,cnpj,state").eq("company_id", companyId).eq("id", project.data.legal_entity_id).maybeSingle();
  const taxId = String(entity.data?.cnpj ?? "").replace(/\D/g, "");
  if (taxId.length !== 14) redirect(url("Cadastre o CNPJ completo da SPE.", "error"));
  const state = text(formData, "state") || String(entity.data?.state ?? "");
  const stateCodes: Record<string, string> = { AC:"12",AL:"27",AP:"16",AM:"13",BA:"29",CE:"23",DF:"53",ES:"32",GO:"52",MA:"21",MT:"51",MS:"50",MG:"31",PA:"15",PB:"25",PR:"41",PE:"26",PI:"22",RJ:"33",RN:"24",RS:"43",RO:"11",RR:"14",SC:"42",SP:"35",SE:"28",TO:"17" };
  const stateCode = stateCodes[state.toUpperCase()];
  if (!stateCode) redirect(url("Informe a UF válida da SPE.", "error"));
  const certificate = formData.get("certificate");
  const password = String(formData.get("password") ?? "");
  const environment = text(formData, "environment") === "homologation" ? "homologation" : "production";
  if (!(certificate instanceof File) || certificate.size <= 0) redirect(url("Selecione o certificado A1 .pfx ou .p12.", "error"));
  if (certificate.size > 1024 * 1024) redirect(url("O certificado excede 1 MB.", "error"));
  if (!/\.(pfx|p12)$/i.test(certificate.name)) redirect(url("O certificado precisa ser A1 no formato .pfx ou .p12.", "error"));
  if (!password) redirect(url("Informe a senha do certificado A1.", "error"));
  let encryptedPassword: string;
  try { encryptedPassword = encryptCertificatePassword(password); }
  catch (error) { redirect(url(error instanceof Error ? error.message : "Falha ao proteger a senha do certificado.", "error")); }
  const certificateBytes = await certificate.arrayBuffer();
  try { createSecureContext({ pfx: Buffer.from(new Uint8Array(certificateBytes)), passphrase: password, minVersion: "TLSv1.2" }); }
  catch { redirect(url("Arquivo A1 inválido ou senha incorreta. Confira o .pfx/.p12 e tente novamente.", "error")); }
  const encryptedCertificate = encryptCertificatePassword(Buffer.from(new Uint8Array(certificateBytes)).toString("base64"));
  const admin = createAuthAdminClient();
  const hash = createHash("sha256").update(new Uint8Array(certificateBytes).join(",")).digest("hex");
  const storagePath = `${companyId}/${entity.data!.id}/${environment}/${hash.slice(0, 16)}-${randomUUID()}.enc`;
  const upload = await admin.storage.from("sefaz-certificates").upload(storagePath, new TextEncoder().encode(encryptedCertificate), { contentType: "application/octet-stream", upsert: false });
  if (upload.error) redirect(url(upload.error.message, "error"));
  const existing = await admin.from("finance_sefaz_connections").select("id,certificate_storage_path").eq("company_id", companyId).eq("legal_entity_id", entity.data!.id).eq("environment", environment).maybeSingle();
  const saved = await admin.from("finance_sefaz_connections").upsert({ company_id: companyId, legal_entity_id: entity.data!.id, environment, state_code: stateCode, tax_id: taxId, certificate_storage_path: storagePath, certificate_file_name: cleanFileName(certificate.name), certificate_password_encrypted: encryptedPassword, status: "active", certificate_encrypted: true, auto_sync: text(formData, "auto_sync") === "1", updated_by: userId, created_by: userId, updated_at: new Date().toISOString() }, { onConflict: "company_id,legal_entity_id,environment" }).select("id").single();
  if (saved.error) { await admin.storage.from("sefaz-certificates").remove([storagePath]); redirect(url(saved.error.message, "error")); }
  if (existing.data?.certificate_storage_path && existing.data.certificate_storage_path !== storagePath) await admin.storage.from("sefaz-certificates").remove([existing.data.certificate_storage_path]);
  revalidatePath(PATH);
  let message = "Certificado A1 salvo com segurança.";
  try { message += " " + (await runSefazSync(admin, saved.data.id, userId)).message; }
  catch (error) { redirect(url(error instanceof Error ? error.message : "Certificado salvo; primeira consulta pendente.", "error")); }
  revalidatePath(PATH);
  redirect(url(message, "success"));
}

export async function syncSefazDocuments(formData: FormData) {
  const { supabase, companyId, projectId, userId } = await requireCompanyPermission("finance.invoices.manage");
  if (!projectId) redirect(url("Selecione uma obra.", "error"));
  const project = await supabase.from("projects").select("legal_entity_id").eq("company_id", companyId).eq("id", projectId).maybeSingle();
  if (!project.data?.legal_entity_id) redirect(url("O empreendimento não possui SPE vinculada.", "error"));
  const environment = text(formData, "environment") === "homologation" ? "homologation" : "production";
  const connectionResult = await supabase.from("finance_sefaz_connections").select("id").eq("company_id", companyId).eq("legal_entity_id", project.data.legal_entity_id).eq("environment", environment).neq("status", "inactive").maybeSingle();
  if (!connectionResult.data) redirect(url("Configure o certificado A1 antes de sincronizar.", "error"));
  const connection = connectionResult.data;
  let message: string;
  try { message = (await runSefazSync(createAuthAdminClient(), connection.id, userId)).message; }
  catch (error) { redirect(url(error instanceof Error ? error.message : "Falha ao consultar a SEFAZ.", "error")); }
  revalidatePath(PATH);
  redirect(url(message, "success"));
}

export async function importSefazDocument(formData: FormData) {
  const documentId = text(formData, "document_id");
  const { supabase, companyId, projectId } = await requireCompanyPermission("finance.invoices.manage");
  if (!projectId) redirect(url("Selecione uma obra.", "error"));
  const document = await supabase.from("finance_sefaz_documents").select("id,legal_entity_id,access_key,xml_storage_path,processing_status,project_id,origin_kind,origin_id").eq("company_id", companyId).eq("id", documentId).maybeSingle();
  if (!document.data?.xml_storage_path) redirect(url("Este registro ainda não possui o XML completo liberado pela SEFAZ.", "error"));
  if (document.data.processing_status === "imported") redirect(url("Este documento já foi importado.", "error"));
  const project = await supabase.from("projects").select("legal_entity_id").eq("company_id", companyId).eq("id", projectId).maybeSingle();
  if (project.data?.legal_entity_id !== document.data.legal_entity_id) redirect(url("Selecione uma obra vinculada à SPE destinatária desta NF-e.", "error"));
  if (!document.data.origin_kind || document.data.project_id !== projectId) redirect(url("Confirme a origem da nota nesta obra antes de importar.", "error"));
  const downloaded = await supabase.storage.from("sefaz-dfe").download(document.data.xml_storage_path);
  if (downloaded.error || !downloaded.data) redirect(url(downloaded.error?.message ?? "XML não encontrado.", "error"));
  const importData = new FormData();
  importData.set("xml_file", new File([await downloaded.data.arrayBuffer()], `${document.data.access_key || document.data.id}.xml`, { type: "application/xml" }));
  importData.set("create_supplier", "1");
  importData.set("items_json", "[]");
  const parsed = parseNfeXml(await downloaded.data.text());
  const due = text(formData, "due_date");
  const installments = parsed.installments.length ? parsed.installments.map((row) => ({ number: row.number, due_date: row.dueDate, amount: row.amount, payment_method: row.paymentMethod })) : due ? [{ number: "1/1", due_date: due, amount: parsed.totals.invoice, payment_method: "Não informado" }] : [];
  if (!installments.length) redirect(url("Informe o vencimento: esta NF-e não informa duplicatas no XML.", "error"));
  importData.set("installments_json", JSON.stringify(installments));
  if (document.data.origin_kind === "purchase_order") importData.set("order_id", document.data.origin_id);
  importData.set("sefaz_document_id", document.data.id);
  await importElectronicInvoice(importData);
}

export async function confirmSefazOrigin(formData: FormData) {
  const { supabase, projectId } = await requireCompanyPermission("finance.invoices.manage");
  if (!projectId) redirect(url("Selecione uma obra.", "error"));
  const documentId = text(formData, "document_id");
  const result = await supabase.rpc("confirm_sefaz_origin", { p_document_id: documentId, p_project_id: projectId, p_kind: text(formData, "origin_kind"), p_origin_id: text(formData, "origin_id") || null });
  if (result.error) redirect(url(result.error.message, "error"));
  revalidatePath(PATH);
  redirect(`${PATH}?${new URLSearchParams({ document: documentId, page: String(Math.max(1, Number(text(formData, "page")) || 1)), environment: text(formData, "environment") === "homologation" ? "homologation" : "production", success: "Origem confirmada. Confira a nota antes de importar e aprovar." })}`);
}
