import assert from 'node:assert/strict';
import test from 'node:test';
import { committedSnapshotProgress, promoteSnapshotBatch, validateSnapshotBatch, snapshotBatchLimit, smallerSnapshotBatchLimit } from '../../lib/eobra-import/snapshot-batch.mjs';

const timeout = { error: { code: '57014', message: 'canceling statement due to statement timeout' } };

test('committed progress reuses the exact run response without dropping transport or preview metadata', () => {
  const data = {run_id:'run-a',status:'promoting',stage:'sealed',next_step:'promote',expected_records:15000,loaded_records:15000,validated_records:15000,promoted_records:2000,preview_hash:'approved',transport:'parts'};
  assert.equal(committedSnapshotProgress({error:null,data},'run-a'),data);
  assert.equal(committedSnapshotProgress({data},'run-b'),null);
  assert.equal(committedSnapshotProgress({error:{code:'57014'},data},'run-a'),null);
  for (const invalid of [null, [], {}, {...data,promoted_records:-1}, {...data,promoted_records:15001}, {...data,loaded_records:16000}, {...data,validated_records:15001}, {...data,expected_records:'15000'}, {...data,status:'unknown'}, {...data,next_step:null}]) {
    assert.equal(committedSnapshotProgress({data:invalid},'run-a'),null);
  }
  const complete={...data,status:'imported',next_step:'complete',promoted_records:15000};
  assert.equal(committedSnapshotProgress({data:complete},'run-a'),complete);
});

test('promotion and validation make exactly one RPC even when it times out', async () => {
  for (const [operation, fn, expected] of [['promote', promoteSnapshotBatch, 5], ['prepare', validateSnapshotBatch, 25]]) {
    for (const result of [timeout, { error: null, data: { promoted_records: 5 } }]) {
      const calls = [];
      assert.equal(await fn(async limit => { calls.push(limit); return result; }), result);
      assert.deepEqual(calls, [expected]);
    }
    for (const value of [null, -1, 0, 999, '2']) assert.equal(snapshotBatchLimit(operation, value), expected);
    assert.equal(snapshotBatchLimit(operation, 2), 2);
  }
});

test('a separate request may reduce only an explicitly rolled-back cancellation', () => {
  for (const operation of ['promote', 'prepare']) {
    assert.equal(smallerSnapshotBatchLimit(operation, 5, timeout.error), 2);
    assert.equal(smallerSnapshotBatchLimit(operation, 2, timeout.error), 1);
    assert.equal(smallerSnapshotBatchLimit(operation, 1, timeout.error), null);
    for (const code of ['55P03', '42501', 'P0001', '23505', '40001', 'PGRST301', undefined]) {
      assert.equal(smallerSnapshotBatchLimit(operation, 5, { code }), null);
    }
  }
});

test('transport exceptions are propagated without replaying a possible commit', async () => {
  for (const fn of [promoteSnapshotBatch, validateSnapshotBatch]) {
    let calls = 0;
    await assert.rejects(fn(async () => { calls++; throw new Error('connection closed'); }), /connection closed/);
    assert.equal(calls, 1);
  }
});
