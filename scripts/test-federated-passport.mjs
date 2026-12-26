import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {getPlatformProxy} from 'wrangler';
import {SCHEMA_SQL,getAuthUser} from '../functions/_lib/db.js';
import {resolvePassport} from '../functions/api/auth/federated.js';
import {verifyPassword,genSalt,hashPassword} from '../functions/_lib/crypto.js';
import {issueAppSession} from '../functions/_lib/app-session.js';
const identity={provider:'apple',namespace:'related',subject:'OriginalCase'};
async function fixture(fn){
 const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});
 try{
  const DB=proxy.env.DB;
  const schema=SCHEMA_SQL.replace(/(email TEXT UNIQUE|password_salt TEXT|password_hash TEXT) NOT NULL/g,'$1');
  const extras=await readFile(new URL('../migrations/20261029-app-sessions.sql',import.meta.url),'utf8')+await readFile(new URL('../migrations/20261119-passport-identities.sql',import.meta.url),'utf8');
  for(const sql of (schema+'\n'+extras).replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(sql).run();
  await fn({DB});
 }finally{await proxy.dispose();}
}
test('unlinked login requires explicit registration; no account silently created',()=>fixture(async env=>{
 await assert.rejects(resolvePassport(env,identity),/account_registration_required/);
 assert.equal((await env.DB.prepare('SELECT COUNT(*) n FROM users').first()).n,0);
}));
test('external registration creates a real UID without fabricated credentials; repeated login preserves it',()=>fixture(async env=>{
 const user=await resolvePassport(env,identity,{createAccount:true,nickname:'Reader'});
 assert.equal(user.id,'10001');assert.equal(user.email,null);
 const row=await env.DB.prepare('SELECT password_salt,password_hash FROM users WHERE id=?').bind(user.id).first();assert.deepEqual(row,{password_salt:null,password_hash:null});
 assert.equal((await resolvePassport(env,identity)).id,user.id);
 const token=await issueAppSession(user,env);
 const auth=await getAuthUser(new Request('https://site',{headers:{Authorization:'Bearer '+token}}),env,'limitrss');assert.equal(auth.id,user.id);
}));
test('simultaneous first sign-ins converge to one UID without orphan accounts',()=>fixture(async env=>{
 const users=await Promise.all([resolvePassport(env,identity,{createAccount:true,nickname:'First'}),resolvePassport(env,identity,{createAccount:true,nickname:'Second'})]);
 assert.equal(users[0].id,users[1].id);
 assert.equal((await env.DB.prepare('SELECT COUNT(*) n FROM users').first()).n,1);
 assert.equal((await env.DB.prepare('SELECT COUNT(*) n FROM passport_identities').first()).n,1);
}));
test('binding to an old mailbox account reuses UID and never matches email heuristically',()=>fixture(async env=>{
 await env.DB.prepare("INSERT INTO users(id,email,password_salt,password_hash,nickname,created_at,updated_at) VALUES('10001','old@example.com','salt','hash','Old',1,1)").run();
 await env.DB.prepare("INSERT INTO passport_identities VALUES('apple','related','OriginalCase','10001',1)").run();
 const user=await resolvePassport(env,identity,{createAccount:true,nickname:'New'});assert.equal(user.id,'10001');assert.equal(user.nickname,'Old');
 await assert.rejects(resolvePassport(env,{...identity,subject:'originalcase'}),/account_registration_required/);
}));

test('external-only passwords reject safely while old password verification survives',async()=>{
 assert.equal(await verifyPassword('anything',null,null),false);
 const salt=genSalt(),hash=await hashPassword('OldPassword123',salt);
 assert.equal(await verifyPassword('OldPassword123',salt,hash),true);
 assert.equal(await verifyPassword('WrongPassword123',salt,hash),false);
});
