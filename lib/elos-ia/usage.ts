// Elos IA — cotas de consumo e registro de uso (tabela public.ai_usage_log).
//
// Quatro camadas limitam o gasto:
//   1. por resposta  -> max_output_tokens (openai.ts)
//   2. por pergunta  -> rodadas e orçamento de tokens (agent-loop.mjs)
//   3. por período   -> cota diária do usuário e mensal de tokens da empresa
//   4. por custo      -> teto mensal em USD por empresa (padrão US$ 20)
// Além delas, vale o limite de gastos configurado na própria conta/projeto da OpenAI.

import { createAuthAdminClient } from "@/lib/supabase/admin";
import type { AgentUsage } from "./agent-loop.mjs";
import type { ElosIaConfig } from "./config";
import { estimateMaxQuestionCostUsd, estimateUsageCostUsd } from "./usage-cost.mjs";

export type ElosIaUsageSnapshot = {
  /** false enquanto a migration 0091 não foi aplicada: sem registro, sem cota. */
  tracking: boolean;
  /** true quando a migration do teto em USD já está ativa. */
  costTracking: boolean;
  userTokensToday: number;
  companyTokensMonth: number;
  companyUsdMonth: number;
  companyUsdLimit: number | null;
};

export type ElosIaQuotaView = {
  dailyBlocked: boolean;
  monthlyBlocked: boolean;
};

// Códigos do PostgREST/Postgres para "função ou tabela não existe".
const NOT_INSTALLED_CODES = new Set(["PGRST202", "PGRST205", "42883", "42P01"]);

function notInstalled(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return NOT_INSTALLED_CODES.has(error.code ?? "") || /ai_usage_(totals|log)/.test(error.message ?? "") && /(not find|does not exist|schema cache)/i.test(error.message ?? "");
}

function conservativeCostFromTokens(config: ElosIaConfig, tokens: number) {
  const rate = Math.max(config.rates.input, config.rates.cachedInput, config.rates.output);
  return Math.max(0, tokens) * rate / 1_000_000;
}

// Callers resolve the authenticated workspace before invoking this server function.
export async function loadElosIaUsage(companyId: string,userId:string): Promise<ElosIaUsageSnapshot> {
  const { data, error } = await createAuthAdminClient().rpc("ai_usage_totals_with_cost", { p_company_id: companyId,p_user_id:userId });
  if (error) {
    throw new Error(`Não foi possível conferir a cota do Elos IA: ${error.message}`);
  }
  const row = (Array.isArray(data) ? data[0] : data) as {
    user_tokens_today?: number | string;
    company_tokens_month?: number | string;
    company_cost_usd_month?: number | string;
    company_usd_limit?: number | string;
  } | null;
  const costTracking = row?.company_cost_usd_month !== undefined && row?.company_usd_limit !== undefined;
  if(!costTracking)throw new Error("Medição de custos indisponível.");
  return {
    tracking: true,
    costTracking,
    userTokensToday: Number(row?.user_tokens_today ?? 0) || 0,
    companyTokensMonth: Number(row?.company_tokens_month ?? 0) || 0,
    companyUsdMonth: Number(row?.company_cost_usd_month ?? 0) || 0,
    companyUsdLimit: row?.company_usd_limit === undefined ? null : Number(row.company_usd_limit) || 0,
  };
}

function resolvedUsdUsage(config: ElosIaConfig, usage: ElosIaUsageSnapshot) {
  return usage.costTracking ? usage.companyUsdMonth : conservativeCostFromTokens(config, usage.companyTokensMonth);
}

function resolvedUsdLimit(config: ElosIaConfig, usage: ElosIaUsageSnapshot) {
  return usage.companyUsdLimit ?? config.monthlyCompanyUsdDefault;
}

export function checkElosIaQuota(config: ElosIaConfig, usage: ElosIaUsageSnapshot): { allowed: true } | { allowed: false; message: string } {
  if (!usage.tracking) return { allowed: true };
  if (config.dailyUserTokens > 0 && usage.userTokensToday >= config.dailyUserTokens) {
    return { allowed: false, message: "Você atingiu a cota diária do Elos IA. Ela é renovada à meia-noite." };
  }
  if (config.monthlyCompanyTokens > 0 && usage.companyTokensMonth >= config.monthlyCompanyTokens) {
    return { allowed: false, message: "A empresa atingiu a cota mensal de uso do Elos IA. Fale com o administrador para ampliar o limite." };
  }

  const usdLimit = resolvedUsdLimit(config, usage);
  if (usdLimit > 0) {
    const currentUsd = resolvedUsdUsage(config, usage);
    const reservationUsd = estimateMaxQuestionCostUsd(config);
    // Reserva conservadora do pior caso da próxima pergunta para não começar uma
    // chamada que possa ultrapassar o teto mensal.
    if (currentUsd >= usdLimit || currentUsd + reservationUsd > usdLimit) {
      return { allowed: false, message: "O limite mensal de uso do Elos IA foi atingido. Fale com o administrador da plataforma." };
    }
  }
  return { allowed: true };
}

export function quotaView(config: ElosIaConfig, usage: ElosIaUsageSnapshot, addedTokens = 0, addedUsd = 0): ElosIaQuotaView {
  return {
    dailyBlocked: config.dailyUserTokens>0&&usage.userTokensToday+addedTokens>=config.dailyUserTokens,
    monthlyBlocked: (config.monthlyCompanyTokens>0&&usage.companyTokensMonth+addedTokens>=config.monthlyCompanyTokens)||
      (resolvedUsdLimit(config,usage)>0&&resolvedUsdUsage(config,usage)+addedUsd>=resolvedUsdLimit(config,usage)),
  };
}

export function estimateElosIaUsageCost(config: ElosIaConfig, usage: AgentUsage) {
  return estimateUsageCostUsd(usage, config.rates);
}

export async function recordElosIaUsage(entry: {
  companyId: string;
  projectId: string | null;
  userId: string;
  persona: string;
  model: string;
  status: "ok" | "incomplete" | "empty" | "error";
  usage: AgentUsage;
  estimatedCostUsd: number;
  toolsUsed: string[];
  durationMs: number;
}) {
  if (!entry.usage.modelCalls) return;
  const row = {
    company_id: entry.companyId,
    project_id: entry.projectId,
    created_by: entry.userId,
    persona: entry.persona,
    model: entry.model,
    status: entry.status,
    input_tokens: Math.round(entry.usage.inputTokens),
    cached_input_tokens: Math.round(entry.usage.cachedInputTokens),
    output_tokens: Math.round(entry.usage.outputTokens),
    total_tokens: Math.round(entry.usage.totalTokens),
    model_calls: entry.usage.modelCalls,
    tools_used: [...new Set(entry.toolsUsed)],
    duration_ms: Math.max(0, Math.round(entry.durationMs)),
    estimated_cost_usd: Math.max(0, entry.estimatedCostUsd),
  };
  const { error } = await createAuthAdminClient().from("ai_usage_log").insert(row);
  if (error && !notInstalled(error)) {
    console.error("[elos-ia] Falha ao registrar o consumo:", error.message);
  }
}
