import {attachAuthGuard} from './fixtures/auth-guard.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {getPlatformProxy} from 'wrangler';
import {SCHEMA_SQL} from '../functions/_lib/db.js';
import {issueAppSession,appSessionUser} from '../functions/_lib/app-session.js';
import {verifyPassword} from '../functions/_lib/crypto.js';
import {onRequestPost as update} from '../functions/api/auth/email-credentials.js';
import {validateRegistrationCode} from '../functions/_lib/registration-email.js';
async function fixture(t,fn){const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});try{
 const DB=proxy.env.DB;let schema=SCHEMA_SQL.replace(/(email TEXT UNIQUE|password_salt TEXT|password_hash TEXT) NOT NULL/g,'$1');
 for(const file of ['20261029-app-sessions.sql','20261120-passport-email-verifications.sql'])schema+='\n'+await readFile(new URL('../migrations/'+file,import.meta.url),'utf8');
 for(const sql of schema.replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(sql).run();
 const env={DB,JWT_SECRET:'local-email-test-secret',RESEND_API_KEY:'re_test',RESEND_FROM:'sender@example.com'};await attachAuthGuard(env);const mails=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{if(String(url).includes('dns-query'))return Response.json({Status:0,Answer:[{type:15,data:'10 mx.example.com.'}]});assert.equal(String(url),'https://api.resend.com/emails');mails.push(JSON.parse(options.body));return Response.json({id:'mock'});});
 for(const id of ['10001','10002'])await DB.prepare('INSERT INTO users(id,nickname,created_at,updated_at) VALUES(?,?,1,1)').bind(id,'Reader').run();
 const token=await issueAppSession({id:'10001'},env),other=await issueAppSession({id:'10002'},env);
 const post=async(body,auth=token)=>{const response=await update({env,request:new Request('https://site/api/auth/email-credentials',{method:'POST',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json','Accept-Language':'en'},body:JSON.stringify(body)})});return {status:response.status,data:await response.json()};};
 await fn({DB,env,post,mails,token,other});
}finally{await proxy.dispose();}}
test('binding email and setting password preserve UID, verify mailbox and revoke old sessions',t=>fixture(t,async({DB,env,post,mails,token})=>{
 assert.equal((await post({action:'send',email:'reader@example.com'})).status,200);assert.equal(mails.length,1);assert.match(mails[0].subject,/passport/);
 const code=mails[0].text.match(/\b\d{6}\b/)[0];
 assert.equal((await validateRegistrationCode(env,'reader@example.com',code)).ok,false);
 const result=await post({action:'complete',email:'reader@example.com',code,newPassword:'SecurePass123'});assert.equal(result.status,200);assert.equal(result.data.requiresSignIn,true);
 const user=await DB.prepare("SELECT * FROM users WHERE id='10001'").first();assert.equal(user.email,'reader@example.com');assert.equal(await verifyPassword('SecurePass123',user.password_salt,user.password_hash),true);
 assert.equal(await appSessionUser(token,env),null);
 assert.equal((await DB.prepare("SELECT email FROM passport_email_verifications WHERE user_id='10001'").first()).email,'reader@example.com');
 assert.equal((await post({action:'complete',email:'reader@example.com',code,newPassword:'OtherPass123'})).status,401);
}));
test('other passport cannot consume the binding code, and a used email is never reassigned',t=>fixture(t,async({DB,post,mails,other})=>{
 await post({action:'send',email:'reader@example.com'});const code=mails[0].text.match(/\b\d{6}\b/)[0];
 assert.equal((await post({action:'complete',email:'reader@example.com',code,newPassword:'SecurePass123'},other)).status,400);
 await DB.prepare("UPDATE users SET email='taken@example.com' WHERE id='10002'").run();
 assert.equal((await post({action:'send',email:'taken@example.com'})).status,409);
 assert.equal((await DB.prepare("SELECT email FROM users WHERE id='10001'").first()).email,null);
 assert.equal(mails.length,1);
}));
test('email change verifies new mailbox, preserves password and UID, separates binding codes and revokes sessions',t=>fixture(t,async({DB,env,post,mails,token})=>{
 const {genSalt,hashPassword}=await import('../functions/_lib/crypto.js');const salt=genSalt(),hash=await hashPassword('SecretPass123',salt);await DB.prepare("UPDATE users SET email='old@example.com',password_salt=?,password_hash=? WHERE id='10001'").bind(salt,hash).run();
 assert.equal((await post({action:'send',intent:'change',email:'new@example.com',currentPassword:'wrong'})).status,401);
 assert.equal((await post({action:'send',intent:'change',email:'new@example.com',currentPassword:'SecretPass123'})).status,200);const code=mails.at(-1).text.match(/\b\d{6}\b/)[0];
 assert.equal((await post({action:'complete',email:'new@example.com',code,currentPassword:'SecretPass123',newPassword:'OtherPass123'})).status,400);
 const result=await post({action:'complete',intent:'change',email:'new@example.com',code,currentPassword:'SecretPass123'});assert.equal(result.status,200);const row=await DB.prepare("SELECT * FROM users WHERE id='10001'").first();assert.equal(row.email,'new@example.com');assert.equal(row.password_hash,hash);assert.equal(row.password_salt,salt);assert.equal(row.id,'10001');assert.equal(await appSessionUser(token,env),null);
}));
