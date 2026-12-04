import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { ReportDocument } from "@/components/report/report-document";
import { ReportPrintButton } from "@/components/report/report-print-button";
import { calculateModel, modelMonthLabel, normalizeModel } from "@/lib/commercial/feasibility-model.mjs";
import { buildFeasibilityModelSpec } from "@/lib/reports/builders/feasibility-model.mjs";
import { loadReportBranding } from "@/lib/reports/branding";
import { todayInBrazil } from "@/lib/reports/format.mjs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FeasibilityModelEditor } from "../model-editor";
import { approveAndConvertFeasibilityStudy } from "../actions";

type Study = { id: string; name: string; code: string | null; status: string; updated_at: string; model: unknown; legal_entity_id: string | null; converted_project_id: string | null };
type Entity = { id: string; legal_name: string; trade_name: string | null };

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

/** Study built in the step-by-step editor (model v2): report, editable steps with live result, cash flow and approval. */
export async function ModelStudyView({ supabase, companyId, companyName, study, entities, canManage, canApprove, messages }: {
  supabase: SupabaseClient; companyId: string; companyName: string; study: Study; entities: Entity[];
  canManage: boolean; canApprove: boolean; messages: { error?: string; success?: string };
}) {
  const model = normalizeModel(study.model);
  const result = calculateModel(model);
  const today = todayInBrazil();
  const spec = buildFeasibilityModelSpec({ result, status: study.status, today });
  const branding = await loadReportBranding(supabase, companyId, companyName, study.converted_project_id, today);
  const editable = study.status === "draft" && canManage;
  const k = result.metrics;
  const flowRows = result.flow;
  return <AppShell activeGroup="commercial" activeItem="feasibility"
    eyebrow="Comercial · Incorporação · Viabilidade" title={study.name}
    description={`${companyName}${study.code ? ` · ${study.code}` : ""}${model.info.revision ? ` · ${model.info.revision}` : ""} · ${study.status === "converted" ? "baseline aprovado" : "estudo em elaboração"}`}
    actions={<>
      <ReportPrintButton fileName={spec.fileName} />
      {canManage ? <Link className="elos-button" prefetch={false} href={`/comercial/incorporacao/viabilidade/novo?copiar=${study.id}`}>Nova revisão</Link> : null}
      <Link className="elos-button" prefetch={false} href="/comercial/incorporacao/viabilidade">Todos os estudos</Link>
    </>}>
    {messages.error ? <div className="auth-message error workspace-message">{messages.error}</div> : null}
    {messages.success ? <div className="auth-message success workspace-message">{messages.success}</div> : null}
    <ReportDocument spec={spec} branding={{ ...branding, projectName: study.converted_project_id ? branding.projectName : model.info.name }} />
    {study.status === "converted" ? <div className="feasibility-note"><strong>Baseline aprovado e congelado.</strong> Este estudo originou o empreendimento e fica como referência para comparar com a previsão atual e o realizado. Para mudar premissas, crie uma nova revisão.</div> : null}

    <FeasibilityModelEditor key={`${study.id}:${study.updated_at}`} initial={model} studyId={study.id} updatedAt={study.updated_at} entities={entities} legalEntityId={study.legal_entity_id} canEdit={editable} />

    <section className="feasibility-card feasibility-section" id="fluxo">
      <div className="feasibility-section-title"><div><span>Fluxo de caixa mensal</span><h2>Entradas, saídas e exposição</h2></div>
        <p>TIR {k.irr_annual_pct == null ? "—" : `${k.irr_annual_pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% a.a.`} · exposição máxima {money(k.exposure_max)} em {modelMonthLabel(model, k.exposure_month)} · {flowRows.length} meses</p></div>
      <div className="registry-table-wrap feasibility-flow"><table className="registry-table">
        <thead><tr><th>Mês</th><th>Vendas</th><th>Recebimentos</th><th>Terreno</th><th>Projetos</th><th>Construção</th><th>Acabamentos</th><th>Comissões</th><th>Impostos</th><th>Marketing</th><th>Adm.</th><th>Financeiro</th><th>Outras</th><th>Saldo do mês</th><th>Acumulado</th></tr></thead>
        <tbody>{flowRows.map((r) => <tr key={r.month}>
          <td><strong>{modelMonthLabel(model, r.month)}</strong></td>
          {[r.sales, r.receipts, r.land, r.projects, r.construction, r.finishes, r.commission, r.taxes, r.marketing, r.admin, r.financial, r.other].map((v, i) => <td key={i}>{v ? money(v) : "—"}</td>)}
          <td><strong>{money(r.net)}</strong></td><td><strong style={{ color: r.cumulative < 0 ? "var(--danger)" : "var(--success)" }}>{money(r.cumulative)}</strong></td>
        </tr>)}</tbody>
      </table></div>
    </section>

    {study.status === "draft" && canApprove ? <section className="feasibility-card feasibility-section" id="decisao">
      <div className="feasibility-section-title"><div><span>Decisão de investimento</span><h2>Aprovar estudo e criar empreendimento</h2></div><p>Esta ação congela o estudo e cria a obra em Planejamento.</p></div>
      <div className="feasibility-note feasibility-warning">Salve as alterações antes de aprovar. Depois da aprovação, este estudo vira o baseline econômico do empreendimento e não pode mais ser alterado.</div>
      <form action={approveAndConvertFeasibilityStudy} className="feasibility-actions"><input type="hidden" name="study_id" value={study.id} /><button className="feasibility-primary" type="submit">Aprovar estudo e criar empreendimento</button></form>
    </section> : null}
  </AppShell>;
}
