// Multa por atraso sugerida a partir do padrão do contrato/empreendimento.
// Puro: sem banco. O valor é apenas sugestão; quem grava é collection_adjust_amount.

const cents = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** Regra aplicável: exceção do contrato vence o padrão do empreendimento. */
export function resolveLateFeePolicy(policies, saleId) {
  const rows = Array.isArray(policies) ? policies : [];
  const contract = saleId ? rows.find((row) => row?.sale_id === saleId) : undefined;
  if (contract) return { percent: num(contract.fine_percent), source: "contract" };
  const project = rows.find((row) => row && row.sale_id === null);
  if (project) return { percent: num(project.fine_percent), source: "project" };
  return null;
}

/**
 * Base da multa: valor devido da parcela sem multa e sem desconto
 * (principal + correção + juros contratuais + outros acréscimos − recebido).
 */
export function lateFeeBase(components) {
  const c = components ?? {};
  return Math.max(0, cents(num(c.amount) + num(c.correction_amount) + num(c.installment_interest_amount) + num(c.other_accrual_amount) - num(c.paid_amount)));
}

/** Sugestão: só existe com atraso (vencimento anterior a hoje) e regra cadastrada. */
export function suggestLateFee({ components, dueDate, today, policy }) {
  const base = lateFeeBase(components);
  const overdue = typeof dueDate === "string" && typeof today === "string" && dueDate.slice(0, 10) < today.slice(0, 10);
  if (!policy) return { base, overdue, amount: null, reason: "missing" };
  if (!overdue) return { base, overdue, amount: 0, reason: "not_overdue" };
  return { base, overdue, amount: cents(base * policy.percent / 100), reason: "ok" };
}

/** Novo valor atualizado com multa e desconto informados (mesma fórmula do banco). */
export function adjustedTotal(components, lateFee, discount) {
  const c = components ?? {};
  return cents(num(c.amount) + num(c.installment_interest_amount) + num(c.correction_amount) + num(lateFee) + num(c.other_accrual_amount) - num(discount));
}
