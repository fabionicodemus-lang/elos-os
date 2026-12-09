"use client";

import { Fragment, useCallback, useEffect, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { adjustedTotal, lateFeeBase, resolveLateFeePolicy, suggestLateFee } from "@/lib/finance/late-fee.mjs";
import {
  adjustInstallment, allocateEvidence, commandCharge, loadCollectionDetail, prepareInstallment,
  reviewImportedInstallment, saveClientChannels, saveLateFeePolicy,
  type CollectionDetail, type PanelResult,
} from "./detail-actions";
import { channelLabels, dateBR, instant, isImported, money, statusLabel } from "./format";

export type CollectionListRow = {
  receivable_id: string; client_name: string | null; unit_code: string | null; project_name: string | null;
  description: string | null; due_date: string | null; adjusted_amount: number | null; paid_amount: number | null;
  balance: number | null; suspended: boolean | null; collection_status: string | null; collection_id: string | null;
  source_system: string | null; import_reviewed: boolean | null; bank_account_id: string | null;
};
type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const two = (v: number) => v.toFixed(2);
const percentBR = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 4 })}%`;

// Reabrir a mesma parcela mostra o último resultado na hora e atualiza em seguida.
const cache = new Map<string, CollectionDetail>();

export function CollectionRows({ rows, accountLabels, initialDetail }: { rows: CollectionListRow[]; accountLabels: Record<string, string>; initialDetail: string | null }) {
  const [openId, setOpenId] = useState<string | null>(rows.some((r) => r.receivable_id === initialDetail) ? initialDetail : null);
  const toggle = (id: string) => {
    const next = openId === id ? null : id;
    setOpenId(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("detail", next); else url.searchParams.delete("detail");
    url.searchParams.delete("charge");
    window.history.replaceState(null, "", url.toString());
  };
  return <tbody>{rows.map((r) => {
    const open = openId === r.receivable_id;
    return <Fragment key={r.receivable_id}>
      <tr aria-expanded={open} className={open ? "collection-row-open" : undefined}>
        <td>{r.client_name} · {r.unit_code}<br /><small>{r.project_name}</small></td>
        <td>{r.description}</td><td>{dateBR(r.due_date)}</td><td>{money(r.adjusted_amount)}</td><td>{money(r.paid_amount)}</td><td>{money(r.balance)}</td>
        <td>{r.suspended ? "Suspensa · " : ""}{statusLabel(r.collection_status)}{isImported(r.source_system) && !r.import_reviewed && !r.collection_id ? " · Conferir eObra" : ""}</td>
        <td>{(r.bank_account_id && accountLabels[r.bank_account_id]) || "—"}</td>
        <td><button type="button" className="table-action" aria-controls={`detalhe-${r.receivable_id}`} onClick={() => toggle(r.receivable_id)}>{open ? "Fechar" : "Detalhes"}</button></td>
      </tr>
      {open ? <tr className="collection-detail-row"><td colSpan={9}><CollectionDetailPanel receivableId={r.receivable_id} onClose={() => toggle(r.receivable_id)} /></td></tr> : null}
    </Fragment>;
  })}</tbody>;
}

function CollectionDetailPanel({ receivableId, onClose }: { receivableId: string; onClose: () => void }) {
  const router = useRouter();
  const [chargeId, setChargeId] = useState<string | null>(null);
  const key = `${receivableId}:${chargeId ?? ""}`;
  const [loaded, setLoaded] = useState<{ key: string; data?: CollectionDetail; error?: string } | null>(() => cache.has(key) ? { key, data: cache.get(key) } : null);
  const [notice, setNotice] = useState<PanelResult | null>(null);
  const [pending, startTransition] = useTransition();

  const fetchDetail = useCallback(async () => {
    const result = await loadCollectionDetail(receivableId, chargeId);
    if (result.data) cache.set(key, result.data);
    return { key, ...result };
  }, [receivableId, chargeId, key]);
  useEffect(() => {
    let alive = true;
    fetchDetail().then((next) => { if (alive) setLoaded(next); }, () => { if (alive) setLoaded({ key, error: "Não foi possível carregar a parcela. Tente novamente." }); });
    return () => { alive = false; };
  }, [fetchDetail, key]);
  const load = async () => setLoaded(await fetchDetail());

  const act = (fn: () => Promise<PanelResult>) => startTransition(async () => {
    const result = await fn();
    setNotice(result);
    if (result.ok) { await load(); router.refresh(); }
  });

  const current = loaded?.key === key ? loaded : cache.has(key) ? { key, data: cache.get(key) } : null;
  const data = current?.data;
  const title = data ? `${str(data.item.client_name)} · ${str(data.item.unit_code)} · ${str(data.item.description)}` : "Detalhes da parcela";
  return <section id={`detalhe-${receivableId}`} className="collection-detail" aria-busy={!data || pending}>
    <header className="collection-detail-head">
      <div><h2>{title}</h2>{data ? <p>{statusLabel(str(data.item.receivable_status))} · saldo {money(data.item.balance)} · vence {dateBR(str(data.item.due_date))}</p> : null}</div>
      <button type="button" className="table-action" onClick={onClose}>Fechar detalhes</button>
    </header>
    {notice ? <div className={`auth-message workspace-message${notice.ok ? "" : " error"}`} role="status">{notice.message}</div> : null}
    {current?.error ? <div className="auth-message workspace-message error">{current.error}</div>
      : !data ? <div className="collection-detail-loading" role="status"><span /><span /><span /><p>Carregando a parcela…</p></div>
      : <DetailBody data={data} act={act} pending={pending} setChargeId={setChargeId} />}
  </section>;
}

type Act = (fn: () => Promise<PanelResult>) => void;
const onForm = (handler: (form: FormData) => void) => (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); handler(new FormData(event.currentTarget)); };

function DetailBody({ data, act, pending, setChargeId }: { data: CollectionDetail; act: Act; pending: boolean; setChargeId: (id: string | null) => void }) {
  const item = data.item;
  const id = str(item.receivable_id);
  const cid = data.selectedChargeId;
  const imported = isImported(item.source_system);
  const openTitle = item.receivable_status === "open";
  return <>
    <div className="collection-detail-grid">
      <AmountCard data={data} act={act} pending={pending} />
      <section className="collection-card">
        <h3>Preferência de envio do cliente</h3>
        <p className="collection-muted">E-mail: {data.contact?.email || "não cadastrado"} · WhatsApp: {data.contact?.phone || "não cadastrado"}</p>
        {data.channelError ? <p>Não foi possível carregar a preferência de envio.</p>
          : data.canManage && item.client_id ? <form className="collection-form" onSubmit={onForm((f) => act(() => saveClientChannels(id, str(f.get("channel_mode")))))}>
            <label>Enviar cobranças por<select name="channel_mode" defaultValue={data.channelMode ?? "default"}>{Object.entries(channelLabels).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
            <button type="submit" className="elos-button primary" disabled={pending}>Salvar padrão do cliente</button>
          </form> : <p>{channelLabels[data.channelMode ?? "default"]}</p>}
        <small className="collection-muted">Vale para as parcelas deste cliente neste empreendimento. Somente canais habilitados e homologados podem enviar.</small>
      </section>
    </div>

    {data.events.length ? <details className="collection-section"><summary>Histórico de alterações da parcela</summary><ul>{data.events.map((e) => {
      const after = (e.after_values ?? {}) as Record<string, unknown>;
      return <li key={str(e.id)}>{instant(str(e.created_at))} · {e.kind === "channels" ? "Envio: " + (channelLabels[str(after.mode)] ?? str(after.mode)) : `Multa ${money(after.late_fee)} · Desconto ${money(after.discount)} · Atualizado ${money(after.total)}`} · {str(e.reason)}</li>;
    })}</ul></details> : null}

    {imported ? <section className="collection-section"><h3>Importação eObra</h3><p className="collection-muted">Correção preservada. {item.import_reviewed ? "Conferência de boleto registrada." : "Ainda sem conferência de boleto ativo no eObra."}</p>
      {data.importRecords.map((r) => <p key={r.external_id}>{r.external_id} · Boleto: {r.bank_identifier ?? "não informado"} · Convênio: {r.bank_agreement ?? "não informado"}</p>)}
      {data.canManage && !item.import_reviewed && !cid && openTitle ? <form className="collection-form inline" onSubmit={onForm((f) => act(() => reviewImportedInstallment(id, str(f.get("reason")))))}>
        <label>Evidência de inexistência de boleto ativo<input name="reason" minLength={15} required placeholder="Ex.: consultado no eObra em 09/12, sem boleto ativo" /></label>
        <button type="submit" className="elos-button" disabled={pending}>Registrar conferência</button>
      </form> : null}
    </section> : null}

    {data.charges.length > 1 ? <section className="collection-section"><h3>Versões da cobrança</h3><div className="collection-chips">{data.charges.map((c) => <button type="button" key={str(c.id)} className={`table-action${c.id === cid ? " active" : ""}`} onClick={() => setChargeId(str(c.id))}>{dateBR(str(c.due_date))} · {money(c.amount)} · {statusLabel(str(c.status))}</button>)}</div></section> : null}

    {data.canManage && (!cid || item.collection_status === "cancelled") && openTitle ? <div className="collection-actions"><button type="button" className="elos-button primary" disabled={pending} onClick={() => act(() => prepareInstallment(id))}>Preparar cobrança</button></div> : null}

    {data.charge ? <ChargeSection data={data} act={act} pending={pending} /> : null}
  </>;
}

function AmountCard({ data, act, pending }: { data: CollectionDetail; act: Act; pending: boolean }) {
  const c = data.components;
  if (!c) return <section className="collection-card"><h3>Valor, multa e desconto</h3><p>Componentes financeiros indisponíveis.</p></section>;
  // Remonta o editor quando os valores gravados mudam (após salvar).
  const version = [c.late_fee_amount, c.discount_amount, c.adjusted_amount, c.paid_amount].join("|");
  return <AmountEditor key={version} data={data} act={act} pending={pending} />;
}

function AmountEditor({ data, act, pending }: { data: CollectionDetail; act: Act; pending: boolean }) {
  const item = data.item, c = data.components as Row;
  const policy = data.policyError ? null : resolveLateFeePolicy(data.policies, str(item.sale_id) || null);
  const suggestion = suggestLateFee({ components: c, dueDate: str(item.due_date), today: data.today, policy });
  const currentFee = num(c.late_fee_amount), currentDiscount = num(c.discount_amount);
  const prefill = currentFee === 0 && suggestion.reason === "ok" && (suggestion.amount ?? 0) > 0;
  const sourceText = policy?.source === "contract" ? `contrato${data.saleLabel ? " " + data.saleLabel : ""}` : "padrão do empreendimento";
  const standardReason = policy ? `Multa por atraso de ${percentBR(policy.percent)} conforme ${sourceText}` : "";
  const [fee, setFee] = useState(two(prefill ? suggestion.amount! : currentFee));
  const [discount, setDiscount] = useState(two(currentDiscount));
  const [reason, setReason] = useState(prefill ? standardReason : "");
  const [confirmed, setConfirmed] = useState(false);
  const openTitle = item.receivable_status === "open";
  const liveCharge = Boolean(item.collection_id && item.collection_status !== "cancelled");
  const needsReview = isImported(item.source_system) && !item.import_reviewed;
  const editable = data.canManage && openTitle && !liveCharge;
  const feeNumber = Number(fee.replace(",", ".")), discountNumber = Number(discount.replace(",", "."));
  const preview = Number.isFinite(feeNumber) && Number.isFinite(discountNumber) ? adjustedTotal(c, feeNumber, discountNumber) : null;
  const changed = Math.abs(feeNumber - currentFee) >= 0.005 || Math.abs(discountNumber - currentDiscount) >= 0.005;
  const feeBeforeDue = !suggestion.overdue && feeNumber > currentFee;
  const usingStandard = suggestion.amount !== null && Math.abs(feeNumber - suggestion.amount) < 0.005;

  return <section className="collection-card">
    <h3>Valor, multa e desconto</h3>
    <dl className="collection-values">
      <div><dt>Principal</dt><dd>{money(c.amount)}</dd></div>
      <div><dt>Correção</dt><dd>{money(c.correction_amount)}</dd></div>
      <div><dt>Juros contratuais</dt><dd>{money(c.installment_interest_amount)}</dd></div>
      <div><dt>Outros acréscimos</dt><dd>{money(c.other_accrual_amount)}</dd></div>
      {num(c.paid_amount) > 0 ? <div><dt>Recebido</dt><dd>{money(c.paid_amount)}</dd></div> : null}
      <div><dt>Multa atual</dt><dd>{money(currentFee)}</dd></div>
      <div><dt>Desconto atual</dt><dd>{money(currentDiscount)}</dd></div>
      <div className="total"><dt>Atualizado hoje</dt><dd>{money(c.adjusted_amount)}</dd></div>
    </dl>

    <LateFeePolicyBox data={data} act={act} pending={pending} policy={policy} sourceText={sourceText} suggestion={suggestion} />

    {!openTitle ? <p className="collection-muted">Parcela {statusLabel(str(item.receivable_status)).toLowerCase()}: multa e desconto não podem ser alterados.</p>
      : !data.canManage ? <p className="collection-muted">Seu perfil pode consultar, mas não alterar multa e desconto.</p>
      : <form className="collection-form amount" onSubmit={onForm(() => act(() => adjustInstallment({ receivable: str(item.receivable_id), lateFee: fee, discount, reason, confirmNoEobraBoleto: needsReview && confirmed })))}>
        <label>Multa por atraso (R$)
          <span className="collection-input-row">
            <input type="number" inputMode="decimal" min="0" step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} required disabled={!editable} />
            {suggestion.reason === "ok" && !usingStandard && editable ? <button type="button" className="table-action" onClick={() => { setFee(two(suggestion.amount!)); if (!reason) setReason(standardReason); }}>Usar padrão · {money(suggestion.amount)}</button> : null}
          </span>
          {usingStandard && suggestion.reason === "ok" ? <small className="collection-muted">Valor do padrão ({percentBR(policy!.percent)}). Você pode alterar manualmente.</small> : null}
        </label>
        <label>Desconto (R$)<input type="number" inputMode="decimal" min="0" step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} required disabled={!editable} /></label>
        <label className="wide">Justificativa<input value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} maxLength={500} required disabled={!editable} placeholder="Ex.: multa contratual de 2% / desconto negociado com o cliente" /></label>
        {preview !== null && changed ? <p className="collection-preview wide">Novo valor atualizado: <strong>{money(preview)}</strong> <span>(hoje {money(c.adjusted_amount)})</span></p> : null}
        {feeBeforeDue ? <p className="collection-warning wide">A parcela ainda não venceu: o sistema só aceita aumentar a multa depois do vencimento.</p> : null}
        {liveCharge ? <p className="collection-warning wide">Existe cobrança ativa para esta parcela. Cancele a cobrança e confirme a baixa bancária antes de alterar o valor.</p> : null}
        {editable && needsReview ? <label className="collection-check wide"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} required /> Confirmo que não há boleto ativo no eObra para esta parcela (fica registrado como conferência).</label> : null}
        {editable ? <button type="submit" className="elos-button primary wide" disabled={pending || !changed || feeBeforeDue}>{pending ? "Salvando…" : "Salvar multa e desconto"}</button> : null}
      </form>}
  </section>;
}

function LateFeePolicyBox({ data, act, pending, policy, sourceText, suggestion }: {
  data: CollectionDetail; act: Act; pending: boolean; policy: ReturnType<typeof resolveLateFeePolicy>; sourceText: string; suggestion: ReturnType<typeof suggestLateFee>;
}) {
  const item = data.item;
  const saleId = str(item.sale_id) || null;
  const missing = !data.policyError && !policy;
  const [editing, setEditing] = useState(missing);
  const [percent, setPercent] = useState(policy ? String(policy.percent) : "2");
  const [scope, setScope] = useState<"contract" | "project">(policy?.source === "contract" ? "contract" : saleId ? "contract" : "project");
  const [reason, setReason] = useState("");
  const pctNumber = Number(percent.replace(",", "."));
  let summary: ReactNode;
  if (data.policyError) summary = <p className="collection-warning">Não foi possível ler a multa padrão do contrato. Informe a multa manualmente.</p>;
  else if (!policy) summary = <p className="collection-warning"><strong>Este contrato está sem multa padrão por atraso.</strong> Cadastre a multa da cláusula contratual para o sistema sugerir o valor; enquanto isso, informe a multa manualmente.</p>;
  else summary = <p className="collection-policy-line">
    Multa padrão: <strong>{percentBR(policy.percent)}</strong> ({sourceText}) sobre {money(lateFeeBase(data.components))}
    {suggestion.reason === "ok" ? <> = <strong>{money(suggestion.amount)}</strong></> : <> · <span className="collection-muted">parcela ainda não venceu, sem multa</span></>}
  </p>;
  return <div className={`collection-policy${missing ? " missing" : ""}`}>
    {summary}
    {data.canManage && !data.policyError ? editing
      ? <form className="collection-form policy" onSubmit={onForm(() => act(() => saveLateFeePolicy({ project: str(item.project_id), sale: scope === "contract" ? saleId : null, percent, reason })))}>
        <label>Multa por atraso (%)<input type="number" inputMode="decimal" min="0" max="20" step="0.01" value={percent} onChange={(e) => setPercent(e.target.value)} required /></label>
        <label>Vale para<select value={scope} onChange={(e) => setScope(e.target.value as "contract" | "project")}>
          {saleId ? <option value="contract">Somente este contrato{data.saleLabel ? ` (${data.saleLabel})` : ""}</option> : null}
          <option value="project">Todos os contratos do empreendimento</option>
        </select></label>
        <label className="wide">Origem da regra<input value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} maxLength={500} required placeholder="Ex.: Cláusula 7ª do contrato de compra e venda" /></label>
        {pctNumber > 2 ? <p className="collection-warning wide">Multas acima de 2% costumam ser questionadas em contratos com consumidor. Confira a cláusula.</p> : null}
        <div className="collection-actions wide">
          <button type="submit" className="elos-button primary" disabled={pending}>Salvar padrão de multa</button>
          {!missing ? <button type="button" className="table-action" onClick={() => setEditing(false)}>Cancelar</button> : null}
          {policy?.source === "contract" ? <button type="button" className="table-action" disabled={pending || reason.trim().length < 5} title="Preencha a origem para registrar a remoção" onClick={() => act(() => saveLateFeePolicy({ project: str(item.project_id), sale: saleId, percent: null, reason }))}>Remover exceção do contrato</button> : null}
        </div>
      </form>
      : <button type="button" className="table-action" onClick={() => setEditing(true)}>Alterar padrão de multa</button>
      : null}
  </div>;
}

function ChargeSection({ data, act, pending }: { data: CollectionDetail; act: Act; pending: boolean }) {
  const charge = data.charge as Row, cid = str(data.selectedChargeId);
  return <>
    <section className="collection-section">
      <h3>Cobrança</h3>
      <p>Beneficiário: {str(charge.beneficiary_name)} ({str(charge.beneficiary_cnpj)}) · {str(charge.provider)} / {str(charge.agreement)} · {statusLabel(str(charge.status))} · identificador: {str(charge.bank_identifier) || "aguardando registro"}</p>
      <p>Valor do boleto {money(charge.amount)} · vencimento {dateBR(str(charge.due_date))}</p>
      <details><summary>Memória de correção e conta na emissão</summary><pre>{JSON.stringify({ correção: charge.correction_snapshot, conta: charge.account_snapshot }, null, 2)}</pre></details>
      {data.canManage ? <form className="collection-form inline" onSubmit={onForm((f) => act(() => commandCharge(cid, str(f.get("command")), str(f.get("reason")))))}>
        <label>Intervenção<select name="command"><option value="request">Solicitar registro</option><option value="suspend">Suspender envios</option><option value="cancel">Cancelar cobrança</option></select></label>
        <label>Justificativa<input name="reason" /></label>
        <button type="submit" className="elos-button" disabled={pending}>Confirmar intervenção</button>
      </form> : null}
    </section>
    <section className="collection-section"><h3>Histórico de cobrança</h3>{data.history.length ? <ul>{data.history.map((h) => <li key={str(h.id)}>{instant(str(h.created_at))} · {statusLabel(str(h.event))} · {str(h.detail)}</li>)}</ul> : <p className="collection-muted">Sem eventos.</p>}</section>
    <section className="collection-section"><h3>Comunicações e lembretes</h3>
      <div className="registry-table-wrap"><table className="registry-table finance-table"><thead><tr><th>Canal</th><th>Destinatário</th><th>Agendamento</th><th>Situação</th><th>Eventos do provedor</th></tr></thead><tbody>
        {data.messages.map((m) => {
          const events = (Array.isArray(m.finance_collection_message_events) ? m.finance_collection_message_events : []) as Row[];
          return <tr key={str(m.id)}><td>{m.channel === "email" ? "E-mail" : "WhatsApp"} · {statusLabel(str(m.purpose))}</td><td>{str(m.recipient)}</td><td>{instant(str(m.scheduled_at))}</td><td>{statusLabel(str(m.status))}{m.failure_reason ? " · " + str(m.failure_reason) : ""}</td>
            <td>{events.map((e) => <div key={str(e.id)}>{instant(str(e.occurred_at))} · {statusLabel(str(e.event))}{e.event === "opened" ? e.automatic_open ? " (automática)" : " (não prova leitura humana)" : ""}{e.reason ? " · " + str(e.reason) : ""}</div>)}{m.channel === "whatsapp" && !events.some((e) => e.event === "read") ? "Leitura não confirmada" : ""}</td></tr>;
        })}
      </tbody></table></div>
    </section>
    <section className="collection-section"><h3>Recebimentos conciliados e estornos</h3>
      <div className="registry-table-wrap"><table className="registry-table finance-table"><thead><tr><th>Data</th><th>Tipo</th><th>Bruto</th><th>Líquido</th><th>Tarifa</th><th>Aplicado</th><th>Crédito não aplicado</th><th>Motivo</th></tr></thead><tbody>
        {data.allocations.map((a) => <tr key={str(a.id)}><td>{instant(str(a.created_at))}</td><td>{a.reversal_of ? "Estorno" : "Recebimento"}</td><td>{money(a.gross_amount)}</td><td>{money(a.net_amount)}</td><td>{money(a.fee_amount)}</td><td>{money(a.applied_amount)}</td><td>{money(a.available_credit)}</td><td>{str(a.reason)}</td></tr>)}
      </tbody></table></div>
      {data.canManage && data.canReconcile ? <form className="collection-form inline" onSubmit={onForm((f) => act(() => allocateEvidence({ collection: cid, link: str(f.get("link")), fee: str(f.get("fee")) || null, reversal: str(f.get("reversal")) || null, reason: str(f.get("reason")) })))}>
        <label>Vínculo conciliado (mesma conta)<select name="link" required><option value="">Conferir movimento</option>{data.candidates.map((l) => {
          const t = (Array.isArray(l.finance_bank_transactions) ? l.finance_bank_transactions[0] : l.finance_bank_transactions) as Row | null;
          return <option key={str(l.id)} value={str(l.id)}>{money(l.amount)} · {dateBR(str(t?.transaction_date))} · {str(t?.description)}</option>;
        })}</select></label>
        <label>Tarifa conciliada (opcional)<select name="fee"><option value="">Sem tarifa</option>{data.candidates.map((l) => <option key={str(l.id)} value={str(l.id)}>{money(l.amount)} · {str(l.id).slice(0, 8)}</option>)}</select></label>
        <label>Estorno de recebimento<select name="reversal"><option value="">Recebimento novo</option>{data.allocations.filter((a) => !a.reversal_of).map((a) => <option key={str(a.id)} value={str(a.id)}>{money(a.gross_amount)} · {instant(str(a.created_at))}</option>)}</select></label>
        <label>Motivo / identificação<input name="reason" required minLength={5} /></label>
        <button type="submit" className="elos-button primary" disabled={pending}>Vincular evidência conciliada</button>
      </form> : null}
    </section>
  </>;
}
