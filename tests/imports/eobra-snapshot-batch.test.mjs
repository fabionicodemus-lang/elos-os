import assert from 'node:assert/strict';
import test from 'node:test';
import { promoteSnapshotBatch, validateSnapshotBatch } from '../../lib/eobra-import/snapshot-batch.mjs';

const timeout = { error: { code: '57014', message: 'canceling statement due to statement timeout' } };

test('committed batches are returned immediately without replay', async () => {
  const limits = [];
  const success = { error: null, data: { promoted_records: 295 } };
  assert.equal(await promoteSnapshotBatch(async limit => { limits.push(limit); return success; }), success);
  assert.deepEqual(limits, [25]);
});

test('rolled-back statement timeouts reduce work until the smaller batch commits', async () => {
  const limits = [];
  const success = { error: null, data: { promoted_records: 292 } };
  const result = await promoteSnapshotBatch(async limit => {
    limits.push(limit);
    return limit > 2 ? timeout : success;
  });
  assert.equal(result, success);
  assert.deepEqual(limits, [25, 10, 5, 2]);
});

test('persistent statement cancellation stops after one-record attempt', async () => {
  const limits = [];
  assert.equal(await promoteSnapshotBatch(async limit => { limits.push(limit); return timeout; }), timeout);
  assert.deepEqual(limits, [25, 10, 5, 2, 1]);
});

test('authorization, changed preview and ambiguous transport errors are never retried', async () => {
  for (const code of ['42501', 'P0001', '23505', '40001', 'PGRST301', undefined]) {
    let calls = 0;
    const failure = { error: { code, message: 'failed' } };
    assert.equal(await promoteSnapshotBatch(async () => { calls++; return failure; }), failure);
    assert.equal(calls, 1);
  }
});

test('thrown connection failure is propagated without replaying a possible commit', async () => {
  let calls = 0;
  const error = new Error('connection closed');
  await assert.rejects(promoteSnapshotBatch(async () => { calls++; throw error; }), error);
  assert.equal(calls, 1);
});

test('validation returns a committed batch without replay', async () => {
  const limits = [];
  const success = { error: null, data: { validated_records: 6350 } };
  assert.equal(await validateSnapshotBatch(async limit => { limits.push(limit); return success; }), success);
  assert.deepEqual(limits, [25]);
});

test('validation retries only rolled-back cancellations with smaller atomic batches', async () => {
  const limits = [];
  const success = { error: null, data: { validated_records: 6355 } };
  assert.equal(await validateSnapshotBatch(async limit => { limits.push(limit); return limit > 5 ? timeout : success; }), success);
  assert.deepEqual(limits, [25, 10, 5]);
});

test('persistent validation cancellation remains an error after bounded attempts', async () => {
  const limits = [];
  assert.equal(await validateSnapshotBatch(async limit => { limits.push(limit); return timeout; }), timeout);
  assert.deepEqual(limits, [25, 10, 5]);
});

test('validation never retries permission, source conflicts or uncertain commit outcomes', async () => {
  for (const code of ['42501', 'P0001', '23505', '40001', 'PGRST301', undefined]) {
    let calls = 0;
    const failure = { error: { code, message: 'failed' } };
    assert.equal(await validateSnapshotBatch(async () => { calls++; return failure; }), failure);
    assert.equal(calls, 1);
  }
  let calls = 0;
  await assert.rejects(validateSnapshotBatch(async () => { calls++; throw new Error('connection closed'); }), /connection closed/);
  assert.equal(calls, 1);
});
