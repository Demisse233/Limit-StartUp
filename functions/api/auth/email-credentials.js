import {getAuthUser,json,err} from '../../_lib/db.js';
import {readSmallJson} from '../../_lib/plaza.js';
import {accountOperation} from '../../_lib/account-operation.js';
import {rateLimit,getClientIp} from '../../_lib/turnstile.js';
import {normalizeEmail,isValidPassword,verifyPassword,hashPassword,genSalt} from '../../_lib/crypto.js';
import {screenEmailFormat,checkEmailDomain,emailCheckMessage} from '../../_lib/email-validation.js';
import {resendConfigured,verificationHash,claimChallenge,rollbackChallenge,reserveEmailBudget,sendRegistrationEmail,registrationLanguage,verificationMessage,validateRegistrationCode} from '../../_lib/registration-email.js';
function fail(request,env,code,zh,en,status=400){return err(code,registrationLanguage(request)==='en'?en:zh,status,env);}
export const onRequestGet=accountOperation('passport_email_status',async({request,env})=>{
 const user=await getAuthUser(request,env,'limitrss');if(!user)return fail(request,env,'unauthorized','请先登录。','Sign in first.',401);
 const row=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT email,(password_hash IS NOT NULL) AS has_password FROM users WHERE id=?').bind(user.id).first();
 const verified=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT email FROM passport_email_verifications WHERE user_id=?').bind(user.id).first();
 return json({ok:true,email:row.email,hasPassword:!!row.has_password,emailVerified:!!row.email&&row.email===verified?.email},200,env);
});
export const onRequestPost=accountOperation('passport_email_credentials',async({request,env})=>{
 const user=await getAuthUser(request,env,'limitrss');if(!user)return fail(request,env,'unauthorized','请先登录。','Sign in first.',401);
 if(!(await rateLimit(env,'email-credentials:'+user.id,15,900)).ok)return fail(request,env,'rate_limited','操作过于频繁。','Too many requests.',429);
 const body=await readSmallJson(request);if(!body||!['send','complete'].includes(body.action)||typeof body.email!=='string')return fail(request,env,'invalid_body','请求无效。','Invalid request.');
 const email=normalizeEmail(body.email),screen=screenEmailFormat(email);if(!screen.ok)return err(screen.code,emailCheckMessage(screen.code,request),400,env);
 const account=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT email,password_salt,password_hash,token_version FROM users WHERE id=?').bind(user.id).first();
 if(!account)return fail(request,env,'unauthorized','请重新登录。','Sign in again.',401);
 const changing=body.intent==='change';
 if(changing&&(!account.email||account.email===email))return fail(request,env,'invalid_email','请输入不同的新邮箱。','Enter a different email address.');
 // This flow adds an email/password; changing an existing address is a separate
 // recovery flow. Never replace an existing login identity from a stale session.
 if(!changing&&account.email&&account.email!==email)return fail(request,env,'email_change_not_supported','请使用当前绑定邮箱。','Use your currently linked email address.');
 if(account.password_hash){
  if(typeof body.currentPassword!=='string'||body.currentPassword.length>128||!await verifyPassword(body.currentPassword,account.password_salt,account.password_hash))return fail(request,env,'invalid_credentials','当前密码不正确。','Incorrect current password.',401);
 }else if(!Number.isFinite(user.authenticatedAt)||Date.now()-user.authenticatedAt>600000)return fail(request,env,'reauthentication_required','请重新用苹果或华为账号登录后再绑定邮箱。','Sign in again with Apple or HUAWEI before linking an email.',401);
 const owner=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT id FROM users WHERE email=? AND id<>?').bind(email,user.id).first();
 if(owner)return fail(request,env,'email_already_used','此登录身份已注册其他通行证账号。请先登录并注销对应的通行证账号，再回到当前账号绑定。','This sign-in identity is registered to another passport. Sign in to and delete that passport first, then return here to link it.',409);
 // Separate the challenge from registration, other users and old sessions.
 const scoped={...env,JWT_SECRET:await verificationHash(env,`${changing?'passport-email-change':'passport-email'}:${user.id}:${account.token_version}`)};
 if(body.action==='send'){
  if(!resendConfigured(env))return err('email_service_unavailable',verificationMessage('email_service_unavailable',request),503,env);
  const domain=await checkEmailDomain(screen.domain);if(!domain.ok)return err(domain.code,emailCheckMessage(domain.code,request),400,env);
  const challenge=await claimChallenge(scoped,email);if(!challenge.ok)return err('verification_cooldown',verificationMessage('verification_cooldown',request),429,env);
  let active=false;
  try{
   const configured=Number(env.REGISTRATION_EMAIL_DAILY_LIMIT??90);const daily=Number.isInteger(configured)&&configured>0&&configured<=10000?configured:90;
   // Shared Resend budget with registration, not a separate daily allowance.
   for(const [scope,max,ms] of [['ip:'+getClientIp(request),10,3600000],['email:'+email,5,3600000],['global',daily,86400000]]){
    if(!(await reserveEmailBudget(env,scope,max,ms)).ok)return err('rate_limited',verificationMessage('rate_limited',request),429,env);
   }
   const result=await sendRegistrationEmail(env,email,challenge,registrationLanguage(request),'account_email');if(!result.ok)return err(result.code,verificationMessage(result.code,request),503,env);
   const stored=await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE registration_email_challenges SET sent=1 WHERE email_key=? AND challenge_id=? AND sent=0').bind(challenge.key,challenge.id).run();if(stored.meta.changes!==1)throw Error('challenge_changed');active=true;
   return json({ok:true,expiresIn:600,retryAfter:60},200,env);
  }finally{if(!active)await rollbackChallenge(scoped,challenge);}
 }
 if((!changing||!account.password_hash)&&(typeof body.newPassword!=='string'||!isValidPassword(body.newPassword)))return fail(request,env,'weak_password','密码需 8–16 位，包含字母和数字。','Use 8–16 characters including letters and numbers.');
 const challenge=await validateRegistrationCode(scoped,email,body.code);if(!challenge.ok)return err(challenge.code,verificationMessage(challenge.code,request),400,env);
 const salt=changing&&account.password_hash?account.password_salt:genSalt(),hash=changing&&account.password_hash?account.password_hash:await hashPassword(body.newPassword,salt),now=Date.now();
 const predicate='email_key=? AND challenge_id=? AND code_hash=? AND sent=1 AND attempts<=5 AND expires_at>?';
 // Atomically consume only if the account still has the credential version
 // authenticated above. A replay or concurrent password change cannot win.
 const results=await (env.PASSPORT_DB ?? env.DB).batch([
  (env.PASSPORT_DB ?? env.DB).prepare(`UPDATE users SET email=?,password_salt=?,password_hash=?,token_version=token_version+1,updated_at=? WHERE id=? AND token_version=? AND EXISTS(SELECT 1 FROM registration_email_challenges WHERE ${predicate})`).bind(email,salt,hash,now,user.id,account.token_version,challenge.key,challenge.id,challenge.digest,now),
  (env.PASSPORT_DB ?? env.DB).prepare(`UPDATE registration_email_challenges SET sent=2 WHERE ${predicate} AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=? AND token_version=? AND email=?)`).bind(challenge.key,challenge.id,challenge.digest,now,user.id,hash,account.token_version+1,email),
  (env.PASSPORT_DB ?? env.DB).prepare('INSERT INTO passport_email_verifications(user_id,email,verified_at) SELECT id,email,? FROM users WHERE id=? AND password_hash=? AND token_version=? AND email=? ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,verified_at=excluded.verified_at').bind(now,user.id,hash,account.token_version+1,email)
 ]);
 if(results[0].meta.changes!==1)return fail(request,env,'verification_expired','验证码已失效，请重新获取。','The code is no longer valid. Request a new one.');
 return json({ok:true,requiresSignIn:true},200,env);
});
