import { logoDataUrl } from "@/lib/branding/logo.mjs";
import type { ReportBranding } from "@/lib/reports/spec.mjs";
import { todayInBrazil } from "@/lib/reports/format.mjs";

type Query = { select: (columns: string) => Query; eq: (column: string, value: string) => Query; maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }> };
type Client = { from: (table: string) => unknown };

/**
 * Logos and names printed on every report. Explicit company and project only:
 * a consolidated (all projects) report never borrows a project's logo.
 */
export async function loadReportBranding(supabase: Client, companyId: string, companyName: string, projectId: string | null, issuedOn = todayInBrazil()): Promise<ReportBranding> {
  const from = (table: string) => supabase.from(table) as Query;
  const [company, project] = await Promise.all([
    from("companies").select("name,report_logo_png").eq("id", companyId).maybeSingle(),
    projectId ? from("projects").select("name,report_logo_png").eq("company_id", companyId).eq("id", projectId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const companyRow = company.data as { name?: string; report_logo_png?: string | null } | null;
  const projectRow = project.data as { name?: string; report_logo_png?: string | null } | null;
  return {
    companyName: companyRow?.name ?? companyName,
    projectName: projectId ? projectRow?.name ?? null : "Todas as obras",
    companyLogo: logoDataUrl(companyRow?.report_logo_png),
    projectLogo: projectId ? logoDataUrl(projectRow?.report_logo_png) : null,
    issuedOn,
  };
}
