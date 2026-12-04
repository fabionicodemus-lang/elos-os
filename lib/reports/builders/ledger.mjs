import { dateBR, money, number, plural, reportFileName } from '../format.mjs';

const cents = value => Math.round(Number(value ?? 0) * 100);
const sum = (rows, key) => rows.reduce((total, row) => total + cents(row[key]), 0) / 100;
const daysLate = (today, due) => Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${due}T12:00:00Z`)) / 86400000));

/**
 * Contas a receber / contas a pagar. Every title of the current filters.
 * rows: { id, partyId, party, partyNote?, reference, detail?, dueDate, original, updated, paid, remaining, status: 'open'|'paid'|'cancelled', partial?, paidAt?, account? }
 */
export function buildLedgerSpec({ direction, rows, today, scopeLabel, filtersLabel, notes = [] }) {
  const incoming = direction === 'in';
  const partyLabel = incoming ? 'Cliente' : 'Fornecedor';
  const active = rows.filter(row => row.status !== 'cancelled');
  const open = active.filter(row => row.remaining > 0);
  const late = open.filter(row => row.dueDate < today);
  const limit30 = addDays(today, 30);
  const in30 = open.filter(row => row.dueDate >= today && row.dueDate <= limit30);
  const openTotal = sum(open, 'remaining'), lateTotal = sum(late, 'remaining'), paidTotal = sum(active, 'paid');
  const updatedTotal = sum(active, 'updated');
  const paidPct = updatedTotal > 0 ? (paidTotal / updatedTotal) * 100 : 0;

  const parties = new Map();
  for (const row of rows) {
    const key = row.partyId || row.party || '—';
    if (!parties.has(key)) parties.set(key, { name: row.party || 'Sem identificação', note: new Set(), rows: [] });
    const party = parties.get(key);
    party.rows.push(row);
    if (row.partyNote) party.note.add(row.partyNote);
  }
  const ranked = [...parties.values()].map(party => {
    const activeRows = party.rows.filter(row => row.status !== 'cancelled');
    const openRows = activeRows.filter(row => row.remaining > 0);
    const lateRows = openRows.filter(row => row.dueDate < today);
    return { ...party, updated: sum(activeRows, 'updated'), paid: sum(activeRows, 'paid'), remaining: sum(openRows, 'remaining'), late: sum(lateRows, 'remaining'), openCount: openRows.length, lateCount: lateRows.length,
      nextDue: openRows.filter(row => row.dueDate >= today).map(row => row.dueDate).sort()[0] ?? null,
      maxLate: Math.max(0, ...lateRows.map(row => daysLate(today, row.dueDate))) };
  }).sort((a, b) => b.remaining - a.remaining || b.updated - a.updated || a.name.localeCompare(b.name));

  const blocks = [
    { type: 'kpis', title: 'Resumo', items: [
      { label: 'Valor atualizado', value: money(updatedTotal), note: plural(active.length, 'título', 'títulos') },
      { label: incoming ? 'Recebido' : 'Pago', value: money(paidTotal), tone: 'ok', note: `${number(paidPct, 1)}% do valor atualizado` },
      { label: 'Vencido', value: money(lateTotal), tone: lateTotal > 0 ? 'late' : undefined, note: plural(late.length, 'parcela em atraso', 'parcelas em atraso') },
      { label: incoming ? 'Saldo a receber' : 'Saldo a pagar', value: money(openTotal), tone: 'dark', note: plural(open.length, 'parcela em aberto', 'parcelas em aberto') },
    ] },
    { type: 'progress', pct: paidPct, left: `${number(paidPct, 1)}% ${incoming ? 'recebido' : 'pago'}`, right: `${plural(ranked.length, incoming ? 'cliente' : 'fornecedor', incoming ? 'clientes' : 'fornecedores')}` },
    { type: 'alerts', items: [
      { label: 'Em atraso', value: money(lateTotal), tone: lateTotal > 0 ? 'late' : undefined, note: late.length ? `mais antigo: ${dateBR(late.map(r => r.dueDate).sort()[0])}` : 'Nenhuma parcela em atraso' },
      { label: 'Próximos 30 dias', value: money(sum(in30, 'remaining')), tone: 'accent', note: plural(in30.length, 'parcela', 'parcelas') },
      { label: 'Depois de 30 dias', value: money(Math.round((openTotal - lateTotal - sum(in30, 'remaining')) * 100) / 100), note: plural(open.length - late.length - in30.length, 'parcela', 'parcelas') },
    ] },
    { type: 'table', title: incoming ? 'Saldo por cliente' : 'Saldo por fornecedor', hint: filtersLabel,
      columns: [{ label: partyLabel, width: .32 }, { label: 'Em aberto', align: 'center', width: .09 }, { label: incoming ? 'Recebido' : 'Pago', align: 'right', width: .14 }, { label: 'Vencido', align: 'right', width: .14 }, { label: 'Próx. venc.', align: 'center', width: .11 }, { label: 'Saldo', align: 'right', width: .2 }],
      rows: ranked.map((party, i) => ({ key: `p${i}`, tone: party.late > 0 ? 'late' : undefined, cells: [
        { text: party.name, strong: true, sub: [...party.note].slice(0, 4).join(' · ') || undefined },
        String(party.openCount), money(party.paid),
        party.late ? { text: money(party.late), tone: 'late', sub: `${party.maxLate} dias` } : { text: '—', tone: 'muted' },
        { text: dateBR(party.nextDue), tone: party.nextDue ? undefined : 'muted' },
        { text: money(party.remaining), strong: true },
      ] })),
      total: ['Total', String(open.length), money(paidTotal), money(lateTotal), '', money(openTotal)],
    },
  ];

  const detail = [];
  for (const party of ranked) {
    detail.push({ group: party.name, note: `${plural(party.rows.length, 'título', 'títulos')} · saldo ${money(party.remaining)}${party.late ? ` · vencido ${money(party.late)}` : ''}` });
    for (const row of [...party.rows].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || String(a.id).localeCompare(String(b.id)))) {
      const overdue = row.status === 'open' && row.remaining > 0 && row.dueDate < today;
      const status = row.status === 'cancelled' ? ['Cancelada', 'muted'] : row.status === 'paid' ? [incoming ? 'Recebida' : 'Paga', 'ok'] : overdue ? [row.partial ? 'Parcial · atraso' : 'Em atraso', 'late'] : [row.partial ? 'Parcial' : 'A vencer', 'open'];
      detail.push({ key: row.id, tone: row.status === 'cancelled' ? 'muted' : overdue ? 'late' : undefined, cells: [
        { text: row.reference, sub: row.detail },
        dateBR(row.dueDate),
        money(row.updated),
        row.paid ? { text: money(row.paid), sub: [row.paidAt ? dateBR(row.paidAt) : null, row.account].filter(Boolean).join(' · ') || undefined } : { text: '—', tone: 'muted' },
        row.remaining ? { text: money(row.remaining), strong: true } : { text: '—', tone: 'muted' },
        { text: status[0], chip: true, tone: status[1] },
      ] });
    }
  }
  blocks.push({ type: 'table', title: 'Títulos e parcelas', hint: `${plural(rows.length, 'título', 'títulos')} · agrupados por ${incoming ? 'cliente' : 'fornecedor'}`, dense: true, breakBefore: rows.length > 12,
    legend: [{ label: 'Em atraso', tone: 'late' }],
    columns: [{ label: incoming ? 'Unidade · parcela' : 'Documento · parcela', width: .34 }, { label: 'Vencimento', width: .11 }, { label: 'Atualizado', align: 'right', width: .14 }, { label: incoming ? 'Recebido' : 'Pago', align: 'right', width: .15 }, { label: 'Saldo', align: 'right', width: .14 }, { label: 'Situação', align: 'center', width: .12 }],
    rows: detail, empty: 'Nenhum título para os filtros selecionados.',
    total: ['Total', '', money(updatedTotal), money(paidTotal), money(openTotal), ''] });
  blocks.push({ type: 'notes', title: 'Critérios', items: [
    `Filtros: ${filtersLabel || 'nenhum'}.`,
    'Saldo = valor atualizado cadastrado (com a correção já registrada) menos os pagamentos líquidos. Títulos quitados ou cancelados não compõem o saldo.',
    ...notes,
  ] });

  const title = incoming ? 'Contas a receber' : 'Contas a pagar';
  return {
    kicker: 'Financeiro', title, subtitle: scopeLabel,
    position: `Posição em ${dateBR(today)}${filtersLabel ? ` · ${filtersLabel}` : ''}`,
    tag: lateTotal > 0 ? { label: `${money(lateTotal)} vencido`, tone: 'late' } : { label: 'Sem atrasos', tone: 'ok' },
    orientation: 'portrait',
    fileName: reportFileName(title, scopeLabel, today),
    blocks,
  };
}

function addDays(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
