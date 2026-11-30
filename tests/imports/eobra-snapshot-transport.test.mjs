import assert from 'node:assert/strict';
import test from 'node:test';
import { persistEobraSnapshotBundle } from '../../lib/eobra-import/snapshot-transport.mjs';
import { inspectEobraPackagePart } from '../../lib/eobra-import/package.mjs';
import { hashEobraValue } from '../../lib/eobra-import/snapshot.mjs';

const companyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const sourcePath = `${companyId}/${userId}/cccccccc-cccc-4ccc-8ccc-cccccccccccc.json`;
const snapshot = () => ({
  format: 'elos.eobra.snapshot.v1',
  source: { host: 'fixture.eobra.com.br', capturedAt: '2026-11-30T12:00:00Z', referenceDate: '2026-11-30' },
  scope: { projectIds: [], allProjects: false },
  archiveTypes: [{ key: 'evidence', description: 'Synthetic evidence' }],
  coverage: [{ entity: 'raw_archive', archiveType: 'evidence', sourceProjectId: null, expectedCount: 101, expectedPages: 1, collectedPages: [1], detailsExpected: 0, detailsCollected: [], complete: false, filters: { synthetic: true } }],
  records: Array.from({ length: 101 }, (_, i) => ({ entity: 'raw_archive', archiveType: 'evidence', sourceId: String(i), links: [], raw: { value: `á🙂 ${i}`, paid: '123.45' }, normalized: { description: 'Synthetic record' } })),
});

function fixture() {
  const files = new Map(), writes = [];
  let failPart = null;
  const storage = { from(name) {
    assert.equal(name, 'eobra-migration-bundles');
    return {
      async upload(path, bytes, options) {
        assert.equal(options.upsert, false);
        writes.push(path);
        if (path.endsWith(failPart ?? '\0')) { failPart = null; return { error: { statusCode: 503 } }; }
        if (files.has(path)) return { error: { statusCode: 409 } };
        files.set(path, Buffer.from(bytes));
        return { error: null };
      },
      async download(path) { return files.has(path) ? { data: new Blob([files.get(path)]), error: null } : { error: { statusCode: 404 } }; },
    };
  } };
  return { files, writes, storage, fail(name) { failPart = name; } };
}

test('automatic transport preserves all values and publishes the manifest after its verified parts', async () => {
  const f = fixture(), input = snapshot();
  const result = await persistEobraSnapshotBundle({ snapshot: input, sourcePath, companyId, userId, storage: f.storage });
  assert.equal(result.transport, 'parts');
  assert.equal(f.writes.at(-1), result.path);
  assert.equal(result.original.globalSnapshotHash, hashEobraValue(input));
  const records = result.original.parts.flatMap(descriptor => {
    const bytes = f.files.get(result.path.replace('manifest.json', descriptor.name));
    const checked = inspectEobraPackagePart(bytes, descriptor);
    assert.equal(checked.ok, true);
    return checked.records;
  });
  assert.deepEqual(records, input.records);
  assert.deepEqual(result.original.coverage, input.coverage);
  assert.ok(result.original.parts.every(part => part.recordCount <= 50));
});

test('partial transfer can resume without overwriting completed files or exposing a premature manifest', async () => {
  const f = fixture(), args = { snapshot: snapshot(), sourcePath, companyId, userId, storage: f.storage };
  f.fail('part-000002.json');
  await assert.rejects(persistEobraSnapshotBundle(args), /original foi preservado/);
  assert.ok(![...f.files.keys()].some(path => path.endsWith('manifest.json')));
  const before = new Map(f.files);
  const result = await persistEobraSnapshotBundle(args);
  for (const [path, bytes] of before) assert.deepEqual(f.files.get(path), bytes);
  assert.deepEqual(JSON.parse(f.files.get(result.path)), result.original);
});

test('retry rejects changed saved bytes instead of overwriting them', async () => {
  const f = fixture(), args = { snapshot: snapshot(), sourcePath, companyId, userId, storage: f.storage };
  f.fail('part-000002.json');
  await assert.rejects(persistEobraSnapshotBundle(args));
  const first = [...f.files.keys()][0];
  const changed = Buffer.from(f.files.get(first).toString().replace('123.45', '923.45'));
  f.files.set(first, changed);
  await assert.rejects(persistEobraSnapshotBundle(args), /diverge/);
  assert.deepEqual(f.files.get(first), changed);
  assert.ok(![...f.files.keys()].some(path => path.endsWith('manifest.json')));
});

test('foreign company, user and path cannot reach storage', async () => {
  const f = fixture();
  for (const path of [sourcePath.replace(companyId, userId), sourcePath.replace(`/${userId}/`, `/${companyId}/`), '../manifest.json']) {
    await assert.rejects(persistEobraSnapshotBundle({ snapshot: snapshot(), sourcePath: path, companyId, userId, storage: f.storage }));
  }
  assert.equal(f.writes.length, 0);
});
