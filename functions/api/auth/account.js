import {getAuthUser,readJson,json,err} from '../../_lib/db.js';
import {verifyPassword} from '../../_lib/crypto.js';
import {accountOperation} from '../../_lib/account-operation.js';
import {rateLimit,getClientIp} from '../../_lib/turnstile.js';
export const onRequestDelete=accountOperation('account_deleted',async ({request,env})=>{
 const passport=env.PASSPORT_DB ?? env.DB;
 const rss=env.LIMITRSS_DB ?? env.DB;
 const startup=env.STARTUP_DB ?? env.DB;
 const user=await getAuthUser(request,env,'limitrss');
 if(!user)return err('unauthorized','Sign in required',401,env);
 if(!(await rateLimit(env,'account-delete:'+getClientIp(request),5,3600)).ok)return err('rate_limited','Try again later',429,env);
 const body=await readJson(request);
 if(!['application','passport'].includes(body?.scope))return err('invalid_scope','Choose application or passport deletion',400,env);
 const row=await passport.prepare('SELECT password_salt,password_hash FROM users WHERE id=?').bind(user.id).first();
 if(!row)return err('unauthorized','Sign in required',401,env);
 if(row.password_hash) {
  if(typeof body?.password!=='string'||!await verifyPassword(body.password,row.password_salt,row.password_hash))return err('invalid_credentials','Incorrect password',401,env);
 } else if(!Number.isFinite(user.authenticatedAt)||Date.now()-user.authenticatedAt>600000) {
  return err('reauthentication_required','Sign in again with Apple or HUAWEI before deleting the account',401,env);
 }
 if(body.scope==='passport') {
  const unhandled=await passport.prepare("SELECT app_id FROM account_app_memberships WHERE user_id=? AND app_id NOT IN ('limitrss','limit-startup') LIMIT 1").bind(user.id).first();
  if(unhandled)return err('deletion_scope_unavailable','Connected app cleanup must be configured first',409,env);
 }
 const full=body.scope==='passport';
 // Record intent before the first product write. Retries repeat idempotent
 // cleanup. Keep credentials available until every product has acknowledged.
 if(env.PASSPORT_DB){
  const job=await passport.prepare('INSERT OR IGNORE INTO deletion_jobs(user_id,scope,created_at) VALUES(?,?,?)')
   .bind(user.id,body.scope,Date.now()).run();
  if(!job.meta.changes){
   const pending=await passport.prepare('SELECT scope FROM deletion_jobs WHERE user_id=?').bind(user.id).first();
   if(pending?.scope!==body.scope)return err('deletion_pending','Retry the pending deletion',409,env);
  }
 }
 const batches=new Map();
 function add(db,sql){
  if(!batches.has(db))batches.set(db,[]);
  batches.get(db).push(db.prepare(sql).bind(user.id));
 }
 add(rss,"UPDATE plaza_contributions SET user_id='' WHERE user_id=?");
 add(rss,'DELETE FROM plaza_usage_archive WHERE user_id=?');
 add(rss,'DELETE FROM plaza_share_audit WHERE actor_id=?');
 if(env.LIMITRSS_DB || await rss.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='limitrss_account_activity'").first())
  add(rss,'DELETE FROM limitrss_account_activity WHERE user_id=?');
 if(full){
  if(env.LIMITRSS_DB || await rss.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='plaza_admin_audit'").first())
   add(rss,'DELETE FROM plaza_admin_audit WHERE actor_id=?');
  if(env.LIMITRSS_DB){
   for(const store of [rss,env.LIMITRSS_IAP_SANDBOX_DB].filter(Boolean)){
    add(store,'UPDATE limitrss_member_accounts SET user_id=NULL WHERE user_id=?');
    add(store,'UPDATE limitrss_member_purchases SET user_id=NULL WHERE user_id=?');
   }
   add(startup,'DELETE FROM user_preferences WHERE user_id=?');
  }
  add(startup,'DELETE FROM user_bookmarks WHERE user_id=?');
  add(passport,'DELETE FROM app_sessions WHERE user_id=?');
  add(passport,'DELETE FROM account_app_memberships WHERE user_id=?');
  add(passport,'DELETE FROM users WHERE id=?');
 }else{
  add(passport,"DELETE FROM app_sessions WHERE user_id=? AND client_id='limitrss'");
  add(passport,"DELETE FROM account_app_memberships WHERE user_id=? AND app_id='limitrss'");
 }
 if(env.PASSPORT_DB)add(passport,'DELETE FROM deletion_jobs WHERE user_id=?');
 for(const [db,statements] of batches)await db.batch(statements);
 return json({ok:true},200,env);
});
