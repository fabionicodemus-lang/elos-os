import { Fragment } from "react";
import Link from "next/link";
import { requireCompanyPermission } from "@/lib/workspace";
import { parseNfeXml, type ParsedNfe } from "@/lib/nfe-xml";
import { confirmSefazOrigin, importSefazDocument, saveSefazConnection, syncSefazDocuments } from "./sefaz-actions";
import { SefazRefresh, SefazSubmit } from "./sefaz-submit";

type Connection = { id: string; environment: string; certificate_file_name: string; last_nsu: string; max_nsu: string; last_sync_at: string | null; next_sync_at: string; last_status_message: string | null; status: string; auto_sync: boolean };
type Document = { id: string; nsu: string; schema_name: string; access_key: string | null; issuer_tax_id: string | null; issuer_name: string | null; issue_datetime: string | null; total_amount: number | null; document_kind: string; processing_status: string; xml_storage_path: string | null; imported_invoice_id: string | null; origin_kind: string | null; origin_id: string | null; origin_label: string | null; project_id: string | null; sefaz_document_status: string | null };
type Candidate = { kind: string; id: string; label: string; description: string; amount: number; source_date: string | null; status: string; score: number; reasons: string[] };
const PATH = "/financeiro/notas-eletronicas/sefaz";
const ORIGINS: Record<string, string> = { purchase_order: "Pedido de compra", contract: "Contrato", work_order: "Ordem de serviço", none: "Sem solicitação vinculada" };
function dateTime(value: string | null) { return value ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(value)) : "—"; }
function money(value: number | null) { return value == null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value); }
function taxId(value: string | null) { const raw = String(value ?? "").replace(/\D/g, ""); return raw.length === 14 ? raw.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : value || "—"; }

export async function SefazImporter({ legalEntityId, legalEntityName, legalEntityCnpj, legalEntityState, canManage, selectedDocumentId, page = 1, environment = "production" }: {
  legalEntityId: string | null; legalEntityName: string | null; legalEntityCnpj: string | null; legalEntityState: string | null; canManage: boolean; selectedDocumentId?: string; page?: number; environment?: string;
}) {
  const { supabase, companyId, projectId } = await requireCompanyPermission("finance.invoices.view");
  if (!legalEntityId || !projectId) return <section className="sefaz-empty"><strong>Vincule a SPE à obra</strong><p>O CNPJ da SPE identifica quais notas o Elos OS deve consultar.</p></section>;
  const env = environment === "homologation" ? "homologation" : "production";
  const currentPage = Math.max(1, Math.floor(Number.isFinite(page) ? page : 1));
  const href = (params: Record<string, string>) => `${PATH}?${new URLSearchParams({ environment: env, page: String(currentPage), ...params })}`;
  const connectionsResult = await supabase.from("finance_sefaz_connections").select("id,environment,certificate_file_name,last_nsu,max_nsu,last_sync_at,next_sync_at,last_status_message,status,auto_sync").eq("company_id", companyId).eq("legal_entity_id", legalEntityId);
  if (connectionsResult.error) return <section className="sefaz-empty"><strong>Não foi possível carregar a integração fiscal</strong><p>Tente novamente. Se persistir, a configuração precisa ser verificada pela administração.</p></section>;
  const connection = ((connectionsResult.data ?? []) as Connection[]).find((row) => row.environment === env);
  const documentsResult = connection ? await supabase.from("finance_sefaz_documents").select("id,nsu,schema_name,access_key,issuer_tax_id,issuer_name,issue_datetime,total_amount,document_kind,processing_status,xml_storage_path,imported_invoice_id,origin_kind,origin_id,origin_label,project_id,sefaz_document_status", { count: "exact" }).eq("company_id", companyId).eq("legal_entity_id", legalEntityId).eq("connection_id", connection.id).order("first_seen_at", { ascending: false }).order("id").range((currentPage - 1) * 30, currentPage * 30 - 1) : { data: [], count: 0, error: null };
  const documents = (documentsResult.data ?? []) as Document[];
  const selected = documents.find((row) => row.id === selectedDocumentId);
  let candidates: Candidate[] = [], candidateError = "", xmlError = "";
  let parsed: ParsedNfe | null = null;
  if (selected && selected.document_kind !== "event" && selected.processing_status !== "imported") {
    const result = await supabase.rpc("sefaz_origin_candidates", { p_document_id: selected.id, p_project_id: projectId }).range(0, 99);
    if (result.error) candidateError = "Não foi possível verificar as origens. Tente novamente; isso não significa ausência de solicitação.";
    else candidates = (result.data ?? []) as Candidate[];
    if (selected.xml_storage_path) {
      const xml = await supabase.storage.from("sefaz-dfe").download(selected.xml_storage_path);
      if (xml.data && !xml.error) { try { parsed = parseNfeXml(await xml.data.text()); } catch { xmlError = "O XML recebido não pôde ser interpretado. Importação indisponível."; } }
      else xmlError = "Não foi possível carregar o XML. Tente novamente.";
    }
  }
  const ready = (process.env.SEFAZ_CERTIFICATE_SECRET?.trim().length ?? 0) >= 24 && !!(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
  const waiting = !!connection && new Date(connection.next_sync_at).getTime() > Date.now();
  return <section className="sefaz-importer"><SefazRefresh />
    <header className="sefaz-head"><div><span>Integração fiscal</span><h2>Notas recebidas · SEFAZ</h2><p>{legalEntityName} · {taxId(legalEntityCnpj)} · {legalEntityState || "UF pendente"}</p><p>NF-e de mercadorias emitidas para este CNPJ. NFS-e de serviços exige integração própria.</p></div>
      {canManage ? <div className="sefaz-head-actions">
        {connection ? <form action={syncSefazDocuments}><input type="hidden" name="environment" value={env} /><SefazSubmit disabled={waiting} pending="Consultando…">Consultar agora</SefazSubmit></form> : null}
        <details className="sefaz-config" open={!connection}><summary>{connection ? "Trocar certificado A1" : "Cadastrar certificado A1"}</summary><form action={saveSefazConnection}>
          <label>Ambiente<select name="environment" defaultValue={env}><option value="production">Produção · notas reais</option><option value="homologation">Homologação · testes</option></select></label>
          <label>UF da SPE<input name="state" defaultValue={legalEntityState ?? ""} maxLength={2} required /></label>
          <label>Certificado A1 (.pfx ou .p12)<input type="file" name="certificate" accept=".pfx,.p12" required /></label>
          <label>Senha do certificado<input type="password" name="password" autoComplete="new-password" required /></label>
          <label className="sefaz-check"><input type="checkbox" name="auto_sync" value="1" defaultChecked /> Consultar novas notas automaticamente em produção</label>
          <SefazSubmit disabled={!ready} pending="Validando e conectando…">Salvar e conectar à SEFAZ</SefazSubmit>
          <small>{ready ? "Arquivo e senha protegidos por criptografia. A primeira consulta será feita após o cadastro." : "A configuração segura do servidor está pendente. O cadastro será liberado após a ativação."}</small>
        </form></details>
      </div> : null}
    </header>
    <nav className="sefaz-navigation"><Link href={href({ environment: "production", page: "1" })}>Produção</Link><Link href={href({ environment: "homologation", page: "1" })}>Homologação</Link><strong>{env === "production" ? "Notas reais" : "Ambiente de testes"}</strong></nav>
    <div className="sefaz-kpis">
      <article><span>Documentos recebidos</span><strong>{documentsResult.count ?? 0}</strong><small>notas, resumos e eventos</small></article>
      <article><span>Certificado A1</span><strong>{connection ? "Cadastrado" : "Pendente"}</strong><small>{connection?.certificate_file_name || "Envie o A1 da SPE"}</small></article>
      <article><span>Consulta automática</span><strong>{connection?.auto_sync && env === "production" ? "Ativa" : "Desativada"}</strong><small>continua consultando sem abrir a tela</small></article>
      <article><span>Última consulta</span><strong>{dateTime(connection?.last_sync_at ?? null)}</strong><small>{connection?.last_status_message || "Aguardando certificado"}</small></article>
      <article><span>Próxima consulta permitida</span><strong>{connection ? waiting ? dateTime(connection.next_sync_at) : "Disponível" : "—"}</strong><small>intervalo controlado pela SEFAZ</small></article>
    </div>
    {connection?.last_status_message ? <div className={`auth-message ${connection.status === "error" ? "error" : "success"}`}>{connection.last_status_message}</div> : null}
    {documentsResult.error ? <div className="auth-message error">Não foi possível carregar as notas. Tente novamente.</div> : !documents.length ? <div className="sefaz-empty"><strong>{connection ? "Nenhuma nota disponível nesta página" : "Tudo começa pelo certificado da SPE"}</strong><p>{connection ? "As notas aparecerão aqui conforme forem distribuídas pela SEFAZ." : "Cadastre o A1 e a senha para conectar e buscar as notas destinadas ao CNPJ acima."}</p></div> : null}
    {documents.length ? <div className="sefaz-table-wrap"><table className="sefaz-table"><thead><tr><th>Nota</th><th>Fornecedor</th><th>Emissão</th><th>Valor</th><th>Documento</th><th>Origem</th><th>Ação</th></tr></thead><tbody>
      {documents.map((document) => <Fragment key={document.id}><tr className={selected?.id === document.id ? "sefaz-selected" : ""}>
        <td><Link href={href({ document: document.id })}><strong>{document.access_key ? `NF-e ${Number(document.access_key.slice(25, 34))}` : `NSU ${document.nsu}`}</strong></Link><small>{document.access_key || document.schema_name}</small></td>
        <td><strong>{document.issuer_name || "Emitente não informado"}</strong><small>{taxId(document.issuer_tax_id)}</small></td><td>{dateTime(document.issue_datetime)}</td><td>{money(document.total_amount)}</td>
        <td><span className={`sefaz-kind ${document.document_kind}`}>{document.document_kind === "full_xml" ? "XML completo" : document.document_kind === "event" ? "Evento" : "Resumo · aguardando XML"}</span></td>
        <td>{document.origin_kind ? <><strong>{ORIGINS[document.origin_kind]}</strong><small>{document.origin_label}</small></> : "A conferir"}</td>
        <td>{document.imported_invoice_id ? <Link href={`/financeiro/notas-eletronicas?invoice=${document.imported_invoice_id}`}>Abrir nota importada</Link> : <Link className="table-action" href={href({ document: document.id })}>Conferir origem</Link>}</td>
      </tr>{selected?.id === document.id ? <tr><td colSpan={7}><section className="sefaz-origin-panel">
        <div className="section-heading"><div><span>Conferência da nota</span><h3>Origem da solicitação</h3></div><Link href={href({})}>Fechar detalhes</Link></div>
        <p>As sugestões comparam o CPF/CNPJ do fornecedor, a obra, o valor e, quando disponível, o número do pedido no XML. Confirme a correspondência antes de aplicar.</p>
        {document.document_kind === "event" ? <p>Este registro é um evento fiscal, não uma nova nota para vincular.</p> : document.processing_status === "imported" ? <p>Nota já importada. A origem está preservada no registro da NF-e.</p> : <>
          {candidateError ? <div className="auth-message error">{candidateError}</div> : candidates.length ? <div className="sefaz-candidates">{candidates.map((candidate) => <article key={`${candidate.kind}:${candidate.id}`}>
            <div><span>{ORIGINS[candidate.kind]} · {candidate.score >= 70 ? "Maior correspondência" : "Possível origem"}</span><h4>{candidate.label} · {candidate.description}</h4><strong>{money(candidate.amount)}</strong><p>{candidate.reasons.join(" · ")}</p></div>
            {canManage ? <form action={confirmSefazOrigin}><input type="hidden" name="page" value={currentPage} /><input type="hidden" name="environment" value={env} /><input type="hidden" name="document_id" value={document.id} /><input type="hidden" name="origin_kind" value={candidate.kind} /><input type="hidden" name="origin_id" value={candidate.id} /><SefazSubmit pending="Aplicando…">{document.origin_id === candidate.id && document.project_id === projectId ? "Origem aplicada" : "Aplicar como origem"}</SefazSubmit></form> : null}
          </article>)}</div> : <div className="sefaz-empty"><strong>Nenhum pedido, contrato ou OS compatível encontrado nesta obra</strong><p>Não foi localizada uma origem com o mesmo CPF/CNPJ do emitente. Confira os cadastros e a obra selecionada antes de registrar como sem solicitação vinculada.</p></div>}
          {canManage && !candidateError ? <form action={confirmSefazOrigin}><input type="hidden" name="page" value={currentPage} /><input type="hidden" name="environment" value={env} /><input type="hidden" name="document_id" value={document.id} /><input type="hidden" name="origin_kind" value="none" /><SefazSubmit pending="Registrando…">Registrar sem solicitação vinculada</SefazSubmit></form> : null}
          {document.origin_kind ? <p><strong>Origem confirmada:</strong> {ORIGINS[document.origin_kind]} · {document.origin_label}{document.project_id !== projectId ? " · vinculada em outra obra desta SPE; confirme a obra correta antes de importar." : ""}</p> : null}
          {parsed ? <details><summary>Itens e parcelas do XML · {parsed.items.length} item(ns)</summary><ul>{parsed.items.map((item) => <li key={item.lineNumber}>{item.description} · {item.quantity} {item.unit} · {money(item.totalAmount)}</li>)}</ul><p>{parsed.installments.length ? `${parsed.installments.length} parcela(s) informada(s) no XML; os vencimentos serão preservados.` : "Sem duplicatas no XML. Informe o vencimento para preparar a conferência financeira."}</p></details> : <p>{xmlError || "A SEFAZ entregou apenas o resumo. O XML completo pode depender de manifestação do destinatário. A consulta não confirma a operação fiscal automaticamente."}</p>}
          {canManage && parsed && document.origin_kind && document.project_id === projectId ? <form action={importSefazDocument} className="sefaz-import-form"><input type="hidden" name="document_id" value={document.id} />{!parsed.installments.length ? <label>Vencimento da parcela<input type="date" name="due_date" required /></label> : null}<SefazSubmit pending="Importando…">Importar para conferência</SefazSubmit><small>A importação preserva a origem. As parcelas só são geradas após a aprovação da NF-e.</small></form> : null}
        </>}
      </section></td></tr> : null}</Fragment>)}
    </tbody></table></div> : null}
    <nav className="sefaz-navigation">{currentPage > 1 ? <Link href={href({ page: String(currentPage - 1) })}>← Anterior</Link> : null}<span>Página {currentPage} · {documentsResult.count ?? 0} documento(s)</span>{currentPage * 30 < (documentsResult.count ?? 0) ? <Link href={href({ page: String(currentPage + 1) })}>Próxima →</Link> : null}</nav>
  </section>;
}
