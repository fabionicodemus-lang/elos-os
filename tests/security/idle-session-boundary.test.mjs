import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createIdleSession, IDLE_TIMEOUT_MS } from '../../lib/auth/idle-session.mjs';

function fixture(pathname) {
  const effects=[], values=new Map(), redirects=[], listeners=new Map();
  let time=1000, callback, cleanup, unsubscribed=false, intervals=0, logoutCalls=0;
  const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  const modules={
    'react':{useEffect:fn=>effects.push(fn),useRef:value=>({current:value}),useState:value=>[value,()=>{}]},
    'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),Fragment:'fragment'},
    'next/navigation':{usePathname:()=>pathname},
    '@/lib/supabase/client':{createClient:()=>({auth:{stopAutoRefresh:async()=>{},onAuthStateChange:fn=>{callback=fn;return {data:{subscription:{unsubscribe:()=>{unsubscribed=true;}}}};}}})},
    '@/lib/auth/idle-session.mjs':{idleSessionId:token=>token,createIdleSession:opts=>createIdleSession({...opts,now:()=>time})},
    '@/app/login/idle-actions':{logoutInactiveSession:async()=>{logoutCalls++;return 'expired';}},
  };
  const eventTarget={addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)};
  const source=readFileSync(new URL('../../components/idle-session-boundary.tsx',import.meta.url),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports={};
  vm.runInNewContext(code,{exports,require:name=>{assert.ok(modules[name],name);return modules[name];},window:{...eventTarget,localStorage:storage,location:{replace:url=>redirects.push(url)}},document:{...eventTarget,visibilityState:'visible'},setInterval:()=>++intervals,clearInterval:()=>intervals--,setTimeout,clearTimeout});
  const root=exports.IdleSessionBoundary({children:'page'});
  return {root,effects,redirects,values,stats:()=>({intervals,unsubscribed,logoutCalls}),mount:()=>{root.type(root.props);cleanup=effects[0]?.();},unmount:()=>cleanup?.(),authenticate:id=>callback('INITIAL_SESSION',{access_token:id}),advance:ms=>{time+=ms;},check:()=>listeners.get('focus')?.()};
}

test('login and recovery never mount an idle controller for stale credentials',()=>{
  const f=fixture('/login');
  assert.equal(f.root.type,'fragment');
  assert.equal(f.root.props.children,'page');
  assert.equal(f.effects.length,0);
  assert.equal(f.stats().logoutCalls,0);
});

test('protected pages still expire at 30 minutes; cleanup prevents a stale redirect during login',async()=>{
  const f=fixture('/dashboard');f.mount();f.authenticate('old-session');
  f.advance(IDLE_TIMEOUT_MS);f.check();f.unmount();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.stats().logoutCalls,1);
  assert.equal(f.stats().intervals,0);
  assert.equal(f.stats().unsubscribed,true);
  assert.deepEqual(f.redirects,[]);
});

test('a protected reload keeps an expired session expired',async()=>{
  const f=fixture('/dashboard');f.values.set('elos:idle:v1:expired-session',JSON.stringify({lastActiveAt:0,expired:true}));
  f.mount();f.authenticate('expired-session');
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.redirects,['/login?expired=1']);f.unmount();
});
