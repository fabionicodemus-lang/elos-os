import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function fixture({ sessionId = 'session-a', claimsError = null, rpcError = null, state = { status: 'active', remaining_ms: 1800000 }, signOutError = null } = {}) {
  const removed = [], signOuts = [], calls = [];
  const cookieNames = ['sb-test-auth-token', 'sb-test-auth-token.0', 'sb-test-auth-token.1', 'sb-test-auth-token-code-verifier', 'sb-other-auth-token', 'preference'];
  const modules = {
    'next/headers': { cookies: async () => ({ getAll: () => cookieNames.map(name => ({ name })), delete: name => removed.push(name) }) },
    '@/lib/supabase/config': { getSupabaseConfig: () => ({ url: 'https://test.supabase.co' }) },
    '@/lib/supabase/server': { createClient: async () => ({
      auth: {
        getClaims: async () => ({ data: sessionId ? { claims: { session_id: sessionId } } : null, error: claimsError }),
        signOut: async options => { signOuts.push(options); return { error: signOutError }; },
      },
      rpc: async (name, args) => { calls.push({ name, args }); return { data: state, error: rpcError }; },
    }) },
  };
  const source = readFileSync(new URL('../../app/login/idle-actions.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, URL, require: name => { assert.ok(modules[name], name); return modules[name]; } });
  return { ...exports, removed, signOuts, calls };
}

test('old tab with an expired browser timestamp cannot revoke a server-active session', async () => {
  const f = fixture();
  assert.equal(await f.logoutInactiveSession('session-a'), 'changed');
  assert.equal(f.calls[0].args.p_activity, false); assert.equal(f.signOuts.length, 0); assert.equal(f.removed.length, 0);
});
test('server-confirmed idle expiry ends only this session and clears its cookies', async () => {
  const f = fixture({ state: { status: 'expired', reason: 'idle' } });
  assert.equal((await f.syncSessionActivity('session-a')).status, 'expired');
  assert.equal(f.signOuts.length, 1); assert.equal(f.signOuts[0].scope, 'local');
  assert.deepEqual(f.removed, ['sb-test-auth-token', 'sb-test-auth-token.0', 'sb-test-auth-token.1', 'sb-test-auth-token-code-verifier', 'elos_company_id', 'elos_project_id']);
});
test('stale tab cannot touch or sign out a newly authenticated session', async () => {
  const f = fixture({ sessionId: 'new-session' });
  assert.equal((await f.syncSessionActivity('old-session', true)).status, 'changed');
  assert.equal(f.calls.length, 0); assert.equal(f.signOuts.length, 0); assert.equal(f.removed.length, 0);
});
test('auth and database outages never clear credentials or claim inactivity', async () => {
  for (const options of [{ claimsError: { message: 'network' } }, { sessionId: null }, { rpcError: { message: 'timeout' } }, { state: null }]) {
    const f = fixture(options);
    assert.equal((await f.syncSessionActivity('session-a')).status, 'unavailable');
    assert.equal(f.signOuts.length, 0); assert.equal(f.removed.length, 0);
  }
});
test('only explicit activity is forwarded; polling never extends a session', async () => {
  const f = fixture();
  await f.syncSessionActivity('session-a'); await f.syncSessionActivity('session-a', true); await f.syncSessionActivity('session-a', 'true');
  assert.deepEqual(f.calls.map(c => c.args.p_activity), [false, true, false]);
  assert.ok(f.calls.every(c => Object.keys(c.args).join() === 'p_activity'));
});
test('confirmed revocation is distinguished from idle expiry', async () => {
  const f = fixture({ state: { status: 'expired', reason: 'revoked' }, signOutError: { message: 'session not found' } });
  assert.equal((await f.syncSessionActivity('session-a')).reason, 'revoked');
  assert.ok(f.removed.includes('elos_company_id'));
});
