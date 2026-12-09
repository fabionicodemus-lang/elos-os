import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptCertificatePassword, distributeDfe } from "@/lib/sefaz-dfe";
import { nextSefazSync, sefazStatusMessage } from "./policy";

/** Called only after a company permission check or authenticated production cron. */
export async function runSefazSync(db: SupabaseClient, connectionId: string, userId: string | null = null) {
  const token = randomUUID();
  const lease = await db.rpc("claim_sefaz_sync", { p_connection_id: connectionId, p_token: token });
  if (lease.error) throw new Error("Não foi possível reservar a consulta SEFAZ.");
  const connection = lease.data?.[0];
  if (!connection) return { skipped: true, message: "Consulta em andamento ou aguardando o intervalo da SEFAZ. Confira a próxima consulta na tela." };
  const log = await db.from("finance_sefaz_sync_logs").insert({ company_id: connection.company_id, legal_entity_id: connection.legal_entity_id, connection_id: connection.id, start_nsu: connection.last_nsu, status: "running", created_by: userId }).select("id").single();
  let remoteResponded = false;
  let receivedStatus: string | null = null;
  try {
    if (log.error) throw new Error("Não foi possível registrar o início da consulta.");
    const certificate = await db.storage.from("sefaz-certificates").download(connection.certificate_storage_path);
    if (certificate.error || !certificate.data) throw new Error("Certificado A1 não encontrado. Cadastre novamente o arquivo.");
    const pfx = connection.certificate_encrypted
      ? Uint8Array.from(Buffer.from(decryptCertificatePassword(await certificate.data.text()), "base64")).buffer
      : await certificate.data.arrayBuffer();
    const response = await distributeDfe({ environment: connection.environment, stateCode: connection.state_code, taxId: connection.tax_id, lastNsu: connection.last_nsu, pfx, passphrase: decryptCertificatePassword(connection.certificate_password_encrypted) });
    remoteResponded = true;
    receivedStatus = response.statusCode;
    let full = 0;
    for (const document of response.documents) {
      let storagePath: string | null = null;
      if (document.isFullXml) {
        storagePath = `${connection.company_id}/${connection.legal_entity_id}/${connection.environment}/${document.accessKey || `nsu-${document.nsu}`}-${document.nsu}.xml`;
        const upload = await db.storage.from("sefaz-dfe").upload(storagePath, new TextEncoder().encode(document.xml), { contentType: "application/xml", upsert: true });
        if (upload.error) throw new Error("Falha ao guardar o XML. A consulta será retomada sem avançar o NSU.");
        full++;
      }
      const saved = await db.from("finance_sefaz_documents").upsert({ company_id: connection.company_id, legal_entity_id: connection.legal_entity_id, connection_id: connection.id, nsu: document.nsu, schema_name: document.schema, access_key: document.accessKey, issuer_tax_id: document.issuerTaxId, issuer_name: document.issuerName, issue_datetime: document.issueDateTime, total_amount: document.totalAmount, sefaz_document_status: document.documentStatus, document_kind: document.isFullXml ? "full_xml" : /evento/i.test(document.schema) ? "event" : "summary", xml_storage_path: storagePath, raw_summary: { schema: document.schema, status: document.documentStatus, purchase_references: document.purchaseReferences }, updated_at: new Date().toISOString() }, { onConflict: "connection_id,nsu,schema_name" });
      // A repeated full XML can have a new NSU. Verify the existing key before advancing.
      if (saved.error?.code === "23505" && document.isFullXml && document.accessKey) {
        const previous = await db.from("finance_sefaz_documents").select("id").eq("company_id", connection.company_id).eq("legal_entity_id", connection.legal_entity_id).eq("access_key", document.accessKey).eq("document_kind", "full_xml").eq("connection_id", connection.id).maybeSingle();
        if (previous.error || !previous.data) throw new Error("Conflito ao guardar o XML recebido. NSU preservado.");
      } else if (saved.error) throw new Error("Falha ao guardar documento recebido. NSU preservado.");
    }
    const message = sefazStatusMessage(response.statusCode, response.documents.length, full);
    const finished = new Date().toISOString();
    const updated = await db.from("finance_sefaz_connections").update({ last_nsu: response.statusCode === "656" ? connection.last_nsu : response.lastNsu, max_nsu: response.maxNsu, last_sync_at: finished, next_sync_at: nextSefazSync(response.statusCode, response.lastNsu, response.maxNsu), last_status_code: response.statusCode, last_status_message: message, status: response.statusCode === "656" ? "error" : "active", sync_token: null, sync_locked_until: null, updated_at: finished }).eq("id", connection.id).eq("sync_token", token).select("id").single();
    if (updated.error) throw new Error("Falha ao salvar o progresso da consulta.");
    await db.from("finance_sefaz_sync_logs").update({ finished_at: finished, final_nsu: response.lastNsu, max_nsu: response.maxNsu, status_code: response.statusCode, status_message: response.statusMessage, documents_received: response.documents.length, full_xml_received: full, status: response.statusCode === "656" ? "error" : "success" }).eq("id", log.data.id);
    return { skipped: false, message };
  } catch (error) {
    // Avoid exposing native TLS details, certificate material or provider payloads.
    const message = error instanceof Error && /^(Falha|Não foi|Certificado|SEFAZ \d|A consulta à SEFAZ)/.test(error.message) ? error.message : "Não foi possível conectar à SEFAZ. Confira o certificado A1, sua senha, validade e CNPJ; tente novamente após o intervalo indicado.";
    await db.from("finance_sefaz_connections").update({ status: "error", last_sync_at: new Date().toISOString(), next_sync_at: new Date(Date.now() + 65 * 60_000).toISOString(), last_status_code: receivedStatus, last_status_message: message, sync_token: null, sync_locked_until: null, updated_at: new Date().toISOString() }).eq("id", connection.id).eq("sync_token", token);
    if (log.data?.id) await db.from("finance_sefaz_sync_logs").update({ finished_at: new Date().toISOString(), status: "error", error_message: message, status_message: remoteResponded ? "Resposta recebida; NSU preservado para recuperação." : null }).eq("id", log.data.id);
    throw new Error(message);
  }
}
