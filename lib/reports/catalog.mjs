export const REPORTS = {
  inadimplencia: { title: 'Inadimplência consolidada', subtitle: 'Visão da carteira vencida', permissions: ['receivables.view'] },
  inadimplencia_cliente: { title: 'Inadimplência do cliente', subtitle: 'Posição financeira e parcelas vencidas', permissions: ['receivables.view'] },
  recebimentos: { title: 'Relatório de recebimentos', subtitle: 'Entradas realizadas e evolução mensal', permissions: ['receivables.view'] },
  pagamentos: { title: 'Relatório de pagamentos', subtitle: 'Saídas realizadas e evolução mensal', permissions: ['payables.view'] },
  fluxo_de_caixa: { title: 'Fluxo de caixa', subtitle: 'Realizado, previsto e saldo acumulado', permissions: ['cashflow.view', 'payables.view', 'receivables.view'] },
  contas_a_receber: { title: 'Contas a receber', subtitle: 'Carteira em aberto e agenda de vencimentos', permissions: ['receivables.view'] },
  contas_a_pagar: { title: 'Contas a pagar', subtitle: 'Compromissos em aberto e agenda de vencimentos', permissions: ['payables.view'] },
};
export const REPORT_BUCKET = 'ai-action-attachments';
export const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const pathPattern = new RegExp(`^(${uuid})/(${uuid})/(${uuid})/report-(${Object.keys(REPORTS).join('|')})-(${uuid}|all)\\.pdf$`);
export function parseReportPath(path) {
  const match = typeof path === 'string' && pathPattern.exec(path);
  return match ? { companyId: match[1], userId: match[2], id: match[3], kind: match[4], projectId: match[5] === 'all' ? null : match[5] } : null;
}
export function sanitizeReports(value) {
  return (Array.isArray(value) ? value : []).filter(r => r && parseReportPath(r.path) && typeof r.title === 'string' && typeof r.scope === 'string' && typeof r.period === 'string' && typeof r.generatedAt === 'string' && Number.isInteger(r.pages) && r.pages > 0).slice(0, 8);
}
export function isFinancialReportRequest(question, history = []) {
  const q = normalize(question);
  if (!/\b(relatorio|relatorios|pdf)\b/.test(q) || /\b(nao|sem) (gerar |fazer |o )?(pdf|relatorio)\b/.test(q)) return false;
  const financial = /inadimpl|receb|paga|fluxo|caixa|parcela|financeir|vencid|devedor/;
  if (financial.test(q)) return true;
  return /\b(pdf|esse relatorio|este relatorio|disso)\b/.test(q) && (Array.isArray(history) ? history : []).slice(-2).some(m => financial.test(normalize(m?.content)));
}
