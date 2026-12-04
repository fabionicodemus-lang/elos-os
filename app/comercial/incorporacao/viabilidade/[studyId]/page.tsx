import {NativeDocumentSource} from '@/components/native-document-source';
import Link from "next/link";
import { FeasibilityStudyEditor } from "../study-editor";
import { normalizeFeasibilityImport, studyFields } from "@/lib/elos-ia/feasibility-import.mjs";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { calculateFeasibility } from "@/lib/commercial/feasibility.mjs";
import { requireCompanyPermission } from "@/lib/workspace";
import { approveAndConvertFeasibilityStudy } from "../actions";
import {
  type FeasibilityConstructionArea,
  type FeasibilitySalesVelocity,
  type FeasibilityUnitType,
} from "./managed-assumptions";
import { FeasibilitySalesPlanManager } from "./sales-plan";
import "../feasibility.css";
import { ReportDocument } from "@/components/report/report-document";
import { ReportPrintButton } from "@/components/report/report-print-button";
import { buildFeasibilitySpec } from "@/lib/reports/builders/feasibility.mjs";
import { loadReportBranding } from "@/lib/reports/branding";
import { todayInBrazil } from "@/lib/reports/format.mjs";
import { ModelStudyView } from "./model-view";

type CashflowRow = {
  month:number; sales:number; receipts:number; land:number; projects:number; construction:number;
  commission:number; taxes:number; marketing:number; centralOffice:number; financial:number;
  contingency:number; net:number; cumulative:number;
};
type FeasibilityMetrics = {
  gross_vgv:number; total_units:number; barter_vgv:number; barter_units:number; available_vgv:number; available_units:number;
  profit:number; margin_pct:number; irr_annual_pct:number|null; irr_monthly_pct:number|null; exposure_max:number; exposure_month:number;
  npv:number; built_area_m2:number; apartment_area_m2:number; construction_cost:number; total_cost:number; payback_month:number|null;
  land_cost:number; design_cost:number; commission_cost:number; marketing_cost:number; tax_cost:number; central_office_cost:number;
  financial_cost:number; contingency_cost:number;
};
type Study = {
  id:string; updated_at:string; name:string; code:string|null; status:string; converted_project_id:string|null;
  approved_metrics:FeasibilityMetrics|null; approved_cashflow:CashflowRow[]|null;
  construction_start_date:string|null; preconstruction_months:number|null; project_type:string|null; city:string|null; state:string|null;
  legal_entity_id:string|null; apartment_cost_m2:number|null; garage_stairs_area_m2:number|null; garage_stairs_cost_m2:number|null;
  lobby_area_m2:number|null; lobby_cost_m2:number|null; decorated_common_area_m2:number|null; decorated_common_cost_m2:number|null;
  design_cost_m2:number|null; contingency_pct:number|null; land_cash_amount:number|null; iptu_amount:number|null; onerous_grant_amount:number|null;
  other_land_amount:number|null; commission_pct:number|null; tax_regime:string|null; tax_rate_pct:number|null; marketing_amount:number|null;
  central_office_amount:number|null; financial_cost_amount:number|null; construction_duration_months:number|null; sales_start_offset_months:number|null;
  sales_velocity_units_month:number|null; entry_pct:number|null; during_construction_pct:number|null; keys_pct:number|null; post_keys_pct:number|null;
  post_keys_months:number|null; discount_rate_annual_pct:number|null; notes:string|null;
  vgv_cub_index_name:string|null; vgv_cub_reference_month:string|null; vgv_cub_base_value:number|null;
  cost_cub_index_name:string|null; cost_cub_reference_month:string|null; cost_cub_base_value:number|null;
};
type Entity = { id:string; legal_name:string; trade_name:string|null; entity_type:string };

function money(value: unknown) { return new Intl.NumberFormat("pt-BR", { style:"currency", currency:"BRL", maximumFractionDigits:0 }).format(Number(value ?? 0)); }
function number(value: unknown, digits = 1) { return Number(value ?? 0).toLocaleString("pt-BR", { maximumFractionDigits:digits }); }
function pct(value: unknown) { return value == null || !Number.isFinite(Number(value)) ? "—" : `${number(value, 1)}%`; }
function monthLabel(study: Study, month: number) {
  if (!study.construction_start_date) return `Mês ${month}`;
  const start = new Date(`${study.construction_start_date}T12:00:00`);
  start.setMonth(start.getMonth() - Number(study.preconstruction_months ?? 0) + month);
  return new Intl.DateTimeFormat("pt-BR", { month:"short", year:"2-digit" }).format(start);
}

export default async function FeasibilityStudyPage({ params, searchParams }: { params: Promise<{ studyId:string }>; searchParams: Promise<{ error?:string; success?:string }> }) {
  const { studyId } = await params;
  const messages = await searchParams;
  const { supabase, company, companyId, roleKey } = await requireCompanyPermission("commercial.incorporation.view");
  const [studyResult, unitsResult, constructionAreasResult, salesVelocitiesResult, entitiesResult, manageResult, approveResult, importResult] = await Promise.all([
    supabase.from("commercial_feasibility_studies").select("*").eq("id", studyId).eq("company_id", companyId).maybeSingle(),
    supabase.from("commercial_feasibility_unit_types").select("*").eq("study_id", studyId).eq("company_id", companyId).order("sort_order").order("name"),
    supabase.from("commercial_feasibility_construction_areas").select("*").eq("study_id", studyId).eq("company_id", companyId).order("sort_order").order("name"),
    supabase.from("commercial_feasibility_sales_velocities").select("*").eq("study_id", studyId).eq("company_id", companyId).order("start_offset_months").order("sort_order"),
    supabase.from("legal_entities").select("id,legal_name,trade_name,entity_type").eq("company_id", companyId).eq("status", "active").order("legal_name"),
    supabase.rpc("has_company_permission", { target_company_id:companyId, target_permission:"commercial.incorporation.manage" }),
    supabase.rpc("has_company_permission", { target_company_id:companyId, target_permission:"commercial.incorporation.approve" }),
    supabase.from("commercial_feasibility_imports").select("proposal_id,project_id,source_file,reviewed_payload,applied_fields,revision,updated_at,legacy_study_snapshot").eq("company_id", companyId).eq("study_id", studyId).maybeSingle(),
  ]);
  if (!studyResult.data) notFound();
  if (studyResult.data.model) {
    // Study made in the step-by-step editor (model v2).
    return <ModelStudyView supabase={supabase} companyId={companyId} companyName={company.name} study={studyResult.data}
      entities={(entitiesResult.data ?? []) as Entity[]}
      canManage={roleKey === "owner" || roleKey === "admin" || manageResult.data === true}
      canApprove={roleKey === "owner" || roleKey === "admin" || approveResult.data === true} messages={messages} />;
  }
  const study = studyResult.data as Study;
  const imported = importResult.data;
  const importedData = imported ? normalizeFeasibilityImport(imported.reviewed_payload) : null;
  const unitTypes = (unitsResult.data ?? []) as FeasibilityUnitType[];
  const constructionAreas = (constructionAreasResult.data ?? []) as FeasibilityConstructionArea[];
  const salesVelocities = (salesVelocitiesResult.data ?? []) as FeasibilitySalesVelocity[];
  const entities = (entitiesResult.data ?? []) as Entity[];
  const canManage = roleKey === "owner" || roleKey === "admin" || manageResult.data === true;
  const canApprove = roleKey === "owner" || roleKey === "admin" || approveResult.data === true;
  const editable = study.status === "draft" && canManage;
  // An imported document is reviewed on its own premises, including partial rows.
  // Never turn missing document assumptions into the legacy simulator's defaults.
  if(importResult.error) throw new Error('Não foi possível conferir a origem do estudo. Tente novamente.');
  const editorData = importedData ?? normalizeFeasibilityImport({study,unit_types:unitTypes.map(r=>({...r,source:r.notes})),construction_areas:constructionAreas.map(r=>({...r,source:r.notes}))});
  // The actual saved values win only for fields explicitly supplied in the source or edited later.
  if(importedData) for(const [key] of studyFields){
    const saved=(study as unknown as Record<string,string|number|null>)[key];
    if(importedData.study[key]!=null&&Array.isArray(imported?.applied_fields)&&imported.applied_fields.includes(key)&&saved!=null)editorData.study[key]=saved;
  }
  const calculated = study.status === "converted" && study.approved_metrics
    ? { ...study.approved_metrics, cashflow: study.approved_cashflow ?? [] }
    : calculateFeasibility(study, unitTypes, { constructionAreas, salesVelocities });
  const cashflow = (calculated.cashflow ?? []) as CashflowRow[];

  const costRows = [
    ["Terreno e Viabilização", calculated.land_cost],
    ["Projetos e Aprovações", calculated.design_cost],
    ["Obra", calculated.construction_cost],
    ["Comercial / Comissão", calculated.commission_cost],
    ["Marketing", calculated.marketing_cost],
    ["Impostos sobre vendas", calculated.tax_cost],
    ["Escritório Central", calculated.central_office_cost],
    ["Financeiro", calculated.financial_cost],
    ["Contingência", calculated.contingency_cost],
  ];

  const managedStructureError = constructionAreasResult.error || salesVelocitiesResult.error;
  const reportToday = todayInBrazil();
  const printSpec = buildFeasibilitySpec({
    study, metrics: calculated as unknown as Record<string, number | null>, today: reportToday, monthLabel: (month) => monthLabel(study, month),
    cashflow: cashflow.map((row) => ({ ...row, label: monthLabel(study, row.month) })), unitTypes, constructionAreas,
  });
  const printBranding = await loadReportBranding(supabase, companyId, company.name, study.converted_project_id, reportToday);

  return <AppShell activeGroup="commercial" activeItem="feasibility"
    eyebrow="Comercial · Incorporação · Viabilidade" title={study.name}
    description={`${company.name} · ${study.code ? `${study.code} · ` : ""}${study.status === "converted" ? "baseline econômico aprovado" : "estudo em elaboração"}`}
    actions={<>{!imported ? <ReportPrintButton fileName={printSpec.fileName} /> : null}<Link className="elos-button" prefetch={false} href="/comercial/incorporacao/viabilidade">Todos os estudos</Link>{study.converted_project_id ? <Link className="elos-button" prefetch={false} href="/empreendimentos">Abrir empreendimentos</Link> : null}</>}>
    {messages.error ? <div className="auth-message error workspace-message">{messages.error}</div> : null}
    {messages.success ? <div className="auth-message success workspace-message">{messages.success}</div> : null}
    {!imported ? <ReportDocument spec={printSpec} branding={{ ...printBranding, projectName: study.converted_project_id ? printBranding.projectName : study.name }} /> : null}
    {studyResult.error || unitsResult.error || managedStructureError ? <div className="auth-message error workspace-message">A estrutura de viabilidade precisa estar atualizada. Aplique a migration mais recente para gerenciar áreas e plano de vendas.</div> : null}

    <div className="feasibility-page">
      <nav className="feasibility-jump-nav" aria-label="Seções do estudo">
        <span>Ir para</span>
        {!imported?<a href="#resumo">Resumo</a>:null}
        <a href="#cub">CUB-base</a>
        <a href="#premissas">Premissas</a>
        <a href="#produto">Produto</a>
        <a href="#vendas">Vendas</a>
        <a href="#areas">Áreas</a>
        {!imported?<a href="#resultado">Resultado</a>:null}
        {!imported?<a href="#fluxo">Fluxo</a>:null}
      </nav>

      {!imported ? <>
      <section className="feasibility-kpis" id="resumo" aria-label="Resumo executivo da viabilidade">
        <article className="feasibility-kpi-primary"><span>VGV disponível</span><strong>{money(calculated.available_vgv)}</strong><small>{calculated.available_units} unidade(s) comercializável(is)</small></article>
        <article className={`feasibility-kpi-primary ${Number(calculated.profit) >= 0 ? "positive" : "danger"}`}><span>Lucro projetado</span><strong>{money(calculated.profit)}</strong><small>após todos os custos estimados</small></article>
        <article className={`feasibility-kpi-primary ${Number(calculated.margin_pct) >= 20 ? "positive" : ""}`}><span>Margem</span><strong>{pct(calculated.margin_pct)}</strong><small>sobre VGV disponível</small></article>
        <article className="feasibility-kpi-primary danger"><span>Exposição máxima</span><strong>{money(calculated.exposure_max)}</strong><small>{monthLabel(study, Number(calculated.exposure_month ?? 0))}</small></article>
        <article><span>VGV bruto</span><strong>{money(calculated.gross_vgv)}</strong><small>{calculated.total_units} unidade(s)</small></article>
        <article><span>Permuta física</span><strong>{money(calculated.barter_vgv)}</strong><small>{calculated.barter_units} unidade(s) fora do VGV disponível</small></article>
        <article><span>TIR do projeto</span><strong>{pct(calculated.irr_annual_pct)}</strong><small>{calculated.irr_monthly_pct == null ? "fluxo ainda insuficiente" : `${pct(calculated.irr_monthly_pct)} a.m.`}</small></article>
        <article><span>VPL</span><strong>{money(calculated.npv)}</strong><small>taxa de desconto {pct(study.discount_rate_annual_pct)} a.a.</small></article>
        <article><span>Área construída</span><strong>{number(calculated.built_area_m2, 0)} m²</strong><small>{number(calculated.apartment_area_m2, 0)} m² em apartamentos</small></article>
        <article><span>Custo da obra</span><strong>{money(calculated.construction_cost)}</strong><small>{calculated.built_area_m2 > 0 ? money(Number(calculated.construction_cost) / Number(calculated.built_area_m2)) : "—"} / m² médio</small></article>
        <article><span>Custo total</span><strong>{money(calculated.total_cost)}</strong><small>{calculated.available_vgv > 0 ? pct(Number(calculated.total_cost) / Number(calculated.available_vgv) * 100) : "—"} do VGV disponível</small></article>
        <article><span>Payback</span><strong>{calculated.payback_month == null ? "—" : monthLabel(study, Number(calculated.payback_month))}</strong><small>retorno acumulado ao caixa positivo</small></article>
      </section>

      </> : null}
    {study.status === "converted" ? <div className="feasibility-note"><strong>Baseline aprovado e congelado.</strong> Este estudo originou o empreendimento e permanece como referência histórica para comparar a viabilidade inicial com a previsão atual e o realizado.</div> : null}

    <NativeDocumentSource supabase={supabase} companyId={companyId} proposalId={imported?.proposal_id}/>
    <FeasibilityStudyEditor key={`${study.id}:${study.updated_at}`} initial={editorData} studyId={study.id} proposalId={imported?.proposal_id} revision={imported?.revision} updatedAt={study.updated_at} sourceFile={imported?.source_file} canEdit={editable} entities={entities} legalEntityId={study.legal_entity_id}/>
    {!imported ? <FeasibilitySalesPlanManager studyId={study.id} salesVelocities={salesVelocities} availableUnits={Number(calculated.available_units ?? 0)} editable={editable} /> : null}

    {!imported ? <>
    <section className="feasibility-two feasibility-section" id="resultado">
      <div className="feasibility-card"><div className="feasibility-section-title"><div><span>Resultado econômico</span><h2>Composição dos custos</h2></div></div><div className="registry-table-wrap"><table className="registry-table feasibility-metric-table"><thead><tr><th>Conta</th><th>Valor</th></tr></thead><tbody>{costRows.map(([label,value]) => <tr key={String(label)}><td>{label}</td><td><strong>{money(value)}</strong></td></tr>)}<tr><td><strong>Custo total</strong></td><td><strong>{money(calculated.total_cost)}</strong></td></tr><tr><td><strong>Lucro</strong></td><td><strong>{money(calculated.profit)}</strong></td></tr></tbody></table></div></div>
      <div className="feasibility-card"><div className="feasibility-section-title"><div><span>Terreno</span><h2>Carga econômica</h2></div></div><p className="feasibility-note">A permuta é apresentada como carga econômica do terreno para comparação entre oportunidades, mas não é somada novamente ao custo da DRE.</p><div className="registry-table-wrap"><table className="registry-table feasibility-metric-table"><tbody><tr><td>Permuta física pelo VGV</td><td><strong>{money(calculated.barter_vgv)}</strong></td></tr><tr><td>Terreno e Viabilização em caixa</td><td><strong>{money(calculated.land_cost)}</strong></td></tr><tr><td><strong>Carga econômica do terreno</strong></td><td><strong>{money(Number(calculated.barter_vgv)+Number(calculated.land_cost))}</strong></td></tr><tr><td>Carga / VGV bruto</td><td><strong>{calculated.gross_vgv > 0 ? pct((Number(calculated.barter_vgv)+Number(calculated.land_cost))/Number(calculated.gross_vgv)*100) : "—"}</strong></td></tr></tbody></table></div></div>
    </section>

    <section className="feasibility-card feasibility-section" id="fluxo">
      <div className="feasibility-section-title"><div><span>Fluxo projetado</span><h2>Entradas, saídas e exposição de caixa</h2></div><p>{cashflow.length} mês(es) simulados</p></div>
      <div className="registry-table-wrap feasibility-flow"><table className="registry-table"><thead><tr><th>Mês</th><th>Vendas</th><th>Recebimentos</th><th>Terreno</th><th>Projetos</th><th>Obra</th><th>Comissão</th><th>Impostos</th><th>Marketing</th><th>Central</th><th>Financeiro</th><th>Contingência</th><th>Caixa mês</th><th>Acumulado</th></tr></thead><tbody>{cashflow.map(row => <tr key={row.month}><td><strong>{monthLabel(study,row.month)}</strong></td><td>{money(row.sales)}</td><td>{money(row.receipts)}</td><td>{money(row.land)}</td><td>{money(row.projects)}</td><td>{money(row.construction)}</td><td>{money(row.commission)}</td><td>{money(row.taxes)}</td><td>{money(row.marketing)}</td><td>{money(row.centralOffice)}</td><td>{money(row.financial)}</td><td>{money(row.contingency)}</td><td><strong>{money(row.net)}</strong></td><td><strong>{money(row.cumulative)}</strong></td></tr>)}</tbody></table></div>
    </section>

    </> : null}
    {study.status === "draft" && canApprove && !imported ? <section className="feasibility-card feasibility-section" id="decisao">
      <div className="feasibility-section-title"><div><span>Decisão de investimento</span><h2>Aprovar permuta e criar empreendimento</h2></div><p>Esta ação congela o estudo e cria a obra em Planejamento.</p></div>
      <div className="feasibility-note feasibility-warning">Depois da aprovação, as premissas deste estudo não poderão ser alteradas. O snapshot passa a ser o baseline econômico original do empreendimento.</div>
      <form action={approveAndConvertFeasibilityStudy} className="feasibility-actions"><input type="hidden" name="study_id" value={study.id}/><button className="feasibility-primary" type="submit">Aprovar permuta e criar empreendimento</button></form>
    </section> : null}
    </div>
  </AppShell>;
}
