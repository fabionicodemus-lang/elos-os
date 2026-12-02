import test from 'node:test';
import assert from 'node:assert/strict';
import {parseIndexHistory,newIndexHistoryRows} from '../../lib/cub-sc/history-import.mjs';
test('history preserves exact decimal values and sorts a continuous series',()=>{
  const rows=parseIndexHistory('2026-12;3.195,360001\n2026-11;3182.95');
  assert.deepEqual(rows,[{reference_month:'2026-11-01',value:'3182.950000'},{reference_month:'2026-12-01',value:'3195.360001'}]);
  assert.deepEqual(newIndexHistoryRows(rows,[{reference_month:'2026-11-01',value:3182.95}]),[rows[1]]);
  assert.throws(()=>newIndexHistoryRows(rows,[{reference_month:'2026-12-01',value:'3195.360002'}]),/diverge/);
});
test('invalid dates, gaps, duplicate months and malformed financial values fail closed',()=>{
  for(const input of ['', '2026-13;1','2026-11;0','2026-11;-1','2026-11;1e3','2026-11;1.1234567','2026-11;NaN','2026-11;1;2','2026-11;1\n2026-11;1','2026-10;1\n2026-12;2'])assert.throws(()=>parseIndexHistory(input));
  assert.deepEqual(parseIndexHistory('2026-11;-0,01','percentage'),[{reference_month:'2026-11-01',value:'-0.010000'}]);
  assert.throws(()=>parseIndexHistory('x'.repeat(50001)));
});
