import {getAuthUser,readJson,json,err} from '../../_lib/db.js';
import {verifyPassword} from '../../_lib/crypto.js';
import {accountOperation} from '../../_lib/account-operation.js';
import {rateLimit,getClientIp} from '../../_lib/turnstile.js';
export const onRequestDelete=accountOperation('account_deleted',async ({request,env})=>{
 const user=await getAuthUser(request,env,'limitrss');
 if(!user)return err('unauthorized','Sign in required',401,env);
 if(!(await rateLimit(env,'account-delete:'+getClientIp(request),5,3600)).ok)return err('rate_limited','Try again later',429,env);
 const body=await readJson(request);
 if(!['application','passport'].includes(body?.scope))return err('invalid_scope','Choose application or passport deletion',400,env);
 const row=await env.DB.prepare('SELECT password_salt,password_hash FROM users WHERE id=?').bind(user.id).first();
 if(!row)return err('unauthorized','Sign in required',401,env);
 if(row.password_hash) {
  if(typeof body?.password!=='string'||!await verifyPassword(body.password,row.password_salt,row.password_hash))return err('invalid_credentials','Incorrect password',401,env);
 } else if(!Number.isFinite(user.authenticatedAt)||Date.now()-user.authenticatedAt>600000) {
  return err('reauthentication_required','Sign in again with Apple or HUAWEI before deleting the account',401,env);
 }
 if(body.scope==='passport') {
  const unhandled=await env.DB.prepare("SELECT app_id FROM account_app_memberships WHERE user_id=? AND app_id NOT IN ('limitrss','limit-startup') LIMIT 1").bind(user.id).first();
  if(unhandled)return err('deletion_scope_unavailable','Connected app cleanup must be configured first',409,env);
 }
 const adminAudit=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='plaza_admin_audit'").first();
 // Retain feeds, but remove every link back to the deleted user's identifier.
 // Empty contribution owner is a tombstone, not a remaining user record.
 const statements=[
  env.DB.prepare("UPDATE plaza_contributions SET user_id='' WHERE user_id=?").bind(user.id),
  env.DB.prepare('DELETE FROM plaza_usage_archive WHERE user_id=?').bind(user.id),
  env.DB.prepare('DELETE FROM plaza_share_audit WHERE actor_id=?').bind(user.id)
 ];
 if(body.scope==='application') {
  const activityTable=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='limitrss_account_activity'").first();
  if(activityTable)statements.push(env.DB.prepare('DELETE FROM limitrss_account_activity WHERE user_id=?').bind(user.id));
  statements.push(env.DB.prepare("DELETE FROM app_sessions WHERE user_id=? AND client_id='limitrss'").bind(user.id));
  statements.push(env.DB.prepare("DELETE FROM account_app_memberships WHERE user_id=? AND app_id='limitrss'").bind(user.id));
 } else {
  statements.push(env.DB.prepare('DELETE FROM app_sessions WHERE user_id=?').bind(user.id));
  statements.push(env.DB.prepare('DELETE FROM account_app_memberships WHERE user_id=?').bind(user.id));
  statements.push(env.DB.prepare('DELETE FROM user_bookmarks WHERE user_id=?').bind(user.id));
  if(adminAudit)statements.push(env.DB.prepare('DELETE FROM plaza_admin_audit WHERE actor_id=?').bind(user.id));
  statements.push(env.DB.prepare('DELETE FROM users WHERE id=?').bind(user.id));
 }
 await env.DB.batch(statements);
 return json({ok:true},200,env);
});
