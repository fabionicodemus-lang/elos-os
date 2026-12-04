import { ReportDocument } from "@/components/report/report-document";
import { buildDashboardSpec, type DashboardReportInput } from "@/lib/reports/builders/dashboard.mjs";
import type { ReportBranding } from "@/lib/reports/spec.mjs";

/** Printed "Dashboard geral da obra". The physical curve rows can be replaced by the precise
 *  baseline curve (see dashboard-with-physical-curve.tsx), like the on-screen PhysicalCurve. */
export function DashboardReport({ input, branding }: { input: DashboardReportInput; branding: ReportBranding }) {
  return <ReportDocument spec={buildDashboardSpec(input)} branding={branding} />;
}
