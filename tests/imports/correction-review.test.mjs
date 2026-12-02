import test from 'node:test';
import assert from 'node:assert/strict';
import { readCorrectionReview, activateReviewedCorrections } from '../../lib/eobra-import/correction-review.mjs';
const item = { receivable_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', source_record_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', preview_hash: 'c'.repeat(64) };

test('review input is bounded, unique and cannot carry financial overrides', () => {
  assert.deepEqual(readCorrectionReview(JSON.stringify([item])), [item]);
  for (const input of ['null', '{}', '[]', 'broken', JSON.stringify([item, item]), JSON.stringify([{ ...item, current_amount: '999.00' }]), JSON.stringify([{ ...item, preview_hash: [item.preview_hash] }]), JSON.stringify([{ ...item, receivable_id: '../another-company' }]), JSON.stringify(Array(26).fill(item))]) assert.throws(() => readCorrectionReview(input));
});

test('ambiguous failure stops the batch without retrying it or applying later items', async () => {
  const calls = [], error = { message: 'network timeout' };
  const result = await activateReviewedCorrections([1, 2, 3], async item => { calls.push(item); return { error: item === 2 ? error : null }; });
  assert.deepEqual(calls, [1, 2]); assert.deepEqual(result, { confirmed: 1, error });
});
