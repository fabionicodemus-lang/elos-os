import { dateBR, formatTaxId, money, number, percent, plural, reportFileName } from '../format.mjs';

const STATUS = { draft: ['Em elaboração', 'open'], submitted: ['Em aprovação', 'accent'], approved: ['Aprovada', 'ok'], rejected: ['Devolvida', 'late'], invoiced: ['No financeiro', 'dark'], paid: ['Paga', 'ok'], cancelled: ['Cancelada', 'muted'] };
const chip = s => ({ text: STATUS[s]?.[0] ?? s, chip: true, tone: STATUS[s]?.[1] ?? 'open' });
const qty = v => number(v, 2);

/** Boletim de medição de um contrato (por empreiteiro). */
export function buildMeasurementBulletinSpec({ scopeLabel, today, measurement: m, contract, supplierName, supplierTaxId, items, payable }) {
  const measuredPct = contract && Number(contract.current_value) > 0 ? Number(contract.measured_value) / Number(contract.current_value) * 100 : 0;
  const blocks = [
    { type: 'fields', title: 'Identificação', items: [
      { label: 'Empreiteiro', value: supplierName, span: 2 },
      { label: 'CNPJ / CPF', value: formatTaxId(supplierTaxId) },
      { label: 'Período medido', value: `${dateBR(m.period_start)} a ${dateBR(m.period_end)}` },
      { label: 'Contrato', value: contract ? `${contract.contract_number} · ${contract.title}` : '—', span: 2 },
      { label: 'Solicitante', value: m.requester_name || '—' },
      { label: 'Aprovação', value: m.approved_at ? dateBR(m.approved_at) : '—' },
      { label: 'Nota fiscal', value: m.invoice_number ? `${m.invoice_number}${m.invoice_date ? ` · ${dateBR(m.invoice_date)}` : ''}` : '—' },
      { label: 'Pagamento', value: m.paid_at ? `${money(m.paid_amount)} em ${dateBR(m.paid_at)}` : payable ? `previsto ${dateBR(payable.due_date)}` : '—' },
      { label: 'Situação', value: STATUS[m.status]?.[0] ?? m.status, span: 2 },
    ] },
    { type: 'kpis', title: 'Valores da medição', items: [
      { label: 'Medido no período (bruto)', value: money(m.gross_amount), note: plural(items.length, 'item medido', 'itens medidos') },
      { label: 'Retenções e descontos', value: money(m.total_deductions), tone: 'accent', note: 'contratual, garantia, impostos e outros' },
      { label: 'Líquido a pagar', value: money(m.net_amount), tone: 'dark', note: m.paid_at ? 'pago' : 'após retenções' },
      { label: 'Contrato medido', value: percent(measuredPct), note: contract ? `${money(contract.measured_value)} de ${money(contract.current_value)}` : '—' },
    ] },
    { type: 'progress', pct: measuredPct, tone: 'dark', left: `${percent(measuredPct)} do contrato medido (acumulado)`, right: contract ? `saldo do contrato ${money(Number(contract.current_value) - Number(contract.measured_value))}` : '' },
    { type: 'table', title: 'Itens medidos', hint: 'quantidades e valores do período e acumulados', dense: items.length > 25,
      columns: [{ label: 'Serviço', width: .25 }, { label: 'Un.', align: 'center', width: .05 }, { label: 'Contratado', align: 'right', width: .08 }, { label: 'Anterior', align: 'right', width: .08 }, { label: 'Período', align: 'right', width: .08 }, { label: 'Acumulado', align: 'right', width: .08 }, { label: 'Unitário', align: 'right', width: .1 }, { label: 'Valor período', align: 'right', width: .1 }, { label: 'Acum. R$', align: 'right', width: .11 }, { label: '%', align: 'right', width: .07 }],
      rows: items.map(i => ({ key: i.id, cells: [{ text: `${i.service_code ? `${i.service_code} · ` : ''}${i.service_name}`, strong: true, sub: i.location_name || undefined }, i.unit_snapshot, qty(i.contracted_quantity), qty(i.previous_approved_quantity), { text: qty(i.current_quantity), strong: true }, qty(i.accumulated_quantity), money(i.unit_price), { text: money(i.current_amount), strong: true }, money(i.accumulated_amount), percent(i.progress_percent)] })),
      empty: 'Nenhum item medido.', total: ['Total', '', '', '', '', '', '', money(m.gross_amount), money(items.reduce((t, i) => t + Number(i.accumulated_amount || 0), 0)), ''] },
    { type: 'table', title: 'Retenções e líquido',
      columns: [{ label: 'Descrição', width: .7 }, { label: 'Valor', align: 'right', width: .3 }],
      rows: [
        ['Valor bruto medido', money(m.gross_amount)],
        [`Retenção contratual (${percent(m.contractual_retention_percent)})`, `− ${money(m.contractual_retention_amount)}`],
        [`Retenção de garantia (${percent(m.guarantee_retention_percent)})`, `− ${money(m.guarantee_retention_amount)}`],
        ['Impostos retidos', `− ${money(m.tax_withholding_amount)}`],
        ['Desconto de adiantamento', `− ${money(m.advance_deduction_amount)}`],
        ['Outros descontos', `− ${money(m.other_discount_amount)}`],
      ].map(([a, b], i) => ({ key: String(i), cells: [i ? a : { text: a, strong: true }, i ? b : { text: b, strong: true }] })),
      total: ['Líquido a pagar', money(m.net_amount)] },
  ];
  const notes = [m.notes ? `Observações: ${m.notes}` : null, m.contractor_notes ? `Observações do empreiteiro: ${m.contractor_notes}` : null, m.approval_notes ? `Aprovação: ${m.approval_notes}` : null, m.rejection_reason ? `Devolução: ${m.rejection_reason}` : null].filter(Boolean);
  if (notes.length) blocks.push({ type: 'notes', title: 'Observações', items: notes });
  blocks.push({ type: 'signatures', items: [{ label: 'Empreiteiro', detail: supplierName }, { label: 'Engenharia / fiscalização' }, { label: 'Aprovação' }] });
  return { kicker: 'Execução · Boletim de medição', title: `Medição ${m.measurement_number}`, subtitle: `${scopeLabel} · ${supplierName}`, position: `Período de ${dateBR(m.period_start)} a ${dateBR(m.period_end)} · emitido em ${dateBR(today)}`,
    tag: { label: STATUS[m.status]?.[0] ?? m.status, tone: STATUS[m.status]?.[1] === 'dark' ? 'open' : STATUS[m.status]?.[1] ?? 'open' },
    orientation: 'portrait', fileName: reportFileName(`Boletim de medição ${m.measurement_number}`, supplierName, scopeLabel), blocks };
}

/** Medições dos contratos (lista): por empreiteiro, com bruto, retenções e líquido. */
export function buildMeasurementsListSpec({ scopeLabel, today, measurements, contractMap, supplierName, totals, filtersLabel }) {
  const bySupplier = new Map();
  for (const m of measurements) { const key = m.supplier_id; if (!bySupplier.has(key)) bySupplier.set(key, []); bySupplier.get(key).push(m); }
  const rows = [];
  for (const [supplierId, list] of [...bySupplier].sort((a, b) => supplierName(a[0]).localeCompare(supplierName(b[0])))) {
    const approved = list.filter(m => ['approved', 'invoiced', 'paid'].includes(m.status));
    rows.push({ key: `s-${supplierId}`, group: supplierName(supplierId), note: `${plural(list.length, 'medição', 'medições')} · líquido aprovado ${money(approved.reduce((t, m) => t + Number(m.net_amount), 0))}` });
    for (const m of list.sort((a, b) => String(a.period_end).localeCompare(String(b.period_end)))) {
      const c = contractMap.get(m.contract_id);
      rows.push({ key: m.id, tone: m.status === 'cancelled' ? 'muted' : m.status === 'rejected' ? 'late' : undefined, cells: [
        { text: m.measurement_number, strong: true }, { text: c?.contract_number ?? '—', sub: c?.title }, `${dateBR(m.period_start)} a ${dateBR(m.period_end)}`,
        money(m.gross_amount), money(m.total_deductions), { text: money(m.net_amount), strong: true }, chip(m.status)] });
    }
  }
  return { kicker: 'Execução · Contratos', title: 'Medições dos contratos', subtitle: scopeLabel, position: `Posição em ${dateBR(today)}${filtersLabel ? ` · ${filtersLabel}` : ''}`,
    orientation: 'portrait', fileName: reportFileName('Medições dos contratos', scopeLabel, today), blocks: [
      { type: 'kpis', title: 'Resumo', items: [
        { label: 'Medições', value: number(totals.count), note: `${totals.submitted} aguardando aprovação` },
        { label: 'Bruto aprovado', value: money(totals.grossApproved), note: 'produção reconhecida' },
        { label: 'Líquido aprovado', value: money(totals.netApproved), tone: 'dark', note: 'após retenções e descontos' },
        { label: 'Enviado ao financeiro', value: money(totals.inFinance), tone: 'ok', note: `${money(totals.paid)} já pago` },
      ] },
      { type: 'table', title: 'Boletins por empreiteiro', hint: plural(measurements.length, 'medição', 'medições'), dense: measurements.length > 30,
        columns: [{ label: 'Medição', width: .1 }, { label: 'Contrato', width: .24 }, { label: 'Período', width: .18 }, { label: 'Bruto', align: 'right', width: .12 }, { label: 'Retenções', align: 'right', width: .11 }, { label: 'Líquido', align: 'right', width: .12 }, { label: 'Situação', align: 'center', width: .13 }],
        rows, empty: 'Nenhuma medição encontrada.',
        total: ['Total', '', '', money(measurements.reduce((t, m) => t + Number(m.gross_amount), 0)), money(measurements.reduce((t, m) => t + Number(m.total_deductions), 0)), money(measurements.reduce((t, m) => t + Number(m.net_amount), 0)), ''] },
      { type: 'notes', title: 'Critérios', items: ['Aprovadas = aprovadas, no financeiro ou pagas. Medições canceladas aparecem esmaecidas e não entram nos indicadores.', 'O boletim completo de cada medição (itens, acumulados e retenções) é impresso na tela da medição.'] },
    ] };
}
