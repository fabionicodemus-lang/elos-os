import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const migration=name=>readFileSync(new URL(`../../supabase/migrations/${name}`,import.meta.url),'utf8');
const uid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const logo='iVBORw0KGgoAAAA';
test('additive branding migration keeps membership isolation and permits only authorized updates',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;`);
  await db.exec(migration('20260722_0001_multitenancy.sql').replace('create extension if not exists pgcrypto;',''));
  await db.exec(`insert into auth.users(id,email) values('${uid(1)}','admin@example.com'),('${uid(2)}','reader@example.com'),('${uid(3)}','other@example.com');insert into companies(id,name,slug,created_by) values('${uid(10)}','A','a','${uid(1)}'),('${uid(20)}','B','b','${uid(3)}');insert into roles(id,company_id,key,name) values('${uid(11)}','${uid(10)}','admin','Admin'),('${uid(12)}','${uid(10)}','viewer','Viewer'),('${uid(21)}','${uid(20)}','admin','Admin');insert into role_permissions(role_id,permission_key) values('${uid(11)}','admin.company.manage'),('${uid(11)}','projects.manage'),('${uid(21)}','admin.company.manage'),('${uid(21)}','projects.manage');insert into company_memberships(company_id,user_id,role_id) values('${uid(10)}','${uid(1)}','${uid(11)}'),('${uid(10)}','${uid(2)}','${uid(12)}'),('${uid(20)}','${uid(3)}','${uid(21)}');insert into projects(id,company_id,name,created_by) values('${uid(100)}','${uid(10)}','A1','${uid(1)}'),('${uid(101)}','${uid(10)}','A2','${uid(1)}'),('${uid(200)}','${uid(20)}','B1','${uid(3)}');`);
  const sql=migration('20261203004417_report_branding_profiles.sql');await db.exec(sql);await db.exec(sql);
  await db.exec(`set request.jwt.claim.sub='${uid(1)}';set role authenticated;`);
  assert.equal((await db.query('update companies set report_logo_png=$1,legal_name=$2 where id=$3 returning id',[logo,'Construtora A Ltda',uid(10)])).rows.length,1);
  assert.equal((await db.query('update projects set report_logo_png=$1 where id=$2 returning id',[logo,uid(100)])).rows.length,1);
  assert.equal((await db.query('update companies set report_logo_png=$1 where id=$2 returning id',[logo,uid(20)])).rows.length,0);
  assert.equal((await db.query('update projects set report_logo_png=$1 where id=$2 returning id',[logo,uid(200)])).rows.length,0);
  await assert.rejects(db.query('update companies set report_logo_png=$1 where id=$2',['https://example.com/evil.svg',uid(10)]),/check constraint/);
  assert.deepEqual((await db.query('select name,report_logo_png from projects order by name')).rows,[{name:'A1',report_logo_png:logo},{name:'A2',report_logo_png:null}]);
  await db.exec(`reset role;set request.jwt.claim.sub='${uid(2)}';set role authenticated;`);
  assert.equal((await db.query('select report_logo_png from companies')).rows[0].report_logo_png,logo);
  assert.equal((await db.query('update companies set report_logo_png=null returning id')).rows.length,0);
  assert.equal((await db.query('update projects set report_logo_png=null returning id')).rows.length,0);
  await db.exec('reset role;set role anon');await assert.rejects(db.query('select report_logo_png from companies'),/permission denied/);
 }finally{await db.close();}
});
