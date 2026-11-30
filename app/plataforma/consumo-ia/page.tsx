import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { getElosIaConfig } from "@/lib/elos-ia/config";
import { UsagePanel, usageMonth, type UsageReport } from "./usage-panel";

export default async function PlatformAiUsagePage({searchParams}:{searchParams:Promise<{month?:string;page?:string}>}) {
  const {supabase}=await requirePlatformAdmin();
  const params=await searchParams;
  const month=usageMonth(params.month);
  const page=Number(params.page);
  const offset=Number.isSafeInteger(page)&&page>0?Math.min(page-1,10000)*25:0;
  const {data,error}=await supabase.rpc("ai_usage_company_report",{p_month:month+"-01",p_offset:offset,p_limit:25});
  return <AppShell activeGroup="system" activeItem="platform-admin" eyebrow="Elos OS · Administração global"
    title="Consumo de IA por construtora" description="Acompanhe o uso de todos os modelos e os custos por empresa."
    actions={<Link className="elos-button" href="/plataforma/ambientes">Construtoras e acessos</Link>}>
    <UsagePanel report={data as UsageReport|null} month={month} offset={offset} path="/plataforma/consumo-ia" tokenLimit={getElosIaConfig().monthlyCompanyTokens} error={Boolean(error)}/>
  </AppShell>;
}
