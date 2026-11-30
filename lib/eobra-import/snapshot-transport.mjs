import { createHash } from 'node:crypto';
import { createEobraPackage } from './package.mjs';
import { assertSnapshotPath, assertSnapshotBundlePath, assertSnapshotPartPath, snapshotStorageBucket, SNAPSHOT_BUCKET, SNAPSHOT_BUNDLE_BUCKET } from './snapshot-request.mjs';
import { ImportRequestError } from './request.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

/** Convert an authorized immutable upload, keeping every original JSON value. */
export async function persistEobraSnapshotBundle({ snapshot, sourcePath, companyId, userId, storage }) {
  const source = assertSnapshotPath(sourcePath, companyId, userId);
  if (snapshotStorageBucket(source) !== SNAPSHOT_BUCKET) throw new ImportRequestError('O arquivo de origem da conversão deve ser um JSON único.');
  const path = assertSnapshotBundlePath(source.slice(0, -'.json'.length) + '/manifest.json', companyId, userId);
  const bundle = createEobraPackage(snapshot, { maxPartRecords: Math.max(50, Math.ceil(snapshot.records.length / 1000)) });
  const bucket = storage.from(SNAPSHOT_BUNDLE_BUCKET);

  async function storeImmutable(target, text) {
    const bytes = Buffer.from(text, 'utf8');
    const saved = await bucket.upload(target, bytes, { contentType: 'application/json', upsert: false });
    if (!saved.error) return;
    // A failed request may have persisted a part. Never overwrite it on retry.
    if (Number(saved.error.statusCode ?? saved.error.status) !== 409) {
      throw new ImportRequestError('Não foi possível preparar as partes da coleta. O arquivo original foi preservado; retome a preparação.', 503);
    }
    const existing = await bucket.download(target);
    if (existing.error || !existing.data || existing.data.size !== bytes.length
      || hash(new Uint8Array(await existing.data.arrayBuffer())) !== hash(bytes)) {
      throw new ImportRequestError('Uma parte já salva diverge da coleta original. Nenhum arquivo foi sobrescrito.', 409);
    }
  }

  // Bounded transfers; publish the manifest only after every part is present.
  for (let offset = 0; offset < bundle.parts.length; offset += 4) {
    const results = await Promise.allSettled(bundle.parts.slice(offset, offset + 4).map(part =>
      storeImmutable(assertSnapshotPartPath(path, part.name, companyId, userId), part.text)));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
  await storeImmutable(path, bundle.manifestText);
  return { transport: 'parts', original: bundle.manifest, path };
}
