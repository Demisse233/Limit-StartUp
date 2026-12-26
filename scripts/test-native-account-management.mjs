import {attachAuthGuard} from './fixtures/auth-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {getPlatformProxy} from 'wrangler';
import {SCHEMA_SQL,getAuthUser} from '../functions/_lib/db.js';
import {schema} from '../functions/_lib/plaza.js';
import {genSalt,hashPassword,signJwt} from '../functions/_lib/crypto.js';
import {issueAppSession} from '../functions/_lib/app-session.js';
import {onRequestPut as nickname} from '../functions/api/auth/nickname.js';
import {onRequestPost as avatar,onRequestGet as getAvatar,onRequestDelete as removeAvatar} from '../functions/api/avatar/index.js';
import {onRequestPost as reset} from '../functions/api/auth/reset.js';
import {onRequestGet as me} from '../functions/api/auth/me.js';
import {onRequestPost as upload} from '../functions/api/limitrss/plaza/index.js';
import {listMyShares,deleteMyShare} from '../functions/_lib/plaza-my-shares.js';

test('native account management shares web identity, verifies passwords and counts only original contributions',async()=>{
 const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});
 try {
 const DB=proxy.env.DB,env={DB,JWT_SECRET:'local-tests-only'};
  await attachAuthGuard(env);
 const migration=await readFile(new URL('../migrations/20261029-app-sessions.sql',import.meta.url),'utf8');
 for(const sql of (SCHEMA_SQL+schema+migration).replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(sql).run();
 const salt=genSalt(),hash=await hashPassword('TestPassword123',salt);
 for(const id of ['10001','10003'])await DB.prepare('INSERT INTO users(id,email,nickname,password_salt,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,0,0)').bind(id,id+'@example.com','Reader',salt,hash).run();
 const token=await issueAppSession({id:'10003'},env),other=await issueAppSession({id:'10001'},env);
 const ctx=(path,method='GET',body,auth=token)=>({env,request:new Request('https://site'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})});
 assert.equal((await nickname(ctx('/api/auth/nickname','PUT',{nickname:'NULL'}))).status,400);
 assert.equal((await nickname(ctx('/api/auth/nickname','PUT',{nickname:'New Name'}))).status,200);
 assert.equal((await DB.prepare("SELECT nickname FROM users WHERE id='10003'").first()).nickname,'New Name');
 assert.equal((await (await me(ctx('/api/auth/me'))).json()).user.plazaContributor,false);
 const pic='data:image/png;base64,iVBORw0KGgo=';
 assert.equal((await avatar(ctx('/api/avatar','POST',{dataUrl:pic}))).status,200);
 assert.equal((await getAvatar(ctx('/api/avatar'))).status,200);
 assert.equal((await getAvatar(ctx('/api/avatar?token='+token,'GET',null,''))).status,401);
 assert.equal((await removeAvatar(ctx('/api/avatar','DELETE'))).status,200);
 assert.equal((await getAvatar(ctx('/api/avatar'))).status,404);
 const feed={url:'rsshub://test/native',title:'Native test'};
 assert.equal((await (await upload(ctx('/api/limitrss/plaza','POST',{feeds:[feed]},other))).json()).results[0].status,'created');
 assert.equal((await (await upload(ctx('/api/limitrss/plaza','POST',{feeds:[feed]}))).json()).results[0].status,'duplicate');
 assert.equal((await (await me(ctx('/api/auth/me'))).json()).user.plazaContributor,false);
 assert.equal((await (await listMyShares(ctx('/api/limitrss/my-shares'))).json()).total,0);
 await upload(ctx('/api/limitrss/plaza','POST',{feeds:[{...feed,url:'rsshub://test/native-new'}]}));
 assert.equal((await (await me(ctx('/api/auth/me'))).json()).user.plazaContributor,true);
 const list=await (await listMyShares(ctx('/api/limitrss/my-shares'))).json();assert.equal(list.total,1);
 const entry=list.feeds[0];
 assert.equal((await deleteMyShare({...ctx('/api/limitrss/my-shares/'+entry.id,'DELETE',{revision:0},other),params:{id:entry.id}})).status,404);
 assert.equal((await deleteMyShare({...ctx('/api/limitrss/my-shares/'+entry.id,'DELETE',{revision:0}),params:{id:entry.id}})).status,200);
 // Native clients request ten records; web clients retain the twenty-record default.
 for(let n=0;n<23;n++){
  const id=n.toString(16).padStart(32,'0');
  await DB.prepare('INSERT INTO plaza_feeds(id,url,title,category,status,published,created_at) VALUES(?,?,?,?,?,?,?)').bind(id,'https://example.com/feed/'+n,'Batch '+n,'other','unknown',1,n).run();
  await DB.prepare('INSERT INTO plaza_contributions(feed_id,user_id,created_at) VALUES(?,?,?)').bind(id,'10003',n).run();
 }
 const batches=[];
 for(let page=1;page<=3;page++){
  const batch=await (await listMyShares(ctx('/api/limitrss/my-shares?pageSize=10&page='+page))).json();
  assert.equal(batch.pageSize,10);assert.equal(batch.total,23);assert.equal(batch.feeds.length,page===3?3:10);batches.push(...batch.feeds);
 }
 assert.equal(new Set(batches.map(f=>f.id)).size,23);
 assert.equal((await (await listMyShares(ctx('/api/limitrss/my-shares'))).json()).feeds.length,20);
 assert.equal((await (await listMyShares(ctx('/api/limitrss/my-shares?pageSize=999'))).json()).pageSize,20);
 // Other app capabilities cannot use the new native permissions.
 await DB.prepare("INSERT INTO account_app_memberships(user_id,app_id,created_at) VALUES('10003','limit-startup',0)").run();
 await DB.prepare("UPDATE app_sessions SET client_id='limit-startup' WHERE user_id='10003'").run();
 assert.equal((await nickname(ctx('/api/auth/nickname','PUT',{nickname:'Blocked'}))).status,401);
 await DB.prepare("UPDATE app_sessions SET client_id='limitrss' WHERE user_id='10003'").run();
 assert.equal((await reset(ctx('/api/auth/reset','POST',{oldPassword:'wrong',newPassword:'NewPassword123'}))).status,401);
 const web=await signJwt({sub:'10003',tv:1},env.JWT_SECRET);
 assert.equal((await reset(ctx('/api/auth/reset','POST',{oldPassword:'TestPassword123',newPassword:'NewPassword123'},web))).status,403);
 assert.equal((await reset(ctx('/api/auth/reset','POST',{oldPassword:'TestPassword123',newPassword:'NewPassword123'}))).status,200);
 assert.equal(await getAuthUser(ctx('/api/auth/me').request,env,'limitrss'),null);
 assert.equal(await getAuthUser(ctx('/api/auth/me','GET',null,web).request,env),null);
 } finally {await proxy.dispose();}
});
