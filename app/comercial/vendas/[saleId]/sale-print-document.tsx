import type { SaleReportTotals, buildSaleReport } from "@/lib/finance/sale-report.mjs";
import type { SalePrintPlan } from "@/lib/finance/sale-print-plan.mjs";
import { formatTaxId } from "@/lib/finance/sale-print-plan.mjs";

/**
 * Client-facing A4 portrait version of the sale mirror. Hidden on screen and
 * shown only when printing (see app/receivables.css · "Espelho de venda · impressão").
 * It reuses the exact numbers of buildSaleReport; nothing is recalculated here.
 */
type PrintTitle = Parameters<typeof buildSaleReport>[0][number] & { id: string; sequence_number: number; sequence_total: number; paid_at: string | null };
type PrintReportRow = ReturnType<typeof buildSaleReport<PrintTitle>>["rows"][number];

export type SalePrintDocumentProps = {
  companyName: string;
  projectName: string;
  saleNumber: string;
  today: string;
  active: boolean;
  clientName: string;
  taxId: string | null;
  unitLabel: string;
  saleDate: string;
  contractNumber: string | null;
  brokerName: string | null;
  commissionText: string;
  indexLabel: string;
  correctionRule: string;
  contractAmount: number;
  companyLogo: string | null;
  projectLogo: string | null;
  totals: SaleReportTotals;
  plan: SalePrintPlan<PrintReportRow>;
};

function money(value: number | null | undefined) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value ?? 0));
}
function dateBR(value: string | null | undefined) {
  if (!value) return "—";
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
function monthYear(value: string) {
  return `${MONTHS[Number(value.slice(5, 7)) - 1]}/${value.slice(0, 4)}`;
}
function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}
/** Text for a CSS string literal inside @page margin boxes. */
function cssString(value: string) {
  return `"${value.replace(/[\\"]/g, "").replace(/[<>\n\r]/g, " ")}"`;
}

export function SalePrintDocument(props: SalePrintDocumentProps) {
  const { totals, plan } = props;
  const paidPct = totals.updated > 0 ? Math.min(100, (totals.received / totals.updated) * 100) : 0;
  const notDue = Math.round((totals.remaining - totals.overdue) * 100) / 100;
  const notDueCount = totals.openCount - totals.overdueCount;
  const footer = `${props.companyName} · ${props.projectName} · Espelho da venda ${props.saleNumber} · Emitido em ${dateBR(props.today)} · Elos OS`;
  const pageCss = `@page sale-print{@bottom-left{content:${cssString(footer)};font:7pt var(--font-ibm-plex),sans-serif;color:#8a90a0;vertical-align:top;padding-top:3mm}@bottom-right{content:"Página " counter(page) " de " counter(pages);font:7pt var(--font-ibm-plex),sans-serif;color:#8a90a0;vertical-align:top;padding-top:3mm}}`;

  return <div className="sale-print-doc">
    <style dangerouslySetInnerHTML={{ __html: pageCss }} />
    <header className="sp-header">
      <div className="sp-logo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {props.companyLogo ? <img src={props.companyLogo} alt={props.companyName} /> : <strong>{props.companyName}</strong>}
      </div>
      <div className="sp-title">
        <span className="sp-kicker">Espelho de venda</span>
        <h1>Venda nº {props.saleNumber}</h1>
        <p>{props.projectName} · {props.unitLabel}</p>
      </div>
      <div className="sp-logo sp-logo-right">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {props.projectLogo ? <img src={props.projectLogo} alt={props.projectName} /> : <strong>{props.projectName}</strong>}
      </div>
    </header>
    <div className="sp-position">
      <span>Posição financeira em <b>{dateBR(props.today)}</b> · valores corrigidos pelo <b>{props.indexLabel}</b></span>
      <span className={`sp-tag ${props.active ? "" : "off"}`}>{props.active ? "Venda ativa" : "Venda cancelada"}</span>
    </div>

    <section>
      <h2 className="sp-h2"><span>Dados da venda</span></h2>
      <dl className="sp-fields">
        <div className="w2"><dt>Comprador(a)</dt><dd>{props.clientName}</dd></div>
        <div><dt>CPF / CNPJ</dt><dd>{formatTaxId(props.taxId)}</dd></div>
        <div><dt>Data da venda</dt><dd>{dateBR(props.saleDate)}</dd></div>
        <div className="w2"><dt>Empreendimento · Unidade</dt><dd>{props.projectName} · {props.unitLabel}</dd></div>
        <div><dt>Contrato</dt><dd>{props.contractNumber || "Sem numeração"}</dd></div>
        <div><dt>Índice de reajuste</dt><dd>{props.indexLabel}</dd></div>
        <div className="w2 sp-broker"><dt>Corretor</dt><dd>{props.brokerName || "—"}</dd></div>
        <div className="w2 sale-print-commission"><dt>Comissão</dt><dd>{props.commissionText}</dd></div>
      </dl>
    </section>

    <section>
      <h2 className="sp-h2"><span>Resumo financeiro</span></h2>
      <div className="sp-kpis">
        <article><span>Valor contratado</span><strong>{money(props.contractAmount)}</strong><small>Valor original do contrato</small></article>
        <article><span>Valor atualizado</span><strong>{money(totals.updated)}</strong><small>Correção: {totals.correction >= 0 ? "+" : "−"}{money(Math.abs(totals.correction))}</small></article>
        <article className="paid"><span>Total pago</span><strong>{money(totals.received)}</strong><small>{plural(totals.paidCount, "parcela quitada", "parcelas quitadas")}{totals.partialCount ? ` · ${totals.partialCount} parcial(is)` : ""}</small></article>
        <article className="balance"><span>Saldo a pagar</span><strong>{money(totals.remaining)}</strong><small>{plural(totals.openCount, "parcela em aberto", "parcelas em aberto")}</small></article>
      </div>
      <div className="sp-progress">
        <div className="sp-bar"><i style={{ width: `${paidPct.toFixed(1)}%` }} /></div>
        <div className="sp-progress-legend"><span><b>{paidPct.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</b> do valor atualizado já pago</span><span>{totals.paidCount} de {totals.count} parcelas quitadas</span></div>
      </div>
      <div className="sp-alerts">
        <div className={`sp-alert ${totals.overdue > 0 ? "late" : ""}`}>
          <span>Em atraso</span><strong>{money(totals.overdue)}</strong>
          <small>{totals.overdueCount ? `${plural(totals.overdueCount, "parcela", "parcelas")} · venc. ${plan.overdueRows.map(item => dateBR(item.row.due_date)).join(", ")}` : "Nenhuma parcela em atraso"}</small>
        </div>
        <div className="sp-alert next">
          <span>Próximo vencimento</span><strong>{plan.nextDue ? money(plan.nextDue.values.remaining) : "—"}</strong>
          <small>{plan.nextDue ? `${dateBR(plan.nextDue.row.due_date)} · ${plan.nextDue.typeLabel.toLowerCase()} ${plan.nextDue.row.sequence_number}/${plan.nextDue.row.sequence_total}` : "Sem parcelas a vencer"}</small>
        </div>
        <div className="sp-alert">
          <span>A vencer</span><strong>{money(notDue)}</strong>
          <small>{notDueCount > 0 ? `${plural(notDueCount, "parcela", "parcelas")}${plan.lastDue ? ` até ${dateBR(plan.lastDue)}` : ""}` : "Sem saldo a vencer"}</small>
        </div>
      </div>
    </section>

    <section>
      <h2 className="sp-h2"><span>Condição de pagamento <small>composição do plano por tipo de parcela</small></span></h2>
      <table className="sp-table sp-series">
        <thead><tr><th>Tipo</th><th>Parcelas</th><th>Período</th><th className="r">Total original</th><th className="r">Total atualizado</th><th className="r">Pago</th><th className="r">Saldo</th><th className="c">Pagas</th></tr></thead>
        <tbody>
          {plan.series.map(item => <tr key={item.key}>
            <td className="b">{item.label}</td>
            <td>{item.unitOriginal != null ? `${item.count} × ${money(item.unitOriginal)}` : plural(item.count, "parcela", "parcelas")}</td>
            <td>{item.count === 1 ? dateBR(item.firstDue) : `${monthYear(item.firstDue)} a ${monthYear(item.lastDue)}`}</td>
            <td className="r mut">{money(item.base)}</td><td className="r">{money(item.updated)}</td><td className="r">{money(item.received)}</td>
            <td className="r b">{money(item.remaining)}</td><td className="c">{item.paidCount}/{item.count}</td>
          </tr>)}
          {!plan.series.length ? <tr><td colSpan={8}>Nenhuma condição de pagamento cadastrada.</td></tr> : null}
          <tr className="sp-total"><td>Total</td><td>{plural(totals.count, "parcela", "parcelas")}</td><td /><td className="r">{money(totals.base)}</td><td className="r">{money(totals.updated)}</td><td className="r">{money(totals.received)}</td><td className="r">{money(totals.remaining)}</td><td className="c">{totals.paidCount}/{totals.count}</td></tr>
        </tbody>
      </table>
      <p className="sp-note">Reajuste: {props.correctionRule}. Valores atualizados até a data da posição; parcelas pagas mostram o valor efetivamente recebido e o saldo em aberto segue sujeito ao reajuste previsto em contrato até o pagamento.{plan.cancelledCount ? ` ${plural(plan.cancelledCount, "parcela cancelada não aparece", "parcelas canceladas não aparecem")} no extrato e não compõe(m) o saldo.` : ""}</p>
    </section>

    <section className="sp-statement">
      <h2 className="sp-h2"><span>Extrato de parcelas <small>{plural(totals.count, "parcela", "parcelas")} em ordem de vencimento</small></span>
        <em className="sp-legend"><i className="hl" />Reforços, anuais e demais parcelas extras <i className="late" />Em atraso</em></h2>
      <table className="sp-table sp-parcels">
        <thead><tr><th>Parcela</th><th>Tipo</th><th>Vencimento</th><th className="r">Original</th><th className="r">Atualizado</th><th className="r">Valor pago</th><th className="c">Data pgto.</th><th className="r">Saldo</th><th className="c">Situação</th></tr></thead>
        <tbody>
          {plan.years.flatMap(year => [
            <tr key={`y-${year.year}`} className="sp-year"><td colSpan={9}><b>{year.year}</b><small>{plural(year.rows.length, "parcela", "parcelas")} · {money(year.updated)} atualizado{year.paidCount ? ` · ${plural(year.paidCount, "paga", "pagas")}` : ""}</small></td></tr>,
            ...year.rows.map(item => <tr key={item.row.id} className={`${item.highlight ? "hl" : ""} ${item.tone === "late" ? "late" : ""}`}>
              <td className="b">{item.row.sequence_number}<small>/{item.row.sequence_total}</small></td>
              <td className="tp">{item.typeLabel}</td>
              <td>{dateBR(item.row.due_date)}</td>
              <td className="r mut">{money(item.values.original)}</td>
              <td className="r">{money(item.values.updated)}</td>
              <td className="r">{item.values.paid ? money(item.values.paid) : <span className="mut">—</span>}</td>
              <td className="c mut">{item.row.paid_at ? dateBR(item.row.paid_at) : "—"}</td>
              <td className="r b">{item.values.remaining ? money(item.values.remaining) : <span className="mut">—</span>}</td>
              <td className="c"><span className={`sp-chip ${item.tone}`}>{item.statusLabel}</span></td>
            </tr>),
          ])}
          {!plan.years.length ? <tr><td colSpan={9}>Nenhuma parcela cadastrada para esta venda.</td></tr> : null}
          <tr className="sp-total"><td colSpan={3}>Total da venda</td><td className="r">{money(totals.base)}</td><td className="r">{money(totals.updated)}</td><td className="r">{money(totals.received)}</td><td /><td className="r">{money(totals.remaining)}</td><td /></tr>
        </tbody>
      </table>
    </section>
  </div>;
}
