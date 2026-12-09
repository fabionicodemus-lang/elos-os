import { titleFinancialValues } from './finance/title-balances.mjs';

const amount = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
const cents = value => Math.round(amount(value) * 100);
const money = value => Math.round(value * 100) / 100;

// Apportion integer cents so the three groups always reconcile with the ledger.
function split(total, bases) {
  const sum = bases.reduce((a, b) => a + b, 0);
  if (!sum) return [0, 0, total];
  const exact = bases.map(base => total * base / sum);
  const parts = exact.map(Math.floor);
  const order = exact.map((value, index) => ({ index, remainder: value - parts[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const deficit = total - parts.reduce((a, b) => a + b, 0);
  for (let i = 0; i < deficit; i++) {
    // The deficit is at most two cents for three groups.
    parts[order[i].index] += 1;
  }
  return parts;
}

/** The ledger is authoritative for paid/open amounts; allocations only classify it. */
export function buildDashboardBudget({ budgetItems = [], developmentBudgets = [], services = [], allocations = [], payables = [], hasConstructionBudget = false, canViewBudget = true, canViewFinance = true } = {}) {
  const serviceById = new Map(services.map(row => [row.id, row]));
  const itemById = new Map(budgetItems.map(row => [row.id, row]));
  const isDevelopment = id => Boolean(serviceById.get(id)?.development_cost_category);
  const otherBudget = new Map();
  let constructionBudget = 0;
  for (const item of budgetItems) {
    if (isDevelopment(item.service_id)) otherBudget.set(item.service_id, (otherBudget.get(item.service_id) ?? 0) + amount(item.total_direct_cost));
    else constructionBudget += amount(item.total_direct_cost);
  }
  // An explicit incorporation budget supersedes the same service in engineering.
  for (const row of developmentBudgets) otherBudget.set(row.service_id, amount(row.budget_amount));
  const hasOtherBudget = otherBudget.size > 0;
  const otherTotal = [...otherBudget.values()].reduce((a, b) => a + b, 0);
  const byPayable = new Map();
  for (const allocation of allocations) {
    const list = byPayable.get(allocation.payable_id) ?? [];
    list.push(allocation); byPayable.set(allocation.payable_id, list);
  }
  const paid = [0, 0, 0], committed = [0, 0, 0];
  let invalidAllocations = 0;
  for (const payable of payables) {
    const values = titleFinancialValues(payable);
    const paidCents = cents(values.paid), openCents = cents(values.remaining);
    if (!paidCents && !openCents) continue;
    const principal = cents(values.original);
    const parts = [0, 0, 0];
    for (const allocation of byPayable.get(payable.id) ?? []) {
      const item = itemById.get(allocation.budget_item_id);
      const serviceId = allocation.service_id ?? item?.service_id;
      const group = serviceById.has(serviceId) ? (isDevelopment(serviceId) ? 1 : 0) : item && !serviceId ? 0 : 2;
      parts[group] += cents(allocation.allocation_amount);
    }
    const allocated = parts.reduce((a, b) => a + b, 0);
    if (!principal || allocated > principal + 2) {
      parts.fill(0); parts[2] = 1;
      if (allocated > principal + 2) invalidAllocations += 1;
    } else parts[2] += Math.max(0, principal - allocated);
    const paidParts = split(paidCents, parts), openParts = split(openCents, parts);
    parts.forEach((_, index) => { paid[index] += paidParts[index]; committed[index] += openParts[index]; });
  }
  const row = (key, label, budget, index) => ({
    key, label, budget: canViewBudget ? budget : null,
    paid: canViewFinance ? paid[index] / 100 : null,
    committed: canViewFinance ? committed[index] / 100 : null,
    balance: canViewBudget && canViewFinance && budget !== null ? money(budget - (paid[index] + committed[index]) / 100) : null,
  });
  const rows = [row('construction', 'Obra', hasConstructionBudget ? money(constructionBudget) : null, 0), row('other', 'Demais custos', hasOtherBudget ? money(otherTotal) : null, 1)];
  if (canViewFinance && paid[2] + committed[2] > 0) rows.push(row('unallocated', 'A classificar', null, 2));
  const total = canViewBudget && hasConstructionBudget && hasOtherBudget ? money(constructionBudget + otherTotal) : null;
  const totalPaid = canViewFinance ? paid.reduce((a, b) => a + b, 0) / 100 : null;
  const totalCommitted = canViewFinance ? committed.reduce((a, b) => a + b, 0) / 100 : null;
  const warnings = [];
  if (canViewBudget && !hasConstructionBudget) warnings.push('Orçamento de obra aprovado ainda não definido.');
  if (canViewBudget && !hasOtherBudget) warnings.push('Orçamento dos demais custos ainda não definido; o total do empreendimento está incompleto.');
  if (canViewFinance && paid[2] + committed[2] > 0) warnings.push('Valores a classificar estão incluídos no total, aguardando apropriação entre obra e demais custos.');
  if (invalidAllocations) warnings.push(`${invalidAllocations} título(s) com rateio acima do valor original foram mantidos a classificar.`);
  return { total, paid: totalPaid, committed: totalCommitted, remaining: total !== null && totalPaid !== null && totalCommitted !== null ? money(total - totalPaid - totalCommitted) : null, rows, warnings };
}
