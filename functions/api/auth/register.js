import {validateRegistrationCode,insertVerifiedAccount,verificationMessage,verificationLog,registrationLanguage} from '../../_lib/registration-email.js';
import {allocateAccountId} from '../../_lib/account-id.js';
import {isValidNickname} from '../../_lib/account-nickname.js';
// POST /api/auth/register
import { hashPassword, genSalt, normalizeEmail, isValidRegistrationPassword, signJwt } from '../../_lib/crypto.js';
import { screenEmailFormat, checkEmailDomain, emailCheckMessage } from '../../_lib/email-validation.js';


import { readJson, json, err } from '../../_lib/db.js';
import { verifyTurnstile, rateLimit, getClientIp } from '../../_lib/turnstile.js';

async function register(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });
  const ip = getClientIp(request);

  // 1) 限流: 同 IP 每小时最多 5 次注册
  const rl = await rateLimit(env, 'register:' + ip, 5, 3600);
  if (!rl.ok) return err('rate_limited', '请求过于频繁, 请稍后再试', 429, env);

  const body = await readJson(request);
  if (!body) return err('invalid_body', '请求体必须是 JSON', 400, env);
  const email = typeof body.email === 'string' ? normalizeEmail(body.email) : '';
  const password = body.password;
  const nickname = String(body.nickname || '').trim();
  const turnstileToken = body.turnstileToken || '';
  const screening = screenEmailFormat(email);
  if (!screening.ok) {
    console.log(JSON.stringify({module:'auth',event:'register_email_check',code:screening.code,reason:screening.reason,durationMs:0}));
    return err(screening.code, emailCheckMessage(screening.code, request), 400, env);
  }
  if (!isValidRegistrationPassword(password)) return err('weak_password', registrationLanguage(request)==='en'?'Use 8–16 characters, including letters and numbers.':'密码需 8–16 位，包含字母和数字。', 400, env);
  if (!isValidNickname(nickname)) return err('invalid_nickname', '昵称需 1-24 位, 不能全空白', 400, env);

  // 2) Turnstile 验证
  if (!await verifyTurnstile(turnstileToken, env, ip)) {
    return err('captcha_required', '人机验证失败, 请刷新页面重试', 403, env);
  }

  // 检查邮箱是否已注册
  const exists = await (env.PASSPORT_DB ?? env.DB).prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (exists) return err('email_already_used', '该邮箱已注册', 400, env);

  // DNS checks run only after Turnstile, before hashing or creating an account.
  const domainCheck = await checkEmailDomain(screening.domain);
  console.log(JSON.stringify({module:'auth',event:'register_email_check',code:domainCheck.code||'ok',reason:domainCheck.reason,cache:domainCheck.cache,durationMs:domainCheck.durationMs}));
  if (!domainCheck.ok) return err(domainCheck.code, emailCheckMessage(domainCheck.code, request), domainCheck.code === 'email_check_unavailable' ? 503 : 400, env);

  const verificationStarted=Date.now();
  const verification=await validateRegistrationCode(env,email,body.emailCode);
  verificationLog('registration_email_verify_result',verification.ok?'ok':verification.code,verificationStarted);
  if(!verification.ok)return err(verification.code,verificationMessage(verification.code,request),400,env);

  const id = await allocateAccountId(env);
  const salt = genSalt();
  const passwordHash = await hashPassword(password, salt);
  const now = Date.now();

  try {
    const inserted=await insertVerifiedAccount(env,verification,{id,email,salt,passwordHash,nickname},now);
    if(!inserted)return err('verification_expired',verificationMessage('verification_expired',request),400,env);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return err('email_already_used', '该邮箱已注册', 400, env);
    throw e;
  }

  // 取用户当前 token_version (V4.0.5+ 用于改密 / 登出吊销旧 token)
  const userRow = await (env.PASSPORT_DB ?? env.DB).prepare('SELECT token_version, id AS uid FROM users WHERE id = ?').bind(id).first();
  const tv = (userRow && userRow.token_version) || 1;
  const token = await signJwt({ sub: id, email, tv }, env.JWT_SECRET);
  return json({ ok: true, token, user: { id, uid: String(userRow.uid), email, nickname, avatarUrl: null } }, 200, env);
}

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  };
}

export async function onRequestPost(context){
 const started=Date.now();
 try{const response=await register(context);response.headers.set('Cache-Control','no-store');const result=await response.clone().json();console.log(JSON.stringify({module:'auth',event:'register_result',status:response.status,code:result.error||'ok',durationMs:Date.now()-started}));return response;}
 catch{console.log(JSON.stringify({module:'auth',event:'register_failed',code:'unavailable',durationMs:Date.now()-started}));return err('unavailable','Service unavailable',503,context.env);}
}
