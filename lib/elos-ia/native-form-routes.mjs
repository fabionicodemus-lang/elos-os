const routes = {
  commercial_feasibility_import: '/comercial/incorporacao/viabilidade/novo',
  execution_contract_measurement: '/execucao/medicoes-contratos',
  commercial_sale_create: '/comercial/vendas/nova',
  engineering_budget_create: '/engenharia/orcamentos/nova',
  procurement_supplier_offer: '/suprimentos/orcamentos-materiais',
};
export function nativeFormHref(action) {
  if (!action || !routes[action.actionType] || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(action.id ?? '')) return null;
  return `${routes[action.actionType]}?proposta_ia=${encodeURIComponent(action.id)}`;
}
export function automaticNativeForm(actions) {
  const pending = (Array.isArray(actions) ? actions : []).filter(a => a.status === 'pending_review' && a.canExecute && nativeFormHref(a));
  return pending.length === 1 ? nativeFormHref(pending[0]) : null;
}
