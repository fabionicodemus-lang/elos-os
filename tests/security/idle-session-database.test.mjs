import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const userA = '10000000-0000-4000-8000-000000000001', userB = '10000000-0000-4000-8000-000000000002';
const sessionA = '20000000-0000-4000-8000-000000000001', sessionB = '20000000-0000-4000-8000-000000000002';
const migration = readFileSync(new URL('../../supabase/migrations/20261130141238_server_session_activity.sql', import.meta.url), 'utf8');
const q = value => "'" + JSON.stringify(value).replaceAll("'", "''") + "'";
async function setup() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid references auth.users,not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    insert into auth.users values('${userA}'),('${userB}');
    insert into auth.sessions values('${sessionA}','${userA}',null),('${sessionB}','${userB}',null);`);
  await db.exec(migration);
  return db;
}
async function call(db, { user = userA, session = sessionA, activity = false, role = 'authenticated' } = {}) {
  await db.exec(`reset role; set request.jwt.claims=${q({ sub: user, session_id: session })}; set role ${role};`);
  try { return (await db.query(`select public.sync_app_session_activity(${activity}) as result`)).rows[0].result; }
  finally { await db.exec('reset role'); }
}
async function age(db, minutes, session = sessionA) {
  await db.exec(`update app_session_private.activity set last_active_at=clock_timestamp()-interval '${minutes} minutes' where session_id='${session}';`);
}

test('server deadline, session isolation and privileges execute against the real migration', async t => {
  const db = await setup();
  try {
    await t.test('first contact initializes once; polls and reloads preserve the stored deadline', async () => {
      assert.equal((await call(db)).status, 'active'); await age(db, 28);
      const before = (await db.query('select last_active_at from app_session_private.activity')).rows[0].last_active_at;
      const state = await call(db); assert.ok(state.remaining_ms <= 120000 && state.remaining_ms > 119000);
      assert.deepEqual((await db.query('select last_active_at from app_session_private.activity')).rows[0].last_active_at, before);
    });
    await t.test('activity in one tab is visible to another and long processing renews only active sessions', async () => {
      assert.equal((await call(db, { activity: true })).remaining_ms, 1800000);
      for (let i = 0; i < 4; i++) { await age(db, 20); assert.equal((await call(db, { activity: true })).status, 'active'); }
      assert.ok((await call(db)).remaining_ms > 1799000);
    });
    await t.test('client cannot read or rewrite timestamps, or call as anon/service_role', async () => {
      await assert.rejects(call(db, { role: 'anon' }), /permission denied/);
      await assert.rejects(call(db, { role: 'service_role' }), /permission denied/);
      await db.exec('set role authenticated');
      await assert.rejects(db.query('select * from app_session_private.activity'), /permission denied/);
      await assert.rejects(db.exec('update app_session_private.activity set last_active_at=now()'), /permission denied/);
      await db.exec('reset role');
    });
    await t.test('another user cannot operate on a session ID that is not theirs', async () => {
      assert.equal((await call(db, { user: userB })).reason, 'revoked');
      assert.equal((await call(db, { user: userB, session: sessionB })).status, 'active');
      assert.equal((await db.query('select count(*)::int as n from app_session_private.activity')).rows[0].n, 2);
    });
    await t.test('30 minutes really idle expires before touch; subsequent clicks never revive it', async () => {
      await age(db, 30); assert.equal((await call(db, { activity: true })).reason, 'idle');
      assert.equal((await call(db, { activity: true })).status, 'expired');
      assert.equal((await call(db, { user: userB, session: sessionB })).status, 'active');
    });
    await t.test('new login has an independent deadline; revoked sessions cannot recreate activity', async () => {
      const fresh = '20000000-0000-4000-8000-000000000003';
      await db.exec(`insert into auth.sessions values('${fresh}','${userA}',null)`);
      assert.equal((await call(db, { session: fresh })).status, 'active');
      await db.exec(`delete from auth.sessions where id='${fresh}'`);
      assert.equal((await call(db, { session: fresh, activity: true })).reason, 'revoked');
      assert.equal((await db.query(`select count(*)::int as n from app_session_private.activity where session_id='${fresh}'`)).rows[0].n, 0);
    });
    await t.test('Auth absolute lifetime and missing claims remain enforced', async () => {
      await db.exec(`update auth.sessions set not_after=now()-interval '1 second' where id='${sessionB}'`);
      assert.equal((await call(db, { user: userB, session: sessionB, activity: true })).reason, 'revoked');
      await assert.rejects(call(db, { user: null, session: null }), /Sessão autenticada obrigatória/);
    });
  } finally { await db.close(); }
});
