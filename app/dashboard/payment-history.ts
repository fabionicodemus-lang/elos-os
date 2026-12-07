import { loadTitlePaymentHistory } from "@/lib/finance/payment-history";

/** Optional dashboard history must not prevent access to the rest of the app.
 * Other financial consumers keep the strict loader and never get partial totals.
 */
export async function loadDashboardPaymentHistory(input: Parameters<typeof loadTitlePaymentHistory>[0]) {
  try {
    return { data: await loadTitlePaymentHistory(input), unavailable: false as const };
  } catch (error) {
    console.error("[dashboard] Histórico financeiro indisponível:", error instanceof Error ? error.message : "Falha na consulta");
    return { data: null, unavailable: true as const };
  }
}
