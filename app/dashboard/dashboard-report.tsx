import { ReportDocument } from "@/components/report/report-document";
import { buildDashboardSpec, type DashboardReportInput } from "@/lib/reports/builders/dashboard.mjs";
import type { ReportBranding } from "@/lib/reports/spec.mjs";

/** The PDF uses the same monthly rows as the dashboard chart. */
export function DashboardReport({ input, branding }: { input: DashboardReportInput; branding: ReportBranding }) {
  return <ReportDocument spec={buildDashboardSpec(input)} branding={branding} />;
}
