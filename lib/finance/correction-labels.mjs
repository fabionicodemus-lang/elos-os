/** Read-only metadata for imported titles; never enables correction or changes balances. */
export async function loadReceivableCorrectionLabels({ supabase, companyId, projectId, titleIds }) {
  const ids = [...new Set(titleIds)];
  const labels = new Map();
  for (let offset = 0; offset < ids.length; offset += 1000) {
    const requested = ids.slice(offset, offset + 1000);
    const { data, error } = await supabase.rpc('finance_receivable_correction_labels', {
      p_company_id: companyId, p_project_id: projectId, p_title_ids: requested,
    });
    if (error || !Array.isArray(data)) return { labels, unavailable: true };
    const allowed = new Set(requested);
    for (const item of data) {
      if (allowed.has(item.receivable_id) && typeof item.index_label === 'string' && item.index_label.trim()) {
        labels.set(item.receivable_id, item.index_label.trim());
      }
    }
  }
  return { labels, unavailable: false };
}

export function receivableCorrectionLabel(row, labels) {
  const current = row.adjustment_index?.trim();
  if (current) return current;
  const source = labels.get(row.id);
  if (source) return source;
  // A missing field is not evidence that an imported installment is unindexed.
  return row.source_system === 'eobra_snapshot' || Number(row.correction_amount ?? 0) !== 0
    ? 'Índice não informado' : 'Sem correção';
}
