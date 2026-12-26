import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {getPlatformProxy} from 'wrangler';
import {fixedGuard} from './fixtures/auth-guard.mjs';
import {signJwt} from '../functions/_lib/crypto.js';
import {issueAppSession} from '../functions/_lib/app-session.js';
import {onRequestDelete} from '../functions/api/auth/account.js';
import {onRequestGet as me} from '../functions/api/auth/me.js';
import {onRequestPut as prefs} from '../functions/api/prefs/index.js';
import {onRequestPut as bookmarks} from '../functions/api/bookmarks/index.js';
import {onRequestPost as activity} from '../functions/api/auth/activity.js';
import {listPlazaFeeds} from '../functions/_lib/plaza-directory.js';

test('isolated bindings retain UID, sync state and support retry after partial deletion',async t=>{
 const proxy=await getPlatformProxy({configPath:'wrangler.toml',persist:false});
 t.after(()=>proxy.dispose());
 const env={...proxy.env,JWT_SECRET:'fixture',AUTH_GUARD:fixedGuard(true)};
 assert.equal(env.DB,undefined);
 const {PASSPORT_DB:p,STARTUP_DB:s,LIMITRSS_DB:r,LIMITRSS_IAP_SANDBOX_DB:b}=env;
 for(const [db,name] of [[p,'limit-passport-db'],[s,'limit-startup-app-db'],[r,'limitrss-db'],[b,'limitrss-db']]){
  const sql=await readFile('migrations/split/'+name+'.sql','utf8');
  for(const statement of sql.replace(/--[^\n]*/g,'').split(/;(?=\s*(?:CREATE\b|INSERT\b|$))/).filter(x=>x.trim()))
   await db.prepare(statement).run();
 }
 await p.prepare("INSERT INTO users(id,nickname,created_at,updated_at) VALUES('10001','Reader',1,1)").run();
 await p.prepare("INSERT OR IGNORE INTO account_applications VALUES('limitrss','LimitRSS')").run();
 const token=await issueAppSession({id:'10001'},env);
 const web=await signJwt({sub:'10001',tv:1,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+600},env.JWT_SECRET);
 const ctx=(auth,method,body)=>({env,request:new Request('https://example.test/',{method,headers:{Authorization:'Bearer '+auth},body:JSON.stringify(body)})});
 assert.equal((await prefs(ctx(web,'PUT',{prefs:{cfg_searchEngineOrder:'[]'}}))).status,200);
 assert.equal((await bookmarks(ctx(web,'PUT',{data:{bookmarks:[]}}))).status,200);
 assert.equal((await (await me(ctx(web,'GET'))).json()).user.prefs.cfg_searchEngineOrder,'[]');
 assert.equal((await activity(ctx(token,'POST',{progress:{legacySeen:[],legacyUploads:[],legacyDaily:{},legacyPartial:{},legacySeconds:0,legacyArticles:0,legacyExperience:0,uploads:{},reading:{},days:['2026-11-27'],reads:{['a'.repeat(64)]:'2026-11-27'}}}))).status,200);
 await r.prepare("INSERT INTO plaza_feeds(id,url,title,created_at,published) VALUES('abc','rsshub://example','Feed',1,1)").run();
 await r.prepare("INSERT INTO plaza_contributions VALUES('abc','10001',1)").run();
 const directory=await (await listPlazaFeeds({env,request:new Request('https://example.test/?includeSharers=1')})).json();
 assert.equal(directory.feeds[0].sharer.nickname,'Reader');
 assert.ok(!JSON.stringify(directory).includes('10001'));
 const remove=()=>onRequestDelete(ctx(token,'DELETE',{scope:'passport'}));
 env.STARTUP_DB={prepare:()=>{throw Error('unavailable')}};
 assert.equal((await remove()).status,503);
 env.STARTUP_DB=s;
 assert.equal((await p.prepare('SELECT scope FROM deletion_jobs').first()).scope,'passport');
 assert.equal((await remove()).status,200);
 for(const [db,table] of [[p,'users'],[p,'deletion_jobs'],[r,'limitrss_account_activity'],[s,'user_bookmarks'],[s,'user_preferences']])
  assert.equal(await db.prepare('SELECT * FROM '+table).first(),null);
});
