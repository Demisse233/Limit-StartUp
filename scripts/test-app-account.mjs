import {attachAuthGuard,fixedGuard} from './fixtures/auth-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {isValidNickname} from '../functions/_lib/account-nickname.js';
import {tokenHash} from '../functions/_lib/app-session.js';
for(const name of ['null',' NULL ','ＮＵＬＬ','undefined','用户已注销','已注销用户','Deleted User','n u l l','user\u200b'])test(`reserved nickname ${JSON.stringify(name)}`,()=>assert.equal(isValidNickname(name),false));
for(const name of ['阅读者','Alice','正常昵称 123'])test(`valid nickname ${name}`,()=>assert.equal(isValidNickname(name),true));
test('session storage uses a stable SHA-256 digest instead of raw credentials',async()=>{
 const token='lr_app_'+'a'.repeat(64);const hash=await tokenHash(token);
 assert.match(hash,/^[a-f0-9]{64}$/);assert.notEqual(hash,token);assert.equal(await tokenHash(token),hash);assert.notEqual(await tokenHash(token+'b'),hash);
});
import {onRequestDelete as removeAccount} from '../functions/api/auth/account.js';
import {genSalt,hashPassword} from '../functions/_lib/crypto.js';
test('account deletion verifies password, atomically unlinks private data and keeps published feeds',async()=>{
 const salt=genSalt(),password='TestPassword123',hash=await hashPassword(password,salt);let batches=[];
 const DB={prepare(sql){return {sql,bind(...values){this.values=values;return this;},async first(){if(sql.includes('SELECT u.id'))return {id:'user',email:'user@example.com',client_id:'limitrss'};if(sql.includes('sqlite_master')||sql.includes('SELECT app_id'))return null;if(sql.includes('password_salt'))return {password_salt:salt,password_hash:hash};throw Error('unexpected query');}};},async batch(statements){batches.push(statements);return statements.map(()=>({success:true}));}};
 const request=value=>new Request('https://example.com/api/auth/account',{method:'DELETE',headers:{Authorization:'Bearer lr_app_'+'a'.repeat(64),'Content-Type':'application/json'},body:JSON.stringify({password:value,scope:'passport'})});
 assert.equal((await removeAccount({request:request('wrong'),env:{DB,AUTH_GUARD:fixedGuard(true)}})).status,401);assert.equal(batches.length,0);
 assert.equal((await removeAccount({request:request(password),env:{DB,AUTH_GUARD:fixedGuard(true)}})).status,200);assert.equal(batches.length,1);
 const sql=batches[0].map(s=>s.sql).join('\n');
 assert.match(sql,/DELETE FROM users/);assert.match(sql,/DELETE FROM app_sessions/);assert.match(sql,/DELETE FROM user_bookmarks/);assert.match(sql,/UPDATE plaza_contributions SET user_id=''/);assert.doesNotMatch(sql,/DELETE FROM plaza_feeds/);
 for(const statement of batches[0])assert.deepEqual(statement.values,['user']);
});
import {getPlatformProxy} from 'wrangler';
import {readFile} from 'node:fs/promises';
import {SCHEMA_SQL,getAuthUser} from '../functions/_lib/db.js';
import {schema} from '../functions/_lib/plaza.js';
import {issueAppSession} from '../functions/_lib/app-session.js';
import {onRequestGet as listFeeds} from '../functions/api/limitrss/plaza/index.js';
for(const scope of ['passport','application'])test(`actual D1 deletion scope ${scope} preserves the correct boundaries`,async()=>{
 const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});
 try{
  const DB=proxy.env.DB;
  const migration=await readFile(new URL('../migrations/20261029-app-sessions.sql',import.meta.url),'utf8');
  for(const sql of (SCHEMA_SQL+schema+migration).replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(sql).run();
  const salt=genSalt(),password='TestPassword123',hash=await hashPassword(password,salt);
  await DB.prepare('INSERT INTO users(id,email,nickname,password_salt,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,0,0)').bind('user','reader@example.com','Reader',salt,hash).run();
  const env={DB,JWT_SECRET:'local-test-only'};await attachAuthGuard(env);const token=await issueAppSession({id:'user'},env);
  const probe=new Request('https://site/api/bookmarks',{headers:{Authorization:'Bearer '+token}});
  assert.equal(await getAuthUser(probe,env),null);
  assert.equal((await getAuthUser(probe,env,'limitrss')).clientId,'limitrss');
  assert.equal(await getAuthUser(probe,env,'limit-startup'),null);
  await DB.prepare("INSERT INTO plaza_feeds(id,url,title,category,created_at,next_check,status,published) VALUES('feed','rsshub://test/route','Feed','technology',0,0,'unknown',1)").run();
  await DB.prepare("INSERT INTO plaza_contributions(feed_id,user_id,created_at) VALUES('feed','user',0)").run();
  await DB.prepare("INSERT INTO user_bookmarks(user_id,data_json,updated_at) VALUES('user','{}',0)").run();
  await DB.prepare("INSERT INTO account_app_memberships(user_id,app_id,created_at) VALUES('user','limit-startup',0)").run();
  await DB.prepare("INSERT INTO app_sessions(token_hash,user_id,client_id,token_version,created_at) VALUES('other-app','user','limit-startup',1,0)").run();
  const request=new Request('https://site/api/auth/account' ,{method:'DELETE',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({password,scope})});
  assert.equal((await removeAccount({request,env})).status,200);
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM users').first()).n,scope==='passport'?0:1);
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM app_sessions').first()).n,scope==='passport'?0:1);
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM plaza_feeds').first()).n,1);
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM user_bookmarks').first()).n,scope==='passport'?0:1);
  assert.equal(await getAuthUser(new Request('https://site',{headers:{Authorization:'Bearer '+token}}),env),null);
  const response=await listFeeds({request:new Request('https://site/api/limitrss/plaza'),env});
  const data=await response.json();
  const serialized=JSON.stringify(data);assert.match(serialized,/用户已注销/);assert.match(serialized,/"deleted":true/);assert.doesNotMatch(serialized,/reader@example.com/);
 }finally{await proxy.dispose();}
});
import {onRequestPost as nativeLogin} from '../functions/api/auth/app-login.js';
test('native password-only login issues an application-scoped session and still rejects invalid passwords',async()=>{
 const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});
 try{
  const DB=proxy.env.DB;const migration=await readFile(new URL('../migrations/20261029-app-sessions.sql',import.meta.url),'utf8');
  for(const sql of (SCHEMA_SQL+migration).replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(sql).run();
  const salt=genSalt(),password='TestPassword123',hash=await hashPassword(password,salt);
  await DB.prepare('INSERT INTO users(id,email,nickname,password_salt,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,0,0)').bind('user','reader@example.com','Reader',salt,hash).run();
  const env={DB,JWT_SECRET:'local-test-only'};await attachAuthGuard(env);
  const request=password=>new Request('https://site/api/auth/app-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'reader@example.com',password})});
  assert.equal((await nativeLogin({request:request('wrong'),env})).status,401);
  const response=await nativeLogin({request:request(password),env});assert.equal(response.status,200);
  const result=await response.json();assert.match(result.token,/^lr_app_[a-f0-9]{64}$/);assert.equal(result.user.id,'user');
  assert.equal((await DB.prepare('SELECT client_id FROM app_sessions').first()).client_id,'limitrss');
  const limited={DB,AUTH_GUARD:fixedGuard(false)};
  assert.equal((await nativeLogin({request:request(password),env:limited})).status,429);
 }finally{await proxy.dispose();}
});
