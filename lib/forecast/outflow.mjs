/**
 * Previsão de saídas para o Financeiro.
 *
 * Lê o resultado do motor unificado (engine.mjs) de uma ou mais obras e organiza o que ainda vai
 * sair por grau de certeza, mês a mês, a partir do mês atual:
 *
 *   launched  → já lançado no contas a pagar (títulos em aberto)
 *   noInvoice → comprado ou contratado, ainda sem nota (pedidos de compra, saldo de contratos, retenções)
 *   toBuy     → material que falta comprar (previsão da engenharia)
 *   toHire    → mão de obra/empreitada que falta contratar (previsão da engenharia)
 *
 * Nada aqui recalcula a previsão: só reorganiza. Valor de mês anterior ao atual (título vencido,
 * pedido com prazo já passado) é levado para o mês atual e contado como atrasado.
 */

const LAYERS = ["launched", "noInvoice", "toBuy", "toHire"];

function number(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function monthKeyOf(dateValue) {
  return String(dateValue ?? "").slice(0, 7);
}

export function addMonthsToKey(key, months) {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return date.toISOString().slice(0, 7);
}

function emptyLayers() {
  return { launched: 0, noInvoice: 0, toBuy: 0, toHire: 0, total: 0 };
}

function addLayers(target, values) {
  for (const layer of LAYERS) target[layer] += number(values[layer]);
  target.total = LAYERS.reduce((sum, layer) => sum + target[layer], 0);
}

function layersOfMonth(row) {
  return {
    launched: Math.max(0, number(row.committedPayable)),
    noInvoice: Math.max(0, number(row.committedFuture)),
    toBuy: Math.max(0, number(row.toBuy)),
    toHire: Math.max(0, number(row.toHire)),
  };
}

const USEFUL_WARNINGS = new Set([
  "overdue_schedule",
  "service_without_future_schedule",
  "payment_plan_without_installments",
  "unallocated_financial_sources",
]);

/**
 * @param {{
 *   asOfDate: string,
 *   horizonMonths?: number | null,
 *   projects: Array<{ id: string, name: string, forecast: any, openPurchaseOrders?: any[], errors?: string[] }>,
 * }} input
 */
export function buildOutflowForecast(input) {
  const currentMonth = monthKeyOf(input.asOfDate);
  const horizon = input.horizonMonths && input.horizonMonths > 0 ? Math.trunc(input.horizonMonths) : null;
  const lastVisible = horizon ? addMonthsToKey(currentMonth, horizon - 1) : null;
  const effectiveKey = (key) => (key < currentMonth ? currentMonth : key);

  const monthMap = new Map();
  const serviceMonthMap = new Map();
  const services = [];
  const overdue = { launched: 0, noInvoice: 0, purchaseOrders: 0 };
  const totals = emptyLayers();
  const cost = { budget: 0, actual: 0, projectedCost: 0, deviation: 0, deviationPercent: 0 };
  const warnings = [];
  const purchaseOrders = [];

  for (const project of input.projects ?? []) {
    const forecast = project.forecast;
    if (!forecast) continue;
    cost.budget += number(forecast.totals?.budget);
    cost.actual += number(forecast.totals?.actual);
    cost.projectedCost += number(forecast.totals?.projectedCost);
    cost.deviation += number(forecast.totals?.deviation);

    for (const service of forecast.services ?? []) {
      const serviceTotals = emptyLayers();
      for (const row of service.monthly ?? []) {
        const values = layersOfMonth(row);
        if (row.key < currentMonth) {
          overdue.launched += values.launched;
          overdue.noInvoice += values.noInvoice;
        }
        const key = effectiveKey(row.key);
        const month = monthMap.get(key) ?? { key, ...emptyLayers(), overdueLaunched: 0, overdueNoInvoice: 0 };
        addLayers(month, values);
        if (row.key < currentMonth) {
          month.overdueLaunched += values.launched;
          month.overdueNoInvoice += values.noInvoice;
        }
        monthMap.set(key, month);
        addLayers(serviceTotals, values);

        const serviceKey = `${project.id}:${service.id}`;
        const byMonth = serviceMonthMap.get(key) ?? new Map();
        const entry = byMonth.get(serviceKey) ?? { projectName: project.name, code: service.code ?? "", name: service.name ?? "Serviço", ...emptyLayers() };
        addLayers(entry, values);
        byMonth.set(serviceKey, entry);
        serviceMonthMap.set(key, byMonth);
      }
      addLayers(totals, serviceTotals);
      services.push({
        projectId: project.id,
        projectName: project.name,
        id: service.id,
        code: service.code ?? "",
        name: service.name ?? "Serviço",
        budget: number(service.budgetAmount),
        actual: number(service.actual),
        projectedCost: number(service.projectedCost),
        deviation: number(service.deviation),
        ...serviceTotals,
      });
    }

    for (const order of project.openPurchaseOrders ?? []) {
      const late = monthKeyOf(order.dueDate) < currentMonth;
      if (late) overdue.purchaseOrders += 1;
      purchaseOrders.push({ ...order, projectName: project.name, monthKey: effectiveKey(monthKeyOf(order.dueDate)), late });
    }

    for (const warning of forecast.warnings ?? []) {
      if (!USEFUL_WARNINGS.has(warning.code)) continue;
      warnings.push({ projectName: project.name, code: warning.code, message: warning.message });
    }
    for (const error of project.errors ?? []) warnings.push({ projectName: project.name, code: "load_error", message: error });
  }

  cost.deviationPercent = cost.budget > 0 ? cost.deviation / cost.budget * 100 : 0;

  const allMonths = [...monthMap.values()].filter((month) => month.total > 0.005).sort((a, b) => a.key.localeCompare(b.key));
  const months = lastVisible ? allMonths.filter((month) => month.key <= lastVisible) : allMonths;
  const beyond = emptyLayers();
  if (lastVisible) for (const month of allMonths) if (month.key > lastVisible) addLayers(beyond, month);

  const windowTotal = (monthsAhead) => {
    const limit = addMonthsToKey(currentMonth, monthsAhead - 1);
    const sum = emptyLayers();
    for (const month of allMonths) if (month.key <= limit) addLayers(sum, month);
    return sum;
  };

  const servicesByMonth = {};
  for (const [key, byService] of serviceMonthMap.entries()) {
    servicesByMonth[key] = [...byService.values()].filter((row) => row.total > 0.005).sort((a, b) => b.total - a.total);
  }

  purchaseOrders.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || String(a.orderNumber).localeCompare(String(b.orderNumber)));
  services.sort((a, b) => b.total - a.total);

  return {
    asOfDate: input.asOfDate,
    currentMonth,
    months,
    beyond,
    totals,
    thisMonth: windowTotal(1),
    nextThreeMonths: windowTotal(3),
    overdue,
    cost,
    services: services.filter((service) => service.total > 0.005 || Math.abs(service.deviation) > 0.005),
    servicesByMonth,
    purchaseOrders,
    warnings,
  };
}
