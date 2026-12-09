"use server";

import { requireCompanyPermission } from "@/lib/workspace";
import { loadPayableDetail } from "@/lib/finance/payable-detail";

export async function getPayableDetail(
  payableId: string,
  expectedCompanyId: string,
  expectedProjectId: string | null,
) {
  const { supabase, companyId, projectId } =
    await requireCompanyPermission("payables.view");
  if (companyId !== expectedCompanyId || projectId !== expectedProjectId) {
    return {
      error:
        "A empresa ou obra ativa mudou. Atualize a página antes de abrir os detalhes.",
    };
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      payableId,
    )
  )
    return { error: "Lançamento inválido." };
  try {
    return {
      detail: await loadPayableDetail(
        supabase,
        companyId,
        projectId,
        payableId,
      ),
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Não foi possível carregar os detalhes.",
    };
  }
}
