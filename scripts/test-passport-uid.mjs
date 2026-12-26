import {attachAuthGuard} from './fixtures/auth-guard.mjs';
import {issueCode} from './fixtures/registration-code.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {getPlatformProxy} from 'wrangler';
import {SCHEMA_SQL,getAuthUser} from '../functions/_lib/db.js';
import {allocateAccountId} from '../functions/_lib/account-id.js';
import {genSalt,hashPassword,signJwt} from '../functions/_lib/crypto.js';
import {issueAppSession} from '../functions/_lib/app-session.js';
import {onRequestGet as me} from '../functions/api/auth/me.js';
import {onRequestPost as register} from '../functions/api/auth/register.js';
const split=s=>s.replace(/--[^\n]*/g,'').split(/;(?=\s*(?:CREATE\b|PRAGMA\b|INSERT\b|UPDATE\b|DELETE\b|DROP\b|$))/).filter(s=>s.trim());
const prepare=await readFile('migrations/20261029-passport-id-preparation.sql','utf8');
const migration=await readFile('migrations/20261029-passport-numeric-ids.sql','utf8');
const schema=split(await readFile('scripts/fixtures/passport-legacy-schema.sql','utf8'));
async function fixture(fn){const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});try{const DB=proxy.env.DB;for(const sql of schema)await DB.prepare(sql).run();await DB.prepare("INSERT INTO account_applications(id,name) VALUES('limitrss','LimitRSS')").run();await fn(DB);}finally{await proxy.dispose();}}
async function user(DB,id,email){const salt=genSalt();await DB.prepare('INSERT INTO users(id,email,password_salt,password_hash,nickname,created_at,updated_at) VALUES(?,?,?,?,?,0,0)').bind(id,email,salt,await hashPassword('TestPassword123',salt),'Reader').run();}
test('UID equals the canonical ID; owner is 10001; references and old sessions survive atomic rekey',()=>fixture(async DB=>{
 await user(DB,'owner-uuid','eric_demisse@163.com');await user(DB,'other-uuid','reader@example.com');
 await DB.prepare("INSERT INTO user_bookmarks(user_id,data_json,updated_at) VALUES('owner-uuid','{}',0)").run();
 await DB.prepare("INSERT INTO plaza_contributions(feed_id,user_id,created_at) VALUES('feed','owner-uuid',0)").run();
 await DB.prepare("INSERT INTO plaza_usage_archive(feed_id,user_id,deleted_at) VALUES('feed','owner-uuid',0)").run();
 await DB.prepare("INSERT INTO plaza_share_audit(id,feed_id,actor_id,created_at) VALUES('audit','feed','owner-uuid',0)").run();
 await DB.prepare("INSERT INTO plaza_admin_audit(id,feed_id,actor_id,action,before_json,after_json,created_at) VALUES('admin','feed','owner-uuid','test','{}','{}',0)").run();
 const env={DB,JWT_SECRET:'uid-test-secret'};await attachAuthGuard(env);
 const oldJwt=await signJwt({sub:'owner-uuid',email:'eric_demisse@163.com',tv:1},env.JWT_SECRET);
 const nativeToken=await issueAppSession({id:'owner-uuid'},env);
 await DB.batch(split(prepare).map(sql=>DB.prepare(sql)));
 // Registration arriving between preparation and rekey must not take the owner's reserved ID.
 const earlyId=await allocateAccountId(env);assert.equal(earlyId,'10002');await user(DB,earlyId,'early@example.com');
 await DB.batch(split(migration).map(sql=>DB.prepare(sql)));
 assert.equal((await DB.prepare("SELECT id FROM users WHERE email='eric_demisse@163.com'").first()).id,'10001');
 assert.equal((await DB.prepare("SELECT id FROM users WHERE email='reader@example.com'").first()).id,'10003');
 for(const [table,column] of [['user_bookmarks','user_id'],['plaza_contributions','user_id'],['plaza_usage_archive','user_id'],['plaza_share_audit','actor_id'],['plaza_admin_audit','actor_id'],['account_app_memberships','user_id'],['app_sessions','user_id']])assert.equal((await DB.prepare(`SELECT ${column} AS id FROM ${table}`).first()).id,'10001',table);
 for(const token of [oldJwt,nativeToken]){
  const request=new Request('https://site/api/auth/me',{headers:{Authorization:'Bearer '+token}});
  assert.equal((await getAuthUser(request,env,'limitrss')).id,'10001');
  const profile=await(await me({request,env})).json();assert.equal(profile.user.id,'10001');assert.equal(profile.user.uid,profile.user.id);
 }
 const allocated=await Promise.all(Array.from({length:10},()=>allocateAccountId(env)));
 assert.equal(new Set(allocated).size,10);assert.ok(allocated.every(id=>Number(id)>10003));
 await DB.batch(split(migration).map(sql=>DB.prepare(sql)));
 assert.equal((await DB.prepare("SELECT id FROM users WHERE email='eric_demisse@163.com'").first()).id,'10001');
 await assert.rejects(DB.prepare("UPDATE users SET id='88888' WHERE id='10001'").run(),/account_id_immutable/);
 await assert.rejects(user(DB,'another-uuid','invalid@example.com'),/numeric_account_id_required/);
 const high=Number((await DB.prepare('SELECT last_id FROM account_id_sequence').first()).last_id);
 await DB.prepare("DELETE FROM users WHERE id='10003'").run();
 assert.equal(Number(await allocateAccountId(env)),high+1);
 await assert.rejects(DB.prepare('UPDATE account_id_sequence SET last_id=10000 WHERE singleton=1').run(),/account_id_counter_cannot_decrease/);
 assert.equal((await DB.prepare('PRAGMA foreign_key_check').all()).results.length,0);
}));
test('missing owner aborts and rolls back the rekey',()=>fixture(async DB=>{
 await user(DB,'other-uuid','other@example.com');
 await assert.rejects(DB.batch(split(migration).map(sql=>DB.prepare(sql))),/CHECK/);
 assert.equal((await DB.prepare('SELECT id FROM users').first()).id,'other-uuid');
}));
test('registration allocates the ID and exposes exactly the same UID',async t=>{
 const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});try{
 const DB=proxy.env.DB;for(const sql of SCHEMA_SQL.replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(sql).run();
 t.mock.method(globalThis,'fetch',async url=>String(url).includes('siteverify')?Response.json({success:true}):Response.json({Status:0,Answer:[{type:15,data:'10 mx.registration.test.'}]}));
 const registerEnv={DB,JWT_SECRET:'uid-register-test'};await attachAuthGuard(registerEnv);
 for(const [email,id]of [['eric_demisse@163.com','10001'],['next@registration.test','10002']]){
  await issueCode({DB,JWT_SECRET:'uid-register-test'},email);
  const response=await register({env:registerEnv,request:new Request('https://site/api/auth/register',{method:'POST',body:JSON.stringify({email,emailCode:'123456',password:'TestPassword123',nickname:'Reader',turnstileToken:'test-token',id:'1',uid:'99999'})})});
  assert.equal(response.status,200);const result=await response.json();assert.equal(result.user.id,id);assert.equal(result.user.uid,id);
 }
 }finally{await proxy.dispose();}
});
