import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createIdleSession } from '../../lib/auth/idle-session.mjs';

function fixture(pathname, sync = async () => ({ status: 'active', remaining_ms: 1800000 })) {
  const effects = [], redirects = [], listeners = new Map(), calls = [];
  let callback, cleanup, unsubscribed = false, intervals = 0;
  const modules = {
    'react': { useEffect: fn => effects.push(fn), useRef: value => ({ current: value }), useState: value => [value, () => {}] },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: 'fragment' },
    'next/navigation': { usePathname: () => pathname },
    '@/lib/supabase/client': { createClient: () => ({ auth: { stopAutoRefresh: async () => {}, onAuthStateChange: fn => { callback = fn; return { data: { subscription: { unsubscribe: () => { unsubscribed = true; } } } }; } } }) },
    '@/lib/auth/idle-session.mjs': { idleSessionId: token => token, createIdleSession: opts => createIdleSession({ ...opts, now: () => 1000 }) },
    '@/app/login/idle-actions': { syncSessionActivity: async (...args) => { calls.push(args); return sync(...args); } },
  };
  const target = { addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) };
  const source = readFileSync(new URL('../../components/idle-session-boundary.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => { assert.ok(modules[name], name); return modules[name]; },
    window: { ...target, get localStorage() { throw new Error('storage unavailable'); }, location: { replace: url => redirects.push(url) } },
    document: { ...target, visibilityState: 'visible' }, queueMicrotask, setInterval: () => ++intervals, clearInterval: () => intervals-- });
  const root = exports.IdleSessionBoundary({ children: 'page' });
  return { root, effects, redirects, calls, listeners, stats: () => ({ intervals, unsubscribed }),
    mount: () => { root.type(root.props); cleanup = effects[0]?.(); }, unmount: () => cleanup?.(),
    authenticate: id => callback('INITIAL_SESSION', { access_token: id }) };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('login/recovery never mount an idle controller', () => {
  const f = fixture('/login'); assert.equal(f.root.type, 'fragment'); assert.equal(f.effects.length, 0);
});
test('protected pages work without localStorage and trusted pointer/input activity reaches the server', async () => {
  const f = fixture('/dashboard'); f.mount(); f.authenticate('session-a'); await flush();
  assert.deepEqual(f.calls, [['session-a', false]]); assert.deepEqual(f.redirects, []);
  f.listeners.get('pointermove')({ isTrusted: false }); await flush(); assert.equal(f.calls.length, 1);
  f.listeners.get('pointermove')({ isTrusted: true }); await flush(); assert.equal(f.calls.at(-1)[1], true);
  f.unmount(); assert.equal(f.stats().intervals, 0); assert.equal(f.stats().unsubscribed, true);
});
test('late expiry response after unmount cannot redirect a new login', async () => {
  let finish;
  const f = fixture('/dashboard', () => new Promise(resolve => { finish = resolve; }));
  f.mount(); f.authenticate('old-session'); await flush(); f.unmount();
  finish({ status: 'expired', reason: 'idle' }); await flush(); assert.deepEqual(f.redirects, []);
});
test('only confirmed server idle expiry displays the inactivity login message', async () => {
  const f = fixture('/dashboard', async () => ({ status: 'expired', reason: 'idle' }));
  f.mount(); f.authenticate('session-a'); await flush(); assert.deepEqual(f.redirects, ['/login?expired=1']); f.unmount();
});
