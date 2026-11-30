import test from 'node:test';
import assert from 'node:assert/strict';
import { createIdleSession, IDLE_TIMEOUT_MS, IDLE_SYNC_MS, idleSessionId } from '../../lib/auth/idle-session.mjs';

function fixture() {
  let time = 0, serverTime = 0, activeAt = 0, expired = false, offline = false;
  const calls = [], states = [], exits = [], changes = [];
  const sync = async activity => {
    calls.push(activity);
    if (offline) throw new Error('offline');
    if (expired || serverTime - activeAt >= IDLE_TIMEOUT_MS) {
      expired = true; return { status: 'expired', reason: 'idle' };
    }
    if (activity) activeAt = serverTime;
    return { status: 'active', remaining_ms: IDLE_TIMEOUT_MS - (serverTime - activeAt) };
  };
  const options = { sync, now: () => time, onState: state => states.push(state), onExpire: reason => exits.push(reason), onChanged: () => changes.push(true) };
  return { options, calls, states, exits, changes, advance: ms => { time += ms; serverTime += ms; },
    advanceClientOnly: ms => { time += ms; }, otherTabActivity: () => { activeAt = serverTime; }, offline: value => { offline = value; } };
}

test('polling warns before the server deadline, never renews it, and expires at 30 minutes', async () => {
  const f = fixture(), c = createIdleSession(f.options);
  await c.check(true); f.advance(28 * 60000); await c.check();
  assert.equal(f.states.at(-1).warning, true);
  f.advance(2 * 60000 - 1); await c.check(true); assert.equal(f.exits.length, 0);
  f.advance(1); await c.check(true); await c.check(true);
  assert.deepEqual(f.exits, ['idle']); assert.ok(f.calls.every(activity => !activity));
});
test('activity in another tab survives this tab reaching its old deadline', async () => {
  const f = fixture(), c = createIdleSession(f.options);
  await c.check(true); f.advance(29 * 60000); f.otherTabActivity();
  f.advance(2 * 60000); await c.check(true);
  assert.equal(f.exits.length, 0); assert.equal(f.states.at(-1).locked, false);
  assert.equal(f.states.at(-1).remaining, 28 * 60000);
});
test('authorized processing keeps a long import active across idle browser checks', async () => {
  const f = fixture(), c = createIdleSession(f.options);
  await c.check(true);
  for (let hour = 0; hour < 6; hour++) {
    f.advance(20 * 60000); f.otherTabActivity(); await c.check(true);
  }
  assert.equal(f.exits.length, 0); assert.equal(f.states.at(-1).locked, false);
});
test('a client clock jump cannot independently trigger logout', async () => {
  const f = fixture(), c = createIdleSession(f.options);
  await c.check(true); f.advanceClientOnly(24 * 60 * 60000); await c.check(true);
  assert.equal(f.exits.length, 0); assert.equal(f.states.at(-1).locked, false);
  f.advanceClientOnly(-48 * 60 * 60000); await c.check(true);
  assert.equal(f.exits.length, 0);
});
test('activity is throttled and polling does not continuously invent activity', async () => {
  const f = fixture(), c = createIdleSession(f.options);
  await c.check(true); await c.activity();
  for (let i = 0; i < 100; i++) await c.activity();
  assert.equal(f.calls.filter(Boolean).length, 1);
  f.advance(IDLE_SYNC_MS); await c.check();
  assert.equal(f.calls.filter(Boolean).length, 2);
  f.advance(IDLE_SYNC_MS); await c.check(); assert.equal(f.calls.at(-1), false);
});
test('offline checks lock expired local content but never revoke the session', async () => {
  const f = fixture(), c = createIdleSession(f.options);
  await c.check(true); f.offline(true); f.advance(IDLE_TIMEOUT_MS); await c.check(true);
  assert.equal(f.states.at(-1).locked, true); assert.equal(f.states.at(-1).unavailable, true);
  assert.equal(f.exits.length, 0);
  f.otherTabActivity(); f.offline(false); await c.check(true);
  assert.equal(f.states.at(-1).locked, false); assert.equal(f.exits.length, 0);
});
test('reload and activity after suspension cannot revive a server-expired session', async () => {
  const f = fixture(); await createIdleSession(f.options).check(true);
  f.advance(IDLE_TIMEOUT_MS);
  await createIdleSession(f.options).activity(true);
  assert.deepEqual(f.exits, ['idle']);
});
test('late response after disposal cannot redirect or update a new login', async () => {
  let finish;
  const f = fixture(), c = createIdleSession({ ...f.options, sync: () => new Promise(resolve => { finish = resolve; }) });
  const pending = c.check(true); c.dispose(); finish({ status: 'expired', reason: 'idle' }); await pending;
  assert.equal(f.exits.length, 0);
});
test('changed session redirects only after server confirmation', async () => {
  const f = fixture(), c = createIdleSession({ ...f.options, sync: async () => ({ status: 'changed' }) });
  await c.check(true); assert.equal(f.changes.length, 1); assert.equal(f.exits.length, 0);
});
test('JWT parsing remains a namespace, never an authorization decision', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const token = exp => `header.${Buffer.from(JSON.stringify({ session_id: id, exp })).toString('base64url')}.signature`;
  assert.equal(idleSessionId(token(100)), id); assert.equal(idleSessionId(token(200)), id);
  assert.equal(idleSessionId('invalid'), null);
});
