import type { Metadata, Viewport } from "next";
import { IdleSessionBoundary } from "@/components/idle-session-boundary";
import "./idle-session.css";
import { APP_VERSION } from "@/lib/version";
import { IBM_Plex_Sans, Space_Grotesk } from "next/font/google";
import { BudgetAnalyticalDetails } from "@/components/budget-analytical-details";
import { CurvesBarValues } from "@/components/curves-bar-values";
import { GlobalSearchableSelect } from "@/components/global-searchable-select";
import { SefazNfeLauncher } from "@/components/sefaz-nfe-launcher";
import { ServiceInlineComposition } from "@/components/service-inline-composition";
import "./globals.css";
import "./workspace.css";
import "./registry.css";
import "./finance.css";
import "./receivables.css";
import "./collection-center.css";
import "./indices.css";
import "./cashflow.css";
import "./date-range.css";
import "./reports.css";
import "./budgets.css";
import "./budget-analytical-details.css";
import "./budget-item-composition.css";
import "./services.css";
import "./inputs.css";
import "./prices.css";
import "./price-import.css";
import "./compositions.css";
import "./services-compositions-merged.css";
import "./takeoffs.css";
import "./takeoff-import.css";
import "./analytical-budget.css";
import "./schedule.css";
import "./schedule-scrollbar.css";
import "./execution-schedule.css";
import "./physical-progress.css";
import "./projects.css";
import "./project-details.css";
import "./project-locations.css";
import "./project-units.css";
import "./legal-entities.css";
import "./curves.css";
import "./curves-bar-values.css";
import "./creatable-combobox.css";
import "./global-searchable-select.css";
import "./global-search.css";
import "./dashboard.css";
import "./taxes.css";
import "./proposals.css";
import "./brokers.css";
import "./sefaz-nfe.css";
import "./financial-installments.css";
import "./elos-theme.css";
import "./branding.css";
import "./report-print.css";
import "./elos-ia.css";
import "./elos-ia-actions.css";
import "./elos-ia-drawer.css";

const ibmPlexSans = IBM_Plex_Sans({
  variable: "--font-ibm-plex",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

export const metadata: Metadata = {
  title: `Elos OS · ${APP_VERSION}`,
  description: "Sistema integrado de gestão para construtoras e incorporadoras.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0f1c1b",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className={`${ibmPlexSans.variable} ${spaceGrotesk.variable}`}>
      <body>
        <IdleSessionBoundary>
        {children}
        <BudgetAnalyticalDetails />
        <ServiceInlineComposition />
        <CurvesBarValues />
        <GlobalSearchableSelect />
        <SefazNfeLauncher />
        </IdleSessionBoundary>
      </body>
    </html>
  );
}
