// As duas curvas podem ter meses extremos diferentes. Comparar pela competência,
// em centavos, incluindo os meses que perderam todo o valor na simulação.
export function summarizeForecast(forecast, scenario) {
  const result = scenario ?? forecast;
  const before = new Map(forecast.months.map(month => [month.key, month]));
  const after = new Map(result.months.map(month => [month.key, month]));
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
  return {
    asOf: forecast.asOfDate,
    totals: result.totals,
    // A soma de meses arredondados pode diferir do total calculado antes do rateio.
    totalDelta: (Math.round(result.totals.projectedCost * 100) - Math.round(forecast.totals.projectedCost * 100)) / 100,
    defaultDays: forecast.defaultPaymentDays,
    warnings: result.warnings.map(item => item.message),
    months: keys.map(key => {
      const previous = before.get(key)?.projected ?? 0;
      const month = after.get(key);
      const projected = month?.projected ?? 0;
      return {
        key, previous, projected, actual: month?.actual ?? 0, committed: month?.committed ?? 0,
        toCommit: month?.toCommit ?? 0, engineeringProjected: month?.engineeringProjected ?? 0,
        delta: (Math.round(projected * 100) - Math.round(previous * 100)) / 100,
      };
    }),
    services: result.services.map(({ id, code, name, financialMode, monthly, projectedCost }) => ({
      id, code, name, financialMode, projectedCost,
      monthly: monthly.filter(m => m.projected || m.actual || m.committed || m.toCommit)
        .map(({ key, projected, actual, committed, toCommit }) => ({ key, projected, actual, committed, toCommit })),
    })),
  };
}
