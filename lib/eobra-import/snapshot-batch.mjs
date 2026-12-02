/** Retry only PostgreSQL statement cancellation: that RPC transaction rolled back.
 * Network/HTTP errors can have an ambiguous commit outcome and are not retried here.
 * Each attempt keeps the same authenticated client, run and approved preview hash.
 */
export async function promoteSnapshotBatch(promote) {
  let result;
  // Pending-work indexes avoid scanning/sorting the completed prefix. Try a
  // larger bounded batch, retaining the small fallbacks for expensive records.
  // Five 8s database timeouts still fit the route's 60s execution budget.
  for (const limit of [25, 10, 5, 2, 1]) {
    result = await promote(limit);
    if (result.error?.code !== '57014') return result;
  }
  return result;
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
