/** Retry only PostgreSQL statement cancellation: that RPC transaction rolled back.
 * Network/HTTP errors can have an ambiguous commit outcome and are not retried here.
 * Each attempt keeps the same authenticated client, run and approved preview hash.
 */
export async function promoteSnapshotBatch(promote) {
  let result;
  for (const limit of [5, 2, 1]) {
    result = await promote(limit);
    if (result.error?.code !== '57014') return result;
  }
  return result;
}
