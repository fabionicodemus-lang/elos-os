export const BILLING_SERVICE_CATEGORIES = {
  setup: "Implantação",
  budget: "Orçamento de obra",
  schedule: "Cronograma de obra",
  budget_schedule: "Orçamento e cronograma",
  monitoring: "Acompanhamento",
  other: "Outro serviço avulso",
} as const;
export type BillingInstallment = { amount: string; due_date: string };
export const MAX_BILLING_INSTALLMENTS = 120;

export function amountToCents(value: string): number {
  const cleaned = value.trim();
  const normalized = /^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(cleaned)
    ? cleaned.replaceAll(".", "").replace(",", ".") : cleaned.replace(",", ".");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(normalized)) throw new Error("Informe um valor válido, como 1500,00.");
  const [whole, fraction = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("O valor deve ser maior que zero.");
  return cents;
}
export function centsToAmount(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}
function civilDate(value: string): Date {
  const date = new Date(`${value}T12:00:00Z`);
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) throw new Error("Informe um vencimento válido.");
  return date;
}
export function generateBillingInstallments(total: string, count: number, firstDue: string): BillingInstallment[] {
  const cents = amountToCents(total);
  const first = civilDate(firstDue);
  if (!Number.isInteger(count) || count < 1 || count > MAX_BILLING_INSTALLMENTS || count > cents) throw new Error("Informe de 1 a 120 parcelas, todas com valor positivo.");
  const base = Math.floor(cents / count), remainder = cents % count;
  return Array.from({length: count}, (_, index) => {
    const month = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth()+index, 1, 12));
    const lastDay = new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,0,12)).getUTCDate();
    month.setUTCDate(Math.min(first.getUTCDate(), lastDay));
    const due_date = month.toISOString().slice(0,10);
    civilDate(due_date);
    return {amount: centsToAmount(base + (index < remainder ? 1 : 0)), due_date};
  });
}
export function validateBillingInstallments(total: string, value: unknown): BillingInstallment[] {
  const cents = amountToCents(total);
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_BILLING_INSTALLMENTS) throw new Error("Confira a quantidade de parcelas.");
  let sum = 0, previous = "";
  const result = value.map(row => {
    if (!row || typeof row !== "object" || typeof row.amount !== "string" || typeof row.due_date !== "string") throw new Error("Confira os dados das parcelas.");
    civilDate(row.due_date);
    if (previous && row.due_date < previous) throw new Error("Organize os vencimentos em ordem crescente.");
    previous = row.due_date;
    const amount = amountToCents(row.amount);
    sum += amount;
    return {amount: centsToAmount(amount), due_date: row.due_date};
  });
  if (sum !== cents) throw new Error("A soma das parcelas deve ser igual ao valor total do serviço.");
  return result;
}
