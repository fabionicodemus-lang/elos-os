/** Retry only PostgreSQL statement cancellation: that RPC transaction rolled back.
 * Network/HTTP errors can have an ambiguous commit outcome and are not retried here.
 * Each attempt keeps the same authenticated client, run and approved preview hash.
 */
export async function promoteSnapshotBatch(promote) {
  let result;
  // Pending-work indexes avoid scanning/sorting the completed prefix. Try a
  // larger bounded batch, retaining the small fallbacks for expensive records.
  for (const limit of [25, 10, 5, 2, 1]) {
    result = await promote(limit);
    if (result.error?.code !== '57014') return result;
  }
  return result;
}

/** Reuse the progress returned by the committed RPC. An extra progress query
 * can fail after a successful commit and unnecessarily stop the client loop.
 * Only accept a complete result for this exact run; callers retain a read-only
 * fallback for older RPC response shapes.
 */
export function committedSnapshotProgress(result, runId) {
  const data = result?.data;
  if (result?.error || !data || typeof data !== 'object' || Array.isArray(data) || data.run_id !== runId) return null;
  if (!['building', 'ready', 'review', 'promoting', 'imported', 'cancelled'].includes(data.status)
    || typeof data.stage !== 'string' || typeof data.next_step !== 'string') return null;
  const counts = ['expected_records', 'loaded_records', 'validated_records', 'promoted_records'];
  if (!counts.every(key => Number.isSafeInteger(data[key]) && data[key] >= 0)) return null;
  if (data.loaded_records > data.expected_records || data.validated_records > data.loaded_records || data.promoted_records > data.validated_records) return null;
  return data;
}

/** Validation has the same atomic RPC boundary as promotion. Reduce only a
 * rolled-back statement cancellation; never replay ambiguous transport errors.
 */
export async function validateSnapshotBatch(validate) {
  let result;
  for (const limit of [25, 10, 5]) {
    result = await validate(limit);
    if (result.error?.code !== '57014') return result;
  }
  return result;
}
