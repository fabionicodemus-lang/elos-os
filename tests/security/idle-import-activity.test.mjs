import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { promoteSnapshotBatch } from '../../lib/eobra-import/snapshot-batch.mjs';

function fixture({ status = 'active', rpcError = null, company = 'company-a', operation = 'promote' } = {}) {
  const calls = [];
  const before = { status: operation === 'promote' ? 'promoting' : 'building', next_step: operation === 'promote' ? 'promote' : 'validate' };
  const supabase = {
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'run' } }) }) }) }) }),
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'sync_app_session_activity') return { data: { status }, error: rpcError };
      if (name === 'eobra_snapshot_progress') return { data: before, error: null };
      return { data: {}, error: null };
    },
  };
  class ImportRequestError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
  const modules = {
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options.status ?? 200 }) } },
    'next/cache': { revalidatePath: () => {} },
    '@/lib/eobra-import/server': { assertImportOrigin: () => {}, getImportWorkspace: async () => ({ companyId: 'company-a', supabase }), ImportRequestError, safeImportDatabaseMessage: e => e.message },
    '@/lib/eobra-import/snapshot-request.mjs': { readSnapshotControl: async () => ({ company_id: company, run_id: 'run', operation, preview_hash: 'a'.repeat(64), confirm_review: true }) },
    '@/lib/eobra-import/resolution.mjs': { isUuid: () => true },
    '@/lib/eobra-import/snapshot-server': { loadEobraSnapshotPart: () => { throw new Error('unexpected'); } },
    '@/lib/eobra-import/snapshot-batch.mjs': { promoteSnapshotBatch },
  };
  const source = readFileSync(new URL('../../app/api/imports/eobra/snapshot/process/route.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => { assert.ok(modules[name], name); return modules[name]; } });
  return { calls, run: () => exports.POST({}) };
}

test('authorized preparation and promotion register active work before each batch', async () => {
  for (const operation of ['prepare', 'promote']) {
    const f = fixture({ operation }); assert.equal((await f.run()).status, 200);
    assert.equal(f.calls[0].name, 'sync_app_session_activity'); assert.equal(f.calls[0].args.p_activity, true);
    assert.ok(f.calls.some(c => c.name === (operation === 'prepare' ? 'validate_eobra_snapshot_chunk' : 'promote_eobra_snapshot_chunk')));
  }
});
test('an expired session blocks preparation/promotion without recreating financial records', async () => {
  const f = fixture({ status: 'expired' }); assert.equal((await f.run()).status, 401);
  assert.deepEqual(f.calls.map(c => c.name), ['sync_app_session_activity']);
});
test('session check failure preserves progress and does not write the next batch', async () => {
  const f = fixture({ rpcError: { code: '57014' } }); assert.equal((await f.run()).status, 503);
  assert.equal(f.calls.length, 1);
});
test('cross-company requests cannot register processing activity', async () => {
  const f = fixture({ company: 'company-b' }); assert.equal((await f.run()).status, 409); assert.equal(f.calls.length, 0);
});
