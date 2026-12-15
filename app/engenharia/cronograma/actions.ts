"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fetchAllRows } from "@/lib/supabase-pagination";
import { requireCompanyPermission } from "@/lib/workspace";
import { linkBudgetItemsToCatalog } from "@/lib/budget-service-link";
import { defaultStageWindow, planScheduleFromBudget } from "./schedule-generation.mjs";
import { extractSchedulePayload } from "./schedule-portable.mjs";
import { loadProjectForecast } from "@/lib/forecast/server";
import { loadScheduleData, replanNote, scheduleToday } from "./schedule-data";
import { planMove, type ScheduleMove } from "./schedule-plan";
import { summarizeForecast } from "@/lib/forecast/schedule-summary.mjs";

const LIST_PATH = "/engenharia/cronograma";
const baselineStatuses = new Set(["draft", "review", "approved", "archived"]);
const planningStatuses = new Set(["draft", "reviewed", "approved"]);
const relationTypes = new Set(["FS", "SS", "FF", "SF"]);

type Takeoff = {
  id: string;
  service_id: string;
  location_id: string | null;
  total_quantity: number;
  unit_snapshot: string;
};
type Service = { id: string; code: string; description: string; unit: string };
type Location = { id: string; code: string; name: string; sort_order: number };
type BudgetItem = { service_id: string | null; total_direct_cost: number; status: "active" | "inactive" };

function refreshSchedule() {
  for (const path of [LIST_PATH, "/execucao/cronograma", "/engenharia/curvas", "/engenharia/previsao-financeira",
    "/financeiro/previsao-saidas", "/financeiro/fluxo-de-caixa", "/dashboard"]) revalidatePath(path);
}

function text(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

function optional(formData: FormData, key: string) {
  return text(formData, key) || null;
}

function numberValue(formData: FormData, key: string, fallback = Number.NaN) {
  const rawValue = text(formData, key);
  if (!rawValue) return fallback;
  const normalized = rawValue.includes(",")
    ? rawValue.replace(/\./g, "").replace(",", ".")
    : rawValue;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : fallback;
}

function resultUrl(message: string, type: "error" | "success" = "error", baselineId?: string | null) {
  const params = new URLSearchParams({ [type]: message });
  if (baselineId) params.set("baseline", baselineId);
  return `${LIST_PATH}?${params.toString()}`;
}

function parseIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toIsoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function isWorkday(date: Date, saturday: boolean) {
  const day = date.getUTCDay();
  return day !== 0 && (saturday || day !== 6);
}

function normalizeStartDate(date: Date, saturday: boolean) {
  const current = new Date(date);
  while (!isWorkday(current, saturday)) current.setUTCDate(current.getUTCDate() + 1);
  return current;
}

function addWorkdays(start: Date, durationDays: number, saturday: boolean) {
  const current = normalizeStartDate(start, saturday);
  let remaining = Math.max(1, Math.trunc(durationDays)) - 1;
  while (remaining > 0) {
    current.setUTCDate(current.getUTCDate() + 1);
    if (isWorkday(current, saturday)) remaining -= 1;
  }
  return current;
}

async function loadBaseline(formData: FormData, permission = "schedule.manage") {
  const baselineId = text(formData, "baseline_id");
  const { supabase, companyId, projectId, userId } = await requireCompanyPermission(permission);
  if (!projectId) redirect(resultUrl("Selecione uma obra antes de usar o cronograma."));
  if (!baselineId) redirect(resultUrl("Selecione uma linha de base."));

  const { data: baseline } = await supabase
    .from("engineering_schedule_baselines")
    .select("id, project_id, budget_id, start_date, work_on_saturday, status")
    .eq("id", baselineId)
    .eq("company_id", companyId)
    .maybeSingle();

  if (!baseline || baseline.status === "archived") {
    redirect(resultUrl("A linha de base selecionada não está disponível."));
  }

  if (baseline.status === "approved") {
    redirect(resultUrl("Esta base já foi aprovada. Use a reprogramação para ajustar as datas atuais.", "error", baseline.id));
  }
  // Usa a obra da própria linha de base (o seletor pode ter mudado em outra aba).
  return { supabase, companyId, projectId: baseline.project_id as string, userId, baseline };
}

export async function createScheduleBaseline(formData: FormData) {
  const code = text(formData, "code").toUpperCase();
  const name = text(formData, "name");
  const version = text(formData, "version").toUpperCase() || "LB-00";
  const budgetId = text(formData, "budget_id");
  const startDate = text(formData, "start_date");
  const workOnSaturday = formData.get("work_on_saturday") === "on";

  if (!code || !name || !budgetId || !parseIsoDate(startDate)) {
    redirect(resultUrl("Informe código, nome, revisão do orçamento e data de início."));
  }

  const { supabase, companyId, projectId, userId } = await requireCompanyPermission("schedule.manage");
  if (!projectId) redirect(resultUrl("Selecione uma obra."));

  const { data: budget } = await supabase
    .from("engineering_budgets")
    .select("id, status, is_base")
    .eq("id", budgetId)
    .eq("company_id", companyId)
    .eq("project_id", projectId)
    .maybeSingle();

  if (!budget || budget.status === "archived") {
    redirect(resultUrl("A revisão do orçamento não está disponível."));
  }
  if (budget.status !== "approved") {
    redirect(resultUrl("A linha de base exige uma revisão de orçamento aprovada."));
  }
  if (budget.is_base !== true) {
    redirect(resultUrl("A linha de base deve usar o orçamento base aprovado da obra."));
  }

  const { data, error } = await supabase
    .from("engineering_schedule_baselines")
    .insert({
      company_id: companyId,
      project_id: projectId,
      budget_id: budgetId,
      code,
      name,
      version,
      start_date: startDate,
      work_on_saturday: workOnSaturday,
      notes: optional(formData, "notes"),
      status: "draft",
      created_by: userId,
    })
    .select("id")
    .single();

  if (error || !data) {
    const message = error?.code === "23505" ? "Já existe uma linha de base com esse código e versão." : error?.message ?? "Não foi possível criar a linha de base.";
    redirect(resultUrl(message));
  }

  refreshSchedule();
  redirect(resultUrl("Linha de base criada. Agora gere ou cadastre as atividades.", "success", data.id));
}

export async function createScheduleActivity(formData: FormData) {
  const references = await loadBaseline(formData);
  const code = text(formData, "code").toUpperCase();
  const name = text(formData, "name");
  const serviceId = optional(formData, "service_id");
  const locationId = optional(formData, "location_id");
  const unit = text(formData, "unit") || "un";
  const quantity = numberValue(formData, "quantity", 0);
  const productivity = numberValue(formData, "productivity", 1);
  const teamCount = numberValue(formData, "team_count", 1);
  const plannedStartRaw = text(formData, "planned_start");
  const plannedStartDate = parseIsoDate(plannedStartRaw);
  const status = text(formData, "planning_status") || "draft";
  const predecessorId = optional(formData, "predecessor_id");
  const relationType = text(formData, "relation_type") || "FS";
  const lagDays = Math.trunc(numberValue(formData, "lag_days", 0));

  if (!code || !name || !plannedStartDate || quantity < 0 || productivity <= 0 || teamCount <= 0 || !planningStatuses.has(status) || !relationTypes.has(relationType)) {
    redirect(resultUrl("Revise os dados da atividade.", "error", references.baseline.id));
  }

  const durationDays = numberValue(formData, "duration_override", Math.max(1, Math.ceil(quantity / (productivity * teamCount))));
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 7300) {
    redirect(resultUrl("Revise a duração em dias úteis.", "error", references.baseline.id));
  }
  const normalizedStart = normalizeStartDate(plannedStartDate, references.baseline.work_on_saturday);
  const plannedFinish = addWorkdays(normalizedStart, durationDays, references.baseline.work_on_saturday);

  const { data, error } = await references.supabase
    .from("engineering_schedule_activities")
    .insert({
      company_id: references.companyId,
      project_id: references.projectId,
      baseline_id: references.baseline.id,
      service_id: serviceId,
      location_id: locationId,
      code,
      name,
      unit_snapshot: unit,
      quantity_snapshot: quantity,
      productivity_per_team_day: productivity,
      team_count: teamCount,
      duration_days: durationDays,
      planned_start: toIsoDate(normalizedStart),
      planned_finish: toIsoDate(plannedFinish),
      planned_cost: Math.max(0, numberValue(formData, "planned_cost", 0)),
      sort_order: Math.trunc(numberValue(formData, "sort_order", 0)),
      planning_status: status,
      source: "manual",
      notes: optional(formData, "notes"),
      record_status: "active",
      created_by: references.userId,
    })
    .select("id")
    .single();

  if (error || !data) {
    const message = error?.code === "23505" ? `Já existe uma atividade com o código ${code}.` : error?.message ?? "Não foi possível criar a atividade.";
    redirect(resultUrl(message, "error", references.baseline.id));
  }

  if (predecessorId) {
    const { error: dependencyError } = await references.supabase.from("engineering_schedule_dependencies").insert({
      company_id: references.companyId,
      project_id: references.projectId,
      baseline_id: references.baseline.id,
      predecessor_id: predecessorId,
      successor_id: data.id,
      relation_type: relationType,
      lag_days: Number.isFinite(lagDays) ? lagDays : 0,
      created_by: references.userId,
    });
    if (dependencyError) redirect(resultUrl(dependencyError.message, "error", references.baseline.id));
  }

  refreshSchedule();
  redirect(resultUrl("Atividade adicionada ao cronograma.", "success", references.baseline.id));
}

export async function updateScheduleActivity(formData: FormData) {
  const references = await loadBaseline(formData);
  const activityId = text(formData, "activity_id");
  const code = text(formData, "code").toUpperCase();
  const name = text(formData, "name");
  const serviceId = optional(formData, "service_id");
  const locationId = optional(formData, "location_id");
  const quantity = numberValue(formData, "quantity", 0);
  const productivity = numberValue(formData, "productivity", 1);
  const teamCount = numberValue(formData, "team_count", 1);
  const plannedStartDate = parseIsoDate(text(formData, "planned_start"));
  const status = text(formData, "planning_status");
  const recordStatus = text(formData, "record_status") || "active";
  const predecessorId = optional(formData, "predecessor_id");
  const relationType = text(formData, "relation_type") || "FS";
  const lagDays = Math.trunc(numberValue(formData, "lag_days", 0));

  if (!activityId || !code || !name || !plannedStartDate || quantity < 0 || productivity <= 0 || teamCount <= 0 || !planningStatuses.has(status) || !["active", "inactive"].includes(recordStatus) || !relationTypes.has(relationType) || predecessorId === activityId) {
    redirect(resultUrl("Revise os dados da atividade.", "error", references.baseline.id));
  }

  const durationDays = numberValue(formData, "duration_override", Math.max(1, Math.ceil(quantity / (productivity * teamCount))));
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 7300) {
    redirect(resultUrl("Revise a duração em dias úteis.", "error", references.baseline.id));
  }
  const normalizedStart = normalizeStartDate(plannedStartDate, references.baseline.work_on_saturday);
  const plannedFinish = addWorkdays(normalizedStart, durationDays, references.baseline.work_on_saturday);

  const { error } = await references.supabase
    .from("engineering_schedule_activities")
    .update({
      service_id: serviceId,
      location_id: locationId,
      code,
      name,
      unit_snapshot: text(formData, "unit") || "un",
      quantity_snapshot: quantity,
      productivity_per_team_day: productivity,
      team_count: teamCount,
      duration_days: durationDays,
      planned_start: toIsoDate(normalizedStart),
      planned_finish: toIsoDate(plannedFinish),
      planned_cost: Math.max(0, numberValue(formData, "planned_cost", 0)),
      sort_order: Math.trunc(numberValue(formData, "sort_order", 0)),
      planning_status: status,
      notes: optional(formData, "notes"),
      record_status: recordStatus,
      updated_at: new Date().toISOString(),
    })
    .eq("id", activityId)
    .eq("baseline_id", references.baseline.id)
    .eq("company_id", references.companyId)
    .eq("project_id", references.projectId);

  if (error) redirect(resultUrl(error.message, "error", references.baseline.id));

  // O formulário exibe só a predecessora principal. Preserve os demais vínculos.
  const previous = optional(formData, "previous_predecessor");
  const link = {
    predecessor_id: predecessorId,
    relation_type: relationType,
    lag_days: Number.isFinite(lagDays) ? lagDays : 0,
  };
  const table = references.supabase.from("engineering_schedule_dependencies");
  if (previous) {
    const mutation = predecessorId ? table.update(link) : table.delete();
    const { error: linkError } = await mutation
      .eq("predecessor_id", previous)
      .eq("successor_id", activityId)
      .eq("baseline_id", references.baseline.id)
      .eq("project_id", references.projectId)
      .eq("company_id", references.companyId);
    if (linkError) redirect(resultUrl(linkError.message, "error", references.baseline.id));
  } else if (predecessorId) {
    const { error: linkError } = await table.insert({
      ...link,
      company_id: references.companyId,
      project_id: references.projectId,
      baseline_id: references.baseline.id,
      successor_id: activityId,
      created_by: references.userId,
    });
    if (linkError) redirect(resultUrl(linkError.message, "error", references.baseline.id));
  }

  refreshSchedule();
  redirect(resultUrl("Atividade atualizada.", "success", references.baseline.id));
}

export async function updateScheduleBaselineStatus(formData: FormData) {
  const references = await loadBaseline(formData);
  const status = text(formData, "status");
  if (!baselineStatuses.has(status) || status === "archived") {
    redirect(resultUrl("Status inválido para a linha de base.", "error", references.baseline.id));
  }

  if (status === "approved") {
    const { count } = await references.supabase
      .from("engineering_schedule_activities")
      .select("id", { count: "exact", head: true })
      .eq("baseline_id", references.baseline.id)
      .eq("record_status", "active")
      .neq("planning_status", "approved");
    if ((count ?? 0) > 0) redirect(resultUrl("Aprove todas as atividades antes de oficializar a linha de base.", "error", references.baseline.id));
  }

  const { error } = await references.supabase
    .from("engineering_schedule_baselines")
    .update({
      status,
      approved_at: status === "approved" ? new Date().toISOString() : null,
      approved_by: status === "approved" ? references.userId : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", references.baseline.id)
    .eq("company_id", references.companyId)
    .eq("project_id", references.projectId);

  if (error) redirect(resultUrl(error.message, "error", references.baseline.id));
  refreshSchedule();
  redirect(resultUrl(status === "approved" ? "Linha de base aprovada e oficializada." : "Status da linha de base atualizado.", "success", references.baseline.id));
}

// Aprova de uma vez todas as atividades ativas da linha de base (antes era preciso
// abrir e aprovar atividade por atividade para poder oficializar a linha de base).
export async function approveAllScheduleActivities(formData: FormData) {
  const references = await loadBaseline(formData);
  const { data, error } = await references.supabase
    .from("engineering_schedule_activities")
    .update({ planning_status: "approved", updated_at: new Date().toISOString() })
    .eq("baseline_id", references.baseline.id)
    .eq("company_id", references.companyId)
    .eq("project_id", references.projectId)
    .eq("record_status", "active")
    .neq("planning_status", "approved")
    .select("id");
  if (error) redirect(resultUrl(error.message, "error", references.baseline.id));
  refreshSchedule();
  redirect(resultUrl(`${data?.length ?? 0} atividade(s) aprovada(s).`, "success", references.baseline.id));
}

export async function generateScheduleFromTakeoffs(formData: FormData) {
  const references = await loadBaseline(formData);
  const { supabase, companyId, projectId, userId, baseline } = references;

  const existingCountResult = await supabase
    .from("engineering_schedule_activities")
    .select("id", { count: "exact", head: true })
    .eq("baseline_id", baseline.id)
    .eq("record_status", "active");
  if ((existingCountResult.count ?? 0) > 0) {
    redirect(resultUrl("Esta linha de base já possui atividades. Use outra revisão para gerar novamente.", "error", baseline.id));
  }

  const linkResult = await linkBudgetItemsToCatalog({ supabase, companyId, budgetId: baseline.budget_id, userId });
  if (linkResult.error) redirect(resultUrl(`Não foi possível vincular os serviços do orçamento ao catálogo: ${linkResult.error}`, "error", baseline.id));

  const [takeoffsResult, servicesResult, locationsResult, budgetItemsResult] = await Promise.all([
    fetchAllRows<Takeoff>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_takeoffs")
        .select("id, service_id, location_id, total_quantity, unit_snapshot")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .eq("budget_id", baseline.budget_id)
        .eq("status", "approved")
        .eq("record_status", "active")
        .order("created_at")
        .range(from, to);
      return { data: (data ?? []) as Takeoff[], error };
    }),
    fetchAllRows<Service>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_services")
        .select("id, code, description, unit")
        .eq("company_id", companyId)
        .eq("status", "active")
        .range(from, to);
      return { data: (data ?? []) as Service[], error };
    }),
    fetchAllRows<Location>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_takeoff_locations")
        .select("id, code, name, sort_order")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .eq("status", "active")
        .order("sort_order")
        .order("code")
        .range(from, to);
      return { data: (data ?? []) as Location[], error };
    }),
    fetchAllRows<BudgetItem>(async (from, to) => {
      const { data, error } = await supabase
        .from("engineering_budget_items")
        .select("service_id, total_direct_cost, quantity, status")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .eq("budget_id", baseline.budget_id)
        .range(from, to);
      return { data: (data ?? []) as BudgetItem[], error };
    }),
  ]);

  if (takeoffsResult.error || servicesResult.error || locationsResult.error || budgetItemsResult.error) {
    redirect(resultUrl("Não foi possível carregar os dados necessários para gerar o cronograma.", "error", baseline.id));
  }

  const budgetHasService = budgetItemsResult.data.some((item) => item.service_id && item.status === "active" && Number(item.total_direct_cost) > 0);
  if (!budgetHasService && takeoffsResult.data.length === 0) {
    redirect(resultUrl("A revisão do orçamento não possui serviços com valor para gerar o cronograma.", "error", baseline.id));
  }

  // Fundação: todo serviço do orçamento vira atividade e a soma das partes de um
  // serviço sempre iguala o valor daquele serviço no orçamento (rateio por quantidade).
  const plan = planScheduleFromBudget({
    services: servicesResult.data,
    budgetItems: budgetItemsResult.data,
    takeoffCells: takeoffsResult.data.map((takeoff) => ({
      service_id: takeoff.service_id,
      location_id: takeoff.location_id,
      total_quantity: Number(takeoff.total_quantity),
      unit_snapshot: takeoff.unit_snapshot,
    })),
    locations: locationsResult.data,
  });

  if (plan.activities.length === 0) redirect(resultUrl("Nenhuma atividade pôde ser gerada.", "error", baseline.id));

  // Datas: cada serviço recebe uma janela típica da sua etapa (fundação, estrutura,
  // alvenaria, acabamentos...) proporcional ao prazo da obra (início da linha de
  // base até a entrega prevista do empreendimento; sem entrega, 30 meses). Os
  // locais de um mesmo serviço dividem a janela em sequência.
  const saturday = baseline.work_on_saturday;
  const baselineStart = normalizeStartDate(parseIsoDate(baseline.start_date)!, saturday);
  const { data: projectDates } = await supabase.from("projects").select("delivery_date").eq("id", projectId).eq("company_id", companyId).maybeSingle();
  const delivery = parseIsoDate(String(projectDates?.delivery_date ?? "").slice(0, 10));
  let totalWorkdays = 0;
  if (delivery && delivery > baselineStart) {
    const cursor = new Date(baselineStart);
    while (cursor <= delivery) { if (isWorkday(cursor, saturday)) totalWorkdays += 1; cursor.setUTCDate(cursor.getUTCDate() + 1); }
  }
  if (totalWorkdays < 20) totalWorkdays = saturday ? 780 : 650;
  const serviceCodeById = new Map(servicesResult.data.map((service) => [service.id, service.code]));
  const partsByService = new Map<string, number>();
  plan.activities.forEach((activity) => partsByService.set(activity.serviceId, (partsByService.get(activity.serviceId) ?? 0) + 1));
  const partIndexByService = new Map<string, number>();
  const generatedActivities = plan.activities.map((activity, index) => {
    const [startFraction, durationFraction] = defaultStageWindow(serviceCodeById.get(activity.serviceId));
    const parts = partsByService.get(activity.serviceId) ?? 1;
    const partIndex = partIndexByService.get(activity.serviceId) ?? 0;
    partIndexByService.set(activity.serviceId, partIndex + 1);
    const windowDays = Math.max(parts * 5, Math.round(durationFraction * totalWorkdays));
    const duration = Math.max(5, Math.floor(windowDays / parts));
    const offset = Math.round(startFraction * totalWorkdays) + partIndex * duration;
    const start = offset > 0 ? addWorkdays(baselineStart, offset + 1, saturday) : new Date(baselineStart);
    const finish = addWorkdays(start, duration, saturday);
    const quantity = Math.max(0, Number(activity.quantity));
    return {
      company_id: companyId,
      project_id: projectId,
      baseline_id: baseline.id,
      service_id: activity.serviceId,
      location_id: activity.locationId,
      code: activity.code,
      name: activity.name,
      unit_snapshot: activity.unit,
      quantity_snapshot: quantity,
      productivity_per_team_day: quantity > 0 ? quantity / duration : 1,
      team_count: 1,
      duration_days: duration,
      planned_start: toIsoDate(start),
      planned_finish: toIsoDate(finish),
      planned_cost: activity.plannedCost,
      sort_order: index + 1,
      planning_status: "draft",
      source: "takeoff",
      notes: "Premissa inicial: janela típica da etapa proporcional ao prazo da obra, 1 equipe. Valor ancorado no orçamento. Revisar produtividade, equipe e predecessora.",
      record_status: "active",
      created_by: userId,
    };
  });

  const { data: inserted, error: insertError } = await supabase
    .from("engineering_schedule_activities")
    .insert(generatedActivities)
    .select("id, code");
  if (insertError || !inserted) redirect(resultUrl(insertError?.message ?? "Não foi possível gerar as atividades.", "error", baseline.id));

  const activityIdByCode = new Map(inserted.map((activity) => [activity.code, activity.id]));
  const dependencies = plan.dependencies
    .map((dependency) => ({
      company_id: companyId,
      project_id: projectId,
      baseline_id: baseline.id,
      predecessor_id: activityIdByCode.get(dependency.predecessorCode),
      successor_id: activityIdByCode.get(dependency.successorCode),
      relation_type: "FS",
      lag_days: 0,
      created_by: userId,
    }))
    .filter((dependency) => dependency.predecessor_id && dependency.successor_id);

  if (dependencies.length > 0) {
    const { error: dependencyError } = await supabase.from("engineering_schedule_dependencies").insert(dependencies);
    if (dependencyError) redirect(resultUrl(dependencyError.message, "error", baseline.id));
  }

  refreshSchedule();
  const budgetValueLabel = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(plan.totals.budgetValue);
  redirect(resultUrl(`${plan.activities.length} atividade(s) gerada(s) para ${plan.totals.serviceCount} serviço(s) do orçamento (${budgetValueLabel}). Valores ancorados no orçamento; revise as premissas de produtividade.`, "success", baseline.id));
}

type ScheduleActivityRow = {
  id: string;
  code: string;
  planned_start: string;
  planned_finish: string;
  duration_days: number;
  team_count: number;
  productivity_per_team_day: number;
  quantity_snapshot: number;
  planning_status: string;
};

// Reimporta o cronograma a partir do HTML exportado (editado por IA). Aplica
// SOMENTE planejamento no tempo (datas, durações, equipes/produtividade) e as
// amarrações. Valores, serviço, local e quantidade ficam travados no orçamento.
export async function importScheduleFromHtml(formData: FormData) {
  const references = await loadBaseline(formData);
  const { supabase, companyId, projectId, userId, baseline } = references;

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    redirect(resultUrl("Selecione o arquivo HTML do cronograma exportado.", "error", baseline.id));
  }
  if (file.size > 8 * 1024 * 1024) {
    redirect(resultUrl("Arquivo muito grande. Use o HTML exportado pelo próprio sistema.", "error", baseline.id));
  }

  const html = await file.text();
  const extracted = extractSchedulePayload(html);
  if (!extracted.ok) redirect(resultUrl(extracted.error, "error", baseline.id));
  const payload = extracted.payload;

  if (payload.meta.baselineId && payload.meta.baselineId !== baseline.id) {
    redirect(resultUrl("Este arquivo pertence a outra linha de base. Selecione a linha de base correspondente.", "error", baseline.id));
  }

  const currentActivities = await fetchAllRows<ScheduleActivityRow>(async (from, to) => {
    const { data, error } = await supabase
      .from("engineering_schedule_activities")
      .select("id, code, planned_start, planned_finish, duration_days, team_count, productivity_per_team_day, quantity_snapshot, planning_status")
      .eq("company_id", companyId)
      .eq("project_id", projectId)
      .eq("baseline_id", baseline.id)
      .eq("record_status", "active")
      .range(from, to);
    return { data: (data ?? []) as ScheduleActivityRow[], error };
  });
  if (currentActivities.error) redirect(resultUrl("Não foi possível carregar as atividades atuais.", "error", baseline.id));

  const activityByCode = new Map(currentActivities.data.map((activity) => [activity.code, activity]));
  const saturday = baseline.work_on_saturday;

  const updates: { id: string; changes: Record<string, unknown> }[] = [];
  let unmatched = 0;
  payload.activities.forEach((incoming) => {
    const current = activityByCode.get(incoming.code);
    if (!current) { unmatched += 1; return; }

    const startDate = parseIsoDate(String(incoming.plannedStart ?? "").slice(0, 10));
    if (!startDate) { unmatched += 1; return; }
    const duration = Math.max(1, Math.trunc(Number(incoming.durationDays) || current.duration_days || 1));
    const normalizedStart = normalizeStartDate(startDate, saturday);
    const finish = addWorkdays(normalizedStart, duration, saturday);

    const teamCount = Number(incoming.teamCount);
    const productivity = Number(incoming.productivity);
    const status = String(incoming.planningStatus ?? "");

    updates.push({
      id: current.id,
      changes: {
        planned_start: toIsoDate(normalizedStart),
        planned_finish: toIsoDate(finish),
        duration_days: duration,
        team_count: Number.isFinite(teamCount) && teamCount > 0 ? teamCount : current.team_count,
        productivity_per_team_day: Number.isFinite(productivity) && productivity > 0 ? productivity : current.productivity_per_team_day,
        planning_status: planningStatuses.has(status) ? status : current.planning_status,
        updated_at: new Date().toISOString(),
      },
    });
  });

  if (updates.length === 0) {
    redirect(resultUrl("Nenhuma atividade do arquivo corresponde a esta linha de base (confira os códigos).", "error", baseline.id));
  }

  for (const update of updates) {
    const { error } = await supabase
      .from("engineering_schedule_activities")
      .update(update.changes)
      .eq("id", update.id)
      .eq("baseline_id", baseline.id)
      .eq("company_id", companyId)
      .eq("project_id", projectId);
    if (error) redirect(resultUrl(`Falha ao atualizar atividade: ${error.message}`, "error", baseline.id));
  }

  // Reconstrói as amarrações a partir do arquivo (por código).
  const { error: deleteError } = await supabase
    .from("engineering_schedule_dependencies")
    .delete()
    .eq("baseline_id", baseline.id)
    .eq("company_id", companyId);
  if (deleteError) redirect(resultUrl(deleteError.message, "error", baseline.id));

  const seen = new Set<string>();
  const newDependencies = (payload.dependencies ?? [])
    .map((dependency) => {
      const predecessor = activityByCode.get(dependency.predecessorCode);
      const successor = activityByCode.get(dependency.successorCode);
      const relation = String(dependency.relationType ?? "FS");
      if (!predecessor || !successor || predecessor.id === successor.id || !relationTypes.has(relation)) return null;
      const key = `${predecessor.id}:${successor.id}`;
      if (seen.has(key)) return null;
      seen.add(key);
      return {
        company_id: companyId,
        project_id: projectId,
        baseline_id: baseline.id,
        predecessor_id: predecessor.id,
        successor_id: successor.id,
        relation_type: relation,
        lag_days: Math.trunc(Number(dependency.lagDays) || 0),
        created_by: userId,
      };
    })
    .filter((dependency): dependency is NonNullable<typeof dependency> => dependency !== null);

  if (newDependencies.length > 0) {
    const { error: dependencyError } = await supabase.from("engineering_schedule_dependencies").insert(newDependencies);
    if (dependencyError) redirect(resultUrl(dependencyError.message, "error", baseline.id));
  }

  refreshSchedule();
  const unmatchedNote = unmatched > 0 ? ` ${unmatched} atividade(s) do arquivo sem correspondência foram ignoradas.` : "";
  redirect(resultUrl(`Cronograma reimportado: ${updates.length} atividade(s) e ${newDependencies.length} amarração(ões) atualizadas. Valores mantidos travados no orçamento.${unmatchedNote}`, "success", baseline.id));
}

type DatesRequest = { baselineId: string; version: string; move: ScheduleMove };
const stale = "O cronograma mudou. Atualize a página para conferir as datas antes de continuar.";

async function readPlan(request: DatesRequest, write: boolean) {
  const { supabase, companyId, projectId, userId } = await requireCompanyPermission("schedule.view");
  if (!projectId) return { error: stale } as const;
  const { data: base, error } = await supabase.from("engineering_schedule_baselines")
    .select("id, status, work_on_saturday").eq("id", request.baselineId)
    .eq("company_id", companyId).eq("project_id", projectId).maybeSingle();
  if (error || !base || base.status === "archived") return { error: stale } as const;
  if (write) {
    const permission = base.status === "approved" ? "execution.schedule.manage" : "schedule.manage";
    const workspace = await requireCompanyPermission(permission);
    if (workspace.projectId !== projectId || workspace.companyId !== companyId) return { error: stale } as const;
  }
  const today = scheduleToday();
  const grid = await loadScheduleData(supabase, companyId, projectId, base, today);
  if (grid.error || grid.version !== request.version) return { error: stale } as const;
  const plan = planMove(grid, base, request.move);
  if (plan.error || !plan.changes.length) return { error: plan.error || "Não há alteração de datas." } as const;
  return { error: null, changes: plan.changes, base, grid, today, supabase, companyId, projectId, userId };
}

export async function scheduleForecast(baselineId: string, preview?: Omit<DatesRequest, "baselineId">) {
  const { supabase, companyId, projectId } = await requireCompanyPermission("schedule.view");
  const plan = preview ? await readPlan({ ...preview, baselineId }, false) : null;
  if (!projectId || (plan && plan.error !== null)) return { error: plan?.error ?? stale, data: null };
  const context = await loadProjectForecast({
    supabase, companyId, projectId, baselineId, asOfDate: plan?.today ?? scheduleToday(),
    scenarioDates: plan ? new Map(plan.changes.map(item => [item.id, item])) : undefined,
  });
  if (context.errors.length || !context.forecast || context.baseline?.id !== baselineId) {
    return { error: "A previsão está incompleta. Confira os avisos na Previsão Financeira.", data: null };
  }
  return { error: null, data: summarizeForecast(context.forecast, context.scenario) };
}

export async function moveScheduleActivity(request: DatesRequest): Promise<{ error: string | null }> {
  const plan = await readPlan(request, true);
  if (plan.error !== null) return { error: plan.error };
  const { changes, base, grid, today, supabase, companyId, projectId, userId } = plan;
  const anchor = changes.find(a => a.id === request.move.movedId);
  const original = grid.activities.find(a => a.id === request.move.movedId);
  if (!anchor || !original) return { error: stale };

  const ids = request.move.memberIds ?? [anchor.id];
  if (base.status !== "approved") {
    // Uma única escrita. Os gatilhos do calendário, da rede e dos pares CER/PPO
    // fazem a propagação na mesma transação, sem salvar uma cadeia pela metade.
    const write = supabase.from("engineering_schedule_activities")
      .update({ planned_start: anchor.plannedStart, planned_finish: anchor.plannedFinish,
        duration_days: anchor.durationDays, updated_at: new Date().toISOString() })
      .eq("company_id", companyId).eq("project_id", projectId).eq("baseline_id", base.id)
      .eq("record_status", "active");
    if (ids.length > 1) {
      const { data, error } = await write.in("id", ids)
        .eq("planned_start", original.planned_start).eq("planned_finish", original.planned_finish).select("id");
      if (error || data?.length !== ids.length) return { error: error?.message ?? stale };
    } else {
      const { data, error } = await write.eq("id", anchor.id).eq("updated_at", original.updated_at).select("id").maybeSingle();
      if (error || !data) return { error: error?.message ?? stale };
    }
  } else {
    // Em execução, nunca reescrever a linha de base. A retificação de hoje
    // modifica somente datas e justificativa, com controle de concorrência.
    const note = replanNote;
    const current = grid.latest.get(anchor.id);
    if (current?.measurement_date === today && ids.length > 1) {
      // Retificação de um grupo já reprogramado hoje. Não substituir medições
      // manuais, notas, quantidades, percentuais ou custos por valores do cliente.
      if (changes.length !== ids.length || ids.some(id => grid.latest.get(id)?.notes !== note)) return { error: stale };
      const { data, error } = await supabase.from("engineering_schedule_progress_measurements")
        .update({ current_start: anchor.plannedStart, current_finish: anchor.plannedFinish, updated_at: new Date().toISOString() })
        .eq("company_id", companyId).eq("project_id", projectId).eq("baseline_id", base.id)
        .eq("measurement_date", today).eq("notes", note).is("voided_at", null)
        .eq("current_start", original.planned_start).eq("current_finish", original.planned_finish)
        .in("activity_id", ids).select("id");
      if (error || data?.length !== ids.length) return { error: error?.message ?? stale };
    } else if (current?.measurement_date === today) {
      const { data, error } = await supabase.from("engineering_schedule_progress_measurements")
        .update({ current_start: anchor.plannedStart, current_finish: anchor.plannedFinish,
          notes: [current.notes, note].filter(Boolean).join("\n"), updated_at: new Date().toISOString() })
        .eq("company_id", companyId).eq("project_id", projectId).eq("baseline_id", base.id)
        .eq("id", current.id).eq("activity_id", anchor.id).eq("updated_at", current.updated_at)
        .is("voided_at", null).select("id").maybeSingle();
      if (error || !data) return { error: error?.message ?? stale };
    } else {
      // POST único e atômico, sem upsert. Um conflito de data cancela o lote.
      const rows = changes.map(item => {
        const m = grid.latest.get(item.id);
        return {
          company_id: companyId, project_id: projectId, baseline_id: base.id, activity_id: item.id,
          measurement_date: today, current_start: item.plannedStart, current_finish: item.plannedFinish,
          actual_start: m?.actual_start ?? null, actual_finish: m?.actual_finish ?? null,
          progress_percent: m?.progress_percent ?? 0, actual_quantity: m?.actual_quantity ?? 0,
          actual_cost: m?.actual_cost ?? 0, team_count: m?.team_count ?? null, notes: note, created_by: userId,
        };
      });
      const { error } = await supabase.from("engineering_schedule_progress_measurements").insert(rows);
      if (error) return { error: error.code === "23505" ? stale : error.message };
    }
  }
  refreshSchedule();
  return { error: null };
}
