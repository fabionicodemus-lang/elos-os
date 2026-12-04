// Print mode helpers: "?imprimir=1" renders the full report and opens the print dialog.
export const PRINT_PARAM = 'imprimir';

export function isPrintMode(params) {
  return params?.[PRINT_PARAM] === '1';
}

/** Same page and filters, toggling print mode. Ignores empty and non-string values. */
export function reportHref(path, params, print = true) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (key === PRINT_PARAM || key === 'visualizar' || typeof value !== 'string' || value === '') continue;
    query.set(key, value);
  }
  if (print) query.set(PRINT_PARAM, '1');
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
