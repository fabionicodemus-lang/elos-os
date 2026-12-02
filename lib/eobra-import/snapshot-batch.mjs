/** One RPC per HTTP request: a cancelled 45-second statement must not start
 * another 45-second attempt inside a 60-second server function.
 */
export function snapshotBatchLimit(operation, requested) {
  const allowed = operation === 'promote' ? [5, 2, 1] : [25, 10, 5, 2, 1];
  return allowed.includes(requested) ? requested : allowed[0];
}

export function smallerSnapshotBatchLimit(operation, current, error) {
  if (error?.code !== '57014') return null;
  const limit = snapshotBatchLimit(operation, current);
  return [25, 10, 5, 2, 1].find(value => value < limit) ?? null;
}

export async function promoteSnapshotBatch(promote, limit) {
  return promote(snapshotBatchLimit('promote', limit));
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

export async function validateSnapshotBatch(validate, limit) {
  return validate(snapshotBatchLimit('prepare', limit));
}
