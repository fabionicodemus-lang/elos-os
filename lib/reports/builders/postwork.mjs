import { dateBR, money, number, plural, reportFileName } from '../format.mjs';

const TICKET = { open: ['Aberto', 'warn'], triage: ['Em triagem', 'warn'], inspection_scheduled: ['Vistoria agendada', 'accent'], awaiting_supplier: ['Aguardando prestador', 'accent'], approved: ['Aprovado', 'accent'], in_progress: ['Em execução', 'accent'], awaiting_acceptance: ['Aguardando aceite', 'accent'], resolved: ['Resolvido', 'ok'], rejected: ['Rejeitado', 'muted'], cancelled: ['Cancelado', 'muted'] };
const PRIORITY = { low: ['Baixa', 'open'], normal: ['Normal', 'open'], high: ['Alta', 'warn'], urgent: ['Urgente', 'late'] };
const CATEGORY = { waterproofing: 'Impermeabilização', hydraulic: 'Hidráulica', electrical: 'Elétrica', finishes: 'Acabamentos', frames: 'Esquadrias', painting: 'Pintura', flooring: 'Pisos e revestimentos', equipment: 'Equipamentos', structure: 'Estrutura', gas: 'Gás', common_area: 'Área comum', other: 'Outro' };
const WARRANTY = { pending: 'Em análise', covered: 'Coberta', not_covered: 'Não coberta', courtesy: 'Cortesia', not_applicable: 'Não aplicável' };
const INSPECTION = { draft: ['Em preparação', 'open'], scheduled: ['Agendada', 'accent'], in_progress: ['Em vistoria', 'accent'], pending_corrections: ['Com pendências', 'late'], ready_for_reinspection: ['Pronta p/ reinspeção', 'warn'], approved: ['Aprovada', 'ok'], delivered: ['Entregue', 'ok'], cancelled: ['Cancelada', 'muted'] };
const INSPECTION_TYPE = { unit_pre_delivery: 'Pré-vistoria interna', unit_delivery: 'Vistoria com cliente', reinspection: 'Reinspeção' };
const chip = (map, key) => ({ text: map[key]?.[0] ?? key, chip: true, tone: map[key]?.[1] ?? 'open' });
const closed = new Set(['resolved', 'rejected', 'cancelled']);

/** Assistências técnicas: chamados, SLA, garantia e custos por unidade. */
export function buildAssistanceSpec({ scopeLabel, today, summary: s, tickets, filtersLabel }) {
  const cost = t => Number(t.supplier_cost || 0) + Number(t.material_cost || 0);
  const late = t => !closed.has(t.status) && t.sla_due_at && t.sla_due_at.slice(0, 10) < today;
  const byCategory = new Map();
  tickets.forEach(t => byCategory.set(t.category, (byCategory.get(t.category) ?? 0) + 1));
  const byUnit = new Map();
  tickets.forEach(t => { const k = t.unitCode || 'Área comum / sem unidade'; const u = byUnit.get(k) ?? { unit: k, count: 0, open: 0, cost: 0, charge: 0 }; u.count++; if (!closed.has(t.status)) u.open++; u.cost += cost(t); u.charge += Number(t.customer_charge || 0); byUnit.set(k, u); });
  const units = [...byUnit.values()].sort((a, b) => b.cost - a.cost || b.count - a.count);
  return { kicker: 'Pós-obra · Relacionamento', title: 'Assistências técnicas', subtitle: scopeLabel, position: `Posição em ${dateBR(today)}${filtersLabel ? ` · ${filtersLabel}` : ''}`,
    tag: Number(s.overdue_count) > 0 ? { label: `${s.overdue_count} fora do SLA`, tone: 'late' } : { label: 'SLA em dia', tone: 'ok' },
    orientation: 'portrait', fileName: reportFileName('Assistências técnicas', scopeLabel, today), blocks: [
      { type: 'kpis', title: 'Resumo', items: [
        { label: 'Chamados abertos', value: number(s.open_count), tone: Number(s.overdue_count) > 0 ? 'late' : undefined, note: `${s.overdue_count} fora do SLA · ${plural(Number(s.urgent_count), 'urgente', 'urgentes')}` },
        { label: 'Em atendimento', value: number(s.in_progress_count), note: plural(Number(s.scheduled_count), 'vistoria agendada', 'vistorias agendadas') },
        { label: 'Resolvidos', value: number(s.resolved_count), tone: 'ok', note: `${s.covered_count} cobertos pela garantia` },
        { label: 'Custo pós-obra', value: money(Number(s.supplier_cost) + Number(s.material_cost)), tone: 'dark', note: s.average_rating ? `nota média ${s.average_rating}/5` : 'sem avaliações ainda' },
      ] },
      { type: 'bars', title: 'Chamados por categoria', series: ['Chamados'], rows: [...byCategory].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: CATEGORY[k] ?? k, values: [n] })), format: 'number' },
      { type: 'table', title: 'Chamados', hint: plural(tickets.length, 'chamado', 'chamados'), dense: tickets.length > 30, legend: [{ label: 'Fora do SLA', tone: 'late' }],
        columns: [{ label: 'Nº', width: .07 }, { label: 'Abertura', width: .1 }, { label: 'Unidade · cliente', width: .14 }, { label: 'Chamado', width: .26 }, { label: 'Prioridade', align: 'center', width: .09 }, { label: 'Garantia', width: .11 }, { label: 'Custo', align: 'right', width: .09 }, { label: 'Situação', align: 'center', width: .14 }],
        rows: tickets.map(t => ({ key: t.id, tone: late(t) ? 'late' : closed.has(t.status) ? 'muted' : undefined, cells: [
          { text: t.number, strong: true }, dateBR(t.opened_at), { text: t.unitCode ? `Unid. ${t.unitCode}` : '—', strong: true, sub: t.clientName || undefined },
          { text: t.title, strong: true, sub: `${CATEGORY[t.category] ?? t.category}${t.sla_due_at ? ` · SLA ${dateBR(t.sla_due_at)}` : ''}` },
          chip(PRIORITY, t.priority), t.warranty_claimed ? WARRANTY[t.warranty_status] ?? t.warranty_status : { text: 'Não solicitada', tone: 'muted' },
          cost(t) ? money(cost(t)) : { text: '—', tone: 'muted' }, chip(TICKET, t.status)] })),
        empty: 'Nenhum chamado para os filtros selecionados.' },
      { type: 'table', title: 'Custos por unidade', columns: [{ label: 'Unidade', width: .34 }, { label: 'Chamados', align: 'center', width: .14 }, { label: 'Em aberto', align: 'center', width: .14 }, { label: 'Custo', align: 'right', width: .2 }, { label: 'Cobrado do cliente', align: 'right', width: .18 }],
        rows: units.map(u => ({ key: u.unit, cells: [{ text: u.unit, strong: true }, number(u.count), number(u.open), money(u.cost), money(u.charge)] })),
        total: ['Total', number(tickets.length), number(tickets.filter(t => !closed.has(t.status)).length), money(units.reduce((a, u) => a + u.cost, 0)), money(units.reduce((a, u) => a + u.charge, 0))] },
    ] };
}

/** Vistorias e entrega das unidades. */
export function buildInspectionsSpec({ scopeLabel, today, summary: s, inspections, filtersLabel }) {
  return { kicker: 'Pós-obra · Entrega', title: 'Vistorias e entrega das unidades', subtitle: scopeLabel, position: `Posição em ${dateBR(today)}${filtersLabel ? ` · ${filtersLabel}` : ''}`,
    tag: Number(s.pending_corrections_count) > 0 ? { label: plural(Number(s.pending_corrections_count), 'unidade com pendências', 'unidades com pendências'), tone: 'warn' } : { label: 'Sem pendências', tone: 'ok' },
    orientation: 'portrait', fileName: reportFileName('Vistorias e entregas', scopeLabel, today), blocks: [
      { type: 'kpis', title: 'Resumo', items: [
        { label: 'Agenda ativa', value: number(Number(s.scheduled_count) + Number(s.in_progress_count)), note: `${s.scheduled_count} agendadas · ${s.in_progress_count} em vistoria` },
        { label: 'Unidades com pendências', value: number(s.pending_corrections_count), tone: Number(s.pending_corrections_count) > 0 ? 'warn' : undefined, note: `${s.open_issue_count} chamados abertos · ${s.overdue_issue_count} atrasados` },
        { label: 'Prontas para entrega', value: number(s.approved_count), tone: 'ok', note: 'checklist e reinspeções aprovados' },
        { label: 'Unidades entregues', value: number(s.delivered_count), tone: 'dark', note: s.average_rating ? `avaliação média ${s.average_rating}/5` : 'sem avaliações ainda' },
      ] },
      { type: 'table', title: 'Vistorias', hint: plural(inspections.length, 'vistoria', 'vistorias'), dense: inspections.length > 30, legend: [{ label: 'Pendência em atraso', tone: 'late' }],
        columns: [{ label: 'Nº', width: .08 }, { label: 'Unidade · cliente', width: .19 }, { label: 'Tipo', width: .15 }, { label: 'Agendada', width: .1 }, { label: 'Vistoriador', width: .12 }, { label: 'Pendências', align: 'center', width: .11 }, { label: 'Entrega', width: .1 }, { label: 'Situação', align: 'center', width: .15 }],
        rows: inspections.map(i => ({ key: i.id, tone: i.overdueIssues > 0 ? 'late' : i.status === 'cancelled' ? 'muted' : undefined, cells: [
          { text: i.number, strong: true }, { text: `Unid. ${i.unitCode ?? '—'}`, strong: true, sub: i.clientName || undefined }, INSPECTION_TYPE[i.inspection_type] ?? i.inspection_type,
          dateBR(i.scheduled_at), i.inspector_name || '—', i.openIssues ? { text: plural(i.openIssues, 'aberta', 'abertas'), tone: 'late', strong: true, sub: plural(i.nonconform, 'não conforme', 'não conformes') } : { text: i.nonconform ? 'resolvidas' : '—', tone: 'muted' },
          i.delivered_at ? dateBR(i.delivered_at) : { text: '—', tone: 'muted' }, chip(INSPECTION, i.status)] })),
        empty: 'Nenhuma vistoria para os filtros selecionados.' },
      { type: 'notes', title: 'Critérios', items: ['Pendências = itens não conformes do checklist com correção em aberto; atrasadas quando o prazo de correção já passou.', 'O checklist completo de cada unidade (ambientes, itens e termo de entrega) está na tela da vistoria.'] },
    ] };
}

/** Garantias: vigência dos itens, manutenções e análises de chamados. */
export function buildWarrantiesSpec({ scopeLabel, today, summary: s, assets, maintenance, pendingClaims, filtersLabel }) {
  const SIT = { active: ['Vigente', 'ok'], expiring: ['Vencendo', 'warn'], expired: ['Vencida', 'late'], cancelled: ['Cancelada', 'muted'] };
  return { kicker: 'Pós-obra · Garantias', title: 'Garantias e manutenções', subtitle: scopeLabel, position: `Posição em ${dateBR(today)}${filtersLabel ? ` · ${filtersLabel}` : ''}`,
    tag: Number(s.maintenance_overdue_count) > 0 ? { label: plural(Number(s.maintenance_overdue_count), 'manutenção atrasada', 'manutenções atrasadas'), tone: 'late' } : { label: 'Manutenções em dia', tone: 'ok' },
    orientation: 'portrait', fileName: reportFileName('Garantias e manutenções', scopeLabel, today), blocks: [
      { type: 'kpis', title: 'Resumo', items: [
        { label: 'Itens vigentes', value: number(s.active_asset_count), tone: 'ok', note: plural(Number(s.policy_count), 'regra ativa', 'regras ativas') },
        { label: 'Vencendo em 90 dias', value: number(s.expiring_count), tone: Number(s.expiring_count) > 0 ? 'warn' : undefined, note: `${s.expired_count} já ${Number(s.expired_count) === 1 ? 'vencido' : 'vencidos'}` },
        { label: 'Manutenções', value: plural(Number(s.maintenance_due_count), 'prevista', 'previstas'), tone: Number(s.maintenance_overdue_count) > 0 ? 'late' : undefined, note: `${s.maintenance_overdue_count} ${Number(s.maintenance_overdue_count) === 1 ? 'atrasada' : 'atrasadas'}` },
        { label: 'Chamados em análise', value: number(s.pending_claim_count), tone: 'dark', note: `${s.covered_claim_count} ${Number(s.covered_claim_count) === 1 ? 'coberto' : 'cobertos'} pela garantia` },
      ] },
      { type: 'table', title: 'Itens garantidos e vigência', hint: plural(assets.length, 'item', 'itens'), dense: assets.length > 30, legend: [{ label: 'Vencida', tone: 'late' }],
        columns: [{ label: 'Item', width: .3 }, { label: 'Regra', width: .2 }, { label: 'Unidade', width: .09 }, { label: 'Início', width: .1 }, { label: 'Fim', width: .1 }, { label: 'Fornecedor', width: .11 }, { label: 'Situação', align: 'center', width: .1 }],
        rows: assets.map(a => ({ key: a.id, tone: a.situation === 'expired' ? 'late' : a.situation === 'cancelled' ? 'muted' : undefined, cells: [
          { text: `${a.asset_code} · ${a.item_name}`, strong: true, sub: [a.location_detail, a.brand, a.model].filter(Boolean).join(' · ') || undefined }, { text: a.policyName ?? '—', sub: a.categoryLabel },
          a.unitCode ?? '—', dateBR(a.start_date), dateBR(a.end_date), a.supplierName ?? '—', { text: a.situationLabel, chip: true, tone: SIT[a.situation]?.[1] ?? 'open' }] })),
        empty: 'Nenhum item garantido para os filtros selecionados.' },
      { type: 'table', title: 'Manutenções obrigatórias', hint: 'pendentes e concluídas', columns: [{ label: 'Manutenção', width: .36 }, { label: 'Item', width: .26 }, { label: 'Vencimento', width: .12 }, { label: 'Custo', align: 'right', width: .12 }, { label: 'Situação', align: 'center', width: .14 }],
        rows: maintenance.map(m => ({ key: m.id, tone: m.status === 'scheduled' && m.due_date < today ? 'late' : undefined, cells: [{ text: m.title, strong: true }, m.assetLabel ?? '—', dateBR(m.due_date), m.cost ? money(m.cost) : { text: '—', tone: 'muted' },
          m.status === 'completed' ? { text: 'Concluída', chip: true, tone: 'ok' } : m.status === 'cancelled' ? { text: 'Cancelada', chip: true, tone: 'muted' } : m.due_date < today ? { text: 'Atrasada', chip: true, tone: 'late' } : { text: 'Prevista', chip: true, tone: 'open' }] })),
        empty: 'Nenhuma manutenção cadastrada.' },
      { type: 'table', title: 'Chamados aguardando análise de garantia', columns: [{ label: 'Nº', width: .1 }, { label: 'Abertura', width: .12 }, { label: 'Unidade', width: .14 }, { label: 'Chamado', width: .48 }, { label: 'Prioridade', align: 'center', width: .16 }],
        rows: pendingClaims.map(t => ({ key: t.id, cells: [{ text: t.number, strong: true }, dateBR(t.opened_at), t.unitCode ? `Unid. ${t.unitCode}` : '—', { text: t.title, sub: CATEGORY[t.category] ?? t.category }, chip(PRIORITY, t.priority)] })),
        empty: 'Nenhum chamado aguardando análise.' },
    ] };
}
