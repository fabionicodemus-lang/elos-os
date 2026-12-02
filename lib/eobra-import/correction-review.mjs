import { isUuid } from './resolution.mjs';

export function readCorrectionReview(value) {
  if (typeof value !== 'string' || value.length > 12000) throw new Error('Revisão inválida ou muito grande.');
  let items;
  try { items = JSON.parse(value); } catch { throw new Error('Revisão inválida.'); }
  if (!Array.isArray(items) || items.length < 1 || items.length > 25) throw new Error('Confira de 1 a 25 parcelas por lote.');
  const receipts = new Set(), records = new Set();
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).sort().join(',') !== 'preview_hash,receivable_id,source_record_id'
      || !isUuid(item.receivable_id) || !isUuid(item.source_record_id) || typeof item.preview_hash !== 'string' || !/^[a-f0-9]{64}$/.test(item.preview_hash)
      || receipts.has(item.receivable_id) || records.has(item.source_record_id)) throw new Error('A revisão contém uma parcela inválida ou repetida.');
    receipts.add(item.receivable_id); records.add(item.source_record_id);
  }
  return items;
}

/** Stop on the first failure. Never replay an ambiguous transport outcome. The
 * next screen reads stored policies; the native RPC also enforces idempotency. */
export async function activateReviewedCorrections(items, activate) {
  let confirmed = 0;
  for (const item of items) {
    const result = await activate(item);
    if (result.error) return { confirmed, error: result.error };
    confirmed++;
  }
  return { confirmed, error: null };
}
