"use server";
import { revalidatePath } from "next/cache";
import { requireCompanyPermission } from "@/lib/workspace";
import { fetchAllRows } from "@/lib/supabase-pagination";
import { loadScheduleData, scheduleToday } from "./schedule-data";
import { nextRevision, fromGrid, validate, valid, type Layout, type Plan, type BudgetLine } from "./planning";
import type { ScheduleServiceOption, ScheduleLocationOption } from "./schedule-dialogs";

async function scope(project: string) {
  const ctx = await requireCompanyPermission("schedule.manage");
  if (!ctx.projectId || ctx.projectId !== project)
    throw Error("A obra mudou. Recarregue a tela antes de continuar.");
  return ctx;
}
type Source = { id: string; name: string; code: string; version: string; project_id: string };
export async function loadPlanning(project: string, budget: string, id: string) {
  const { supabase: db, companyId } = await scope(project);
  const [options, projects, items, current, access] = await Promise.all([
    fetchAllRows<Source>(
      async (a, b) =>
        await db
          .from("engineering_schedule_baselines")
          .select("id,name,code,version,project_id")
          .eq("company_id", companyId)
          .neq("status", "archived")
          .order("updated_at", { ascending: false })
          .order("id")
          .range(a, b),
    ),
    fetchAllRows<{ id: string; name: string }>(
      async (a, b) =>
        await db.from("projects").select("id,name").eq("company_id", companyId).order("id").range(a, b),
    ),
    budget
      ? fetchAllRows<BudgetLine>(
          async (a, b) =>
            await db
              .from("engineering_budget_items")
              .select("code,description,service_id,total_direct_cost,quantity")
              .eq("company_id", companyId)
              .eq("project_id", project)
              .eq("budget_id", budget)
              .eq("status", "active")
              .order("id")
              .range(a, b),
        )
      : Promise.resolve({ data: [] as BudgetLine[], error: null }),
    id
      ? db
          .from("engineering_schedule_baselines")
          .select("planning_model")
          .eq("company_id", companyId)
          .eq("project_id", project)
          .eq("id", id)
          .single()
      : Promise.resolve({ data: null, error: null }),
    db.rpc("has_company_permission", { target_company_id: companyId, target_permission: "services.manage" }),
  ]);
  if (options.error || projects.error || items.error || current.error)
    throw Error("Não foi possível carregar o planejamento completo.");
  const names = new Map(projects.data.map((r) => [r.id, r.name]));
  return {
    next: nextRevision(
      options.data.filter((r) => r.project_id === project),
      id,
    ),
    catalog: access.data === true,
    layout: current.data?.planning_model as Layout | null,
    items: items.data,
    sources: options.data
      .filter((r) => names.has(r.project_id) && r.id !== id)
      .map((r) => ({
        id: r.id,
        label: names.get(r.project_id) + " · " + r.code + " · " + r.version + " · " + r.name,
      })),
  };
}
export async function copyPlanning(project: string, id: string) {
  const { companyId, supabase: db } = await scope(project);
  const { data: source } = await db
    .from("engineering_schedule_baselines")
    .select("id,status,project_id,work_on_saturday,planning_model")
    .eq("company_id", companyId)
    .eq("id", id)
    .neq("status", "archived")
    .single();
  if (!source) throw Error("Origem indisponível.");
  const [locations, grid, services] = await Promise.all([
    fetchAllRows<ScheduleLocationOption>(
      async (a, b) =>
        await db
          .from("engineering_takeoff_locations")
          .select("id,code,name")
          .eq("company_id", companyId)
          .eq("project_id", source.project_id)
          .eq("status", "active")
          .order("sort_order")
          .order("id")
          .range(a, b),
    ),
    loadScheduleData(db, companyId, source.project_id, source, scheduleToday()),
    fetchAllRows<ScheduleServiceOption>(
      async (a, b) =>
        await db
          .from("engineering_services")
          .select("id,code,description,unit")
          .eq("company_id", companyId)
          .eq("status", "active")
          .order("id")
          .range(a, b),
    ),
  ]);
  if (locations.error || grid.failure || services.error) throw Error("Origem incompleta. Recarregue a página.");
  const p = fromGrid(grid.activities, grid.dependencies, locations.data, services.data, source.planning_model);
  const ids = new Set(services.data.map((s) => s.id));

  return {
    ...p,
    lots: p.lots.map((l) => ({ ...l, id: "", code: "" })),
    packs: p.packs.map((t) => ({
      ...t,
      steps: t.steps.map((s) => ({
        ...s,
        owner: "",
        resource: "",
        service: ids.has(s.service) ? s.service : "",
      })),
    })),
    rows: p.rows.map((r) => ({
      ...r,
      service: ids.has(r.service) ? r.service : "",
      qty: 0,
      cost: 0,
      owner: "",
      resource: "",
      risk: "",
      progress: undefined,
      notes: "",
      external: undefined,
      baseStart: undefined,
      baseEnd: undefined,
      critical: false,
    })),
  };
}
export async function savePlanning(req: {
  project: string;
  origin: string;
  version: string;
  budget: string;
  name: string;
  code: string;
  revision: string;
  start: string;
  sat: boolean;
  plan: Plan;
  catalog: ScheduleServiceOption[];
}) {
  const { companyId, supabase: db } = await scope(req.project);
  const p = req.plan;
  if (
    !req.name.trim() ||
    !req.code.trim() ||
    !req.revision.trim() ||
    !valid(req.start) ||
    (!p.packs.length && !p.lots.length)
  )
    return { error: "Informe código, nome, versão, início e pelo menos um lote ou pacote." };
  if (req.origin) {
    const { data } = await db
      .from("engineering_schedule_baselines")
      .select("id,status,work_on_saturday")
      .eq("company_id", companyId)
      .eq("project_id", req.project)
      .eq("id", req.origin)
      .single();
    if (!data) return { error: "Versão de origem indisponível." };
    const current = await loadScheduleData(db, companyId, req.project, data, scheduleToday());
    if (current.failure || current.version !== req.version)
      return { error: "O cronograma mudou em outra sessão. Recarregue antes de copiar." };
  }
  try {
    const levels = Object.fromEntries(validate(p));
    const details = Object.fromEntries(
      p.rows.map((r) => [
        r.key,
        {
          pack: r.pack,
          owner: r.owner,
          resource: r.resource,
          risk: r.risk,
          milestone: r.milestone,
          external: r.external,
          critical: r.critical,
          baseStart: r.baseStart,
          baseEnd: r.baseEnd,
        },
      ]),
    );
    const payload = {
      levels,
      layout: { packs: p.packs, details },
      lots: p.lots,
      edges: p.edges,
      catalog: req.catalog,
      rows: p.rows.map(
        ({
          progress: _progress,
          owner: _owner,
          resource: _resource,
          pack: _pack,
          risk: _risk,
          baseStart: _start,
          baseEnd: _end,
          ...r
        }) => r,
      ),
    };
    const { data, error } = await db.rpc("create_schedule_scenario", {
      p_company: companyId,
      p_project: req.project,
      p_budget: req.budget,
      p_code: req.code,
      p_name: req.name,
      p_version: req.revision,
      p_start: req.start,
      p_saturday: req.sat,
      p_data: payload,
    });
    if (error || !data)
      return {
        error:
          error?.code === "23505"
            ? "Código de versão, serviço ou lote já utilizado. Revise o cadastro."
            : (error?.message ?? "Não foi possível salvar."),
      };
    for (const path of ["/engenharia/cronograma", "/engenharia/servicos", "/engenharia/levantamento"])
      revalidatePath(path);
    return { id: String(data) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Revise o planejamento." };
  }
}
