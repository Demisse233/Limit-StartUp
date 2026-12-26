import {normalizeEmail} from '../../_lib/crypto.js';
import {readJson,json,err} from '../../_lib/db.js';
import {screenEmailFormat,checkEmailDomain,emailCheckMessage} from '../../_lib/email-validation.js';
import {verifyTurnstile,getClientIp} from '../../_lib/turnstile.js';
import {resendConfigured,claimChallenge,rollbackChallenge,reserveEmailBudget,sendRegistrationEmail,registrationLanguage,verificationMessage,verificationLog} from '../../_lib/registration-email.js';

async function send(context) {
  const {request,env}=context;
  const body=await readJson(request);
  if(!body||typeof body.email!=='string')return err('invalid_email',emailCheckMessage('invalid_email',request),400,env);
  const email=normalizeEmail(body.email),screen=screenEmailFormat(email);
  if(!screen.ok)return err(screen.code,emailCheckMessage(screen.code,request),400,env);
  if(!await verifyTurnstile(body.turnstileToken,env,getClientIp(request)))return err('captcha_required',verificationMessage('captcha_required',request),403,env);
  if(!resendConfigured(env)) {
    verificationLog('registration_email_configuration','email_service_unavailable',Date.now(),{
      hasSender:!!env.RESEND_FROM,hasApiKey:!!env.RESEND_API_KEY,hasJwtSecret:!!env.JWT_SECRET,
    });
    return err('email_service_unavailable',verificationMessage('email_service_unavailable',request),503,env);
  }
  if(await (env.PASSPORT_DB ?? env.DB).prepare('SELECT id FROM users WHERE email=?').bind(email).first())return err('email_already_used',registrationLanguage(request)==='en'?'This email is already registered. Sign in instead.':'该邮箱已注册，请使用已有账号登录。',400,env);
  const domain=await checkEmailDomain(screen.domain);
  if(!domain.ok)return err(domain.code,emailCheckMessage(domain.code,request),domain.code==='email_check_unavailable'?503:400,env);
  const now=Date.now(),claimed=await claimChallenge(env,email,now);
  if(!claimed.ok) {
    const response=err('verification_cooldown',verificationMessage('verification_cooldown',request),429,env);
    response.headers.set('Retry-After',String(claimed.retryAfter));return response;
  }
  let active=false;
  try {
    const configured=Number(env.REGISTRATION_EMAIL_DAILY_LIMIT ?? 90);
    const daily=Number.isInteger(configured)&&configured>=1&&configured<=10000?configured:90;
    for(const [scope,limit,windowMs,code] of [
      ['ip:'+getClientIp(request),10,3600000,'rate_limited'],
      ['email:'+email,5,3600000,'rate_limited'],
      ['global',daily,86400000,'email_quota_exceeded'],
    ]) {
      const budget=await reserveEmailBudget(env,scope,limit,windowMs,now);
      if(!budget.ok) {
        const response=err(code,verificationMessage(code,request),429,env);
        response.headers.set('Retry-After',String(budget.retryAfter));return response;
      }
    }
    const delivery=await sendRegistrationEmail(env,email,claimed,registrationLanguage(request));
    if(!delivery.ok)return err(delivery.code,verificationMessage(delivery.code,request),503,env);
    const stored=await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE registration_email_challenges SET sent=1 WHERE email_key=? AND challenge_id=? AND sent=0').bind(claimed.key,claimed.id).run();
    if(stored.meta.changes!==1)throw new Error('challenge_changed');
    active=true;
    // Bound cleanup work; no scheduled job or per-request full-table scan.
    const cleanup=(env.PASSPORT_DB ?? env.DB).batch([
      (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM registration_email_challenges WHERE email_key IN (SELECT email_key FROM registration_email_challenges WHERE expires_at<? LIMIT 100)').bind(now-86400000),
      (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM registration_email_budgets WHERE scope_key IN (SELECT scope_key FROM registration_email_budgets WHERE window_start<? LIMIT 100)').bind(now-86400000),
    ]);
    const cleanupResult=cleanup.catch(()=>verificationLog('registration_email_cleanup','unavailable',now));
    if(context.waitUntil)context.waitUntil(cleanupResult);else await cleanupResult;
    return json({ok:true,retryAfter:60,expiresIn:600},200,env);
  } finally {if(!active)await rollbackChallenge(env,claimed);}
}
export async function onRequestPost(context) {
  const started=Date.now();
  try {
    const response=await send(context);response.headers.set('Cache-Control','no-store');
    const result=await response.clone().json();
    verificationLog('registration_email_send_result',result.error||'ok',started,{status:response.status});
    return response;
  } catch {
    verificationLog('registration_email_send_result','email_service_unavailable',started,{status:503});
    const response=err('email_service_unavailable',verificationMessage('email_service_unavailable',context.request),503,context.env);
    response.headers.set('Cache-Control','no-store');return response;
  }
}
export function onRequestOptions({env}) {
  return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':env.ALLOWED_ORIGIN||'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization, Accept-Language'}});
}
