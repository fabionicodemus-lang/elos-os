"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import type { PayableDetail } from "@/lib/finance/payable-detail";
import { getPayableDetail } from "./detail-actions";

const paymentMediumLabels: Record<string, string> = { bank: "Conta bancária", cash: "Dinheiro", barter: "Permuta", unknown: "Não informado" };

const money = (value: number | string) =>
  Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (value: string | null) =>
  value ? value.slice(0, 10).split("-").reverse().join("/") : "—";

function Fields({
  title,
  fields,
}: {
  title: string;
  fields: { label: string; value: string }[];
}) {
  return (
    <section>
      <h4>{title}</h4>
      <dl className="payable-detail-fields">
        {fields.map((field) => (
          <div key={field.label}>
            <dt>{field.label}</dt>
            <dd>{field.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function DetailContent({ detail }: { detail: PayableDetail }) {
  return (
    <>
      {detail.warnings.map((warning) => (
        <p className="auth-message error" key={warning}>
          {warning}
        </p>
      ))}
      <Fields title="Dados do lançamento" fields={detail.identification} />
      <Fields title="Valores e pagamento" fields={detail.amounts} />
      <section>
        <h4>Observações</h4>
        <p className="payable-detail-notes">
          {detail.notes || "Nenhuma observação registrada."}
        </p>
      </section>
      <section>
        <h4>Documentos e vínculos de origem</h4>
        <p className="payable-detail-hint">
          Valores integrais dos documentos vinculados; podem incluir outras
          parcelas e não se somam ao valor deste lançamento.
        </p>
        {detail.documents.length ? (
          detail.documents.map((doc) => (
            <article className="payable-origin-document" key={doc.id}>
              <div className="payable-origin-heading">
                <strong>
                  {doc.kind} · {doc.reference}
                </strong>
                <span>
                  {date(doc.date)} · {money(doc.total)}
                </span>
                {doc.href ? (
                  <Link prefetch={false} href={doc.href}>
                    Abrir documento
                  </Link>
                ) : null}
              </div>
              {doc.notes ? (
                <p className="payable-detail-notes">{doc.notes}</p>
              ) : null}
              {doc.items.length ? (
                <details>
                  <summary>Itens do documento ({doc.items.length})</summary>
                  <div className="registry-table-wrap">
                    <table className="registry-table">
                      <thead>
                        <tr>
                          <th>Descrição</th>
                          <th>Quantidade</th>
                          <th>Unidade</th>
                          <th>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {doc.items.map((item, index) => (
                          <tr key={index}>
                            <td>{item.description}</td>
                            <td>{item.quantity.toLocaleString("pt-BR")}</td>
                            <td>{item.unit}</td>
                            <td>{money(item.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ) : null}
            </article>
          ))
        ) : (
          <p>Nenhum documento de origem vinculado ao lançamento.</p>
        )}
      </section>
      <section>
        <h4>Centros de custo e apropriações</h4>
        {detail.allocations.length ? (
          <div className="registry-table-wrap">
            <table className="registry-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Serviço / centro de custo</th>
                  <th>Valor apropriado</th>
                </tr>
              </thead>
              <tbody>
                {detail.allocations.map((item) => (
                  <tr key={item.id}>
                    <td>{item.code || "—"}</td>
                    <td>{item.name}</td>
                    <td>{money(item.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>Nenhuma apropriação registrada para este lançamento.</p>
        )}
      </section>
      <section>
        <h4>Histórico de pagamentos</h4>
        {detail.payments.length ? (
          <div className="registry-table-wrap">
            <table className="registry-table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Ocorrência</th>
                  <th>Valor</th>
                  <th>Meio</th>
                  <th>Conta</th>
                </tr>
              </thead>
              <tbody>
                {detail.payments.map((event) => (
                  <tr key={event.event_id}>
                    <td>{date(event.occurred_on)}</td>
                    <td>
                      {event.kind === "reversal"
                        ? "Estorno"
                        : event.kind === "voided_payment"
                          ? "Pagamento anulado"
                          : "Pagamento"}
                    </td>
                    <td>{money(event.amount)}</td>
                    <td>{event.medium ? paymentMediumLabels[event.medium] || event.medium : "Não informado"}</td>
                    <td>{event.account_name || "Não informada"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>
            {detail.paid > 0
              ? "Há valor pago no título, mas não há ocorrências detalhadas disponíveis."
              : "Nenhuma baixa disponível no histórico."}
          </p>
        )}
      </section>
      <Fields title="Origem e rastreabilidade" fields={detail.origin} />
    </>
  );
}

export function PayableRow({
  payableId,
  companyId,
  projectId,
  label,
  party,
  children,
}: {
  payableId: string;
  companyId: string;
  projectId: string | null;
  label: string;
  party: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<PayableDetail | null>(null);
  const [error, setError] = useState("");
  const request = useRef(0);
  const panelId = `payable-detail-${payableId}`;
  async function load() {
    const current = ++request.current;
    setLoading(true);
    setError("");
    setDetail(null);
    try {
      const result = await getPayableDetail(payableId, companyId, projectId);
      if (current !== request.current) return;
      if (result.detail) setDetail(result.detail);
      else setError(result.error || "Não foi possível carregar os detalhes.");
    } catch {
      if (current === request.current)
        setError("Não foi possível carregar os detalhes. Tente novamente.");
    } finally {
      if (current === request.current) setLoading(false);
    }
  }
  function toggle() {
    if (open) {
      setOpen(false);
      request.current++;
      setLoading(false);
    } else {
      setOpen(true);
      void load();
    }
  }
  return (
    <>
      <tr
        className={`payable-expandable-row${open ? " is-expanded" : ""}`}
        onClick={(event) => {
          if (
            (event.target as HTMLElement).closest(
              "a,button,input,select,textarea,summary,details,form,label",
            )
          )
            return;
          if (window.getSelection()?.toString()) return;
          toggle();
        }}
      >
        <td>
          <div className="payable-party">
            <button
              type="button"
              className="payable-expand-button"
              aria-expanded={open}
              aria-controls={panelId}
              aria-label={`${open ? "Fechar" : "Abrir"} detalhes de ${label}`}
              onClick={toggle}
            >
              {open ? "▾" : "▸"}
            </button>
            <div>{party}</div>
          </div>
        </td>
        {children}
      </tr>
      {open ? (
        <tr className="payable-detail-row">
          <td colSpan={7}>
            <div
              className="payable-detail-panel"
              id={panelId}
              role="region"
              aria-label={`Detalhes de ${label}`}
              aria-busy={loading}
            >
              <div className="payable-detail-heading">
                <h3>Detalhes do lançamento · {label}</h3>
                <div>
                  <button
                    type="button"
                    className="table-action"
                    onClick={() => void load()}
                    disabled={loading}
                  >
                    Atualizar detalhes
                  </button>
                  <button
                    type="button"
                    className="table-action"
                    onClick={toggle}
                  >
                    Fechar
                  </button>
                </div>
              </div>
              {loading ? <p role="status">Carregando detalhes…</p> : null}
              {error ? (
                <p className="auth-message error" role="alert">
                  {error}
                </p>
              ) : null}
              {detail ? <DetailContent detail={detail} /> : null}
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
