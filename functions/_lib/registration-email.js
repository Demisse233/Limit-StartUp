// Email ownership verification. Store keyed hashes only; never log addresses,
// codes, CAPTCHA tokens, passwords, Resend response bodies or API keys.
export const CODE_TTL_MS = 10 * 60 * 1000;
export const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

export const verificationCopy = {
  zh: {
    verification_required: '请先获取并填写 6 位邮箱验证码。',
    verification_invalid: '验证码不正确，请检查后重试。',
    verification_expired: '验证码已过期或不可用，请重新获取。',
    verification_attempts_exceeded: '验证码错误次数过多，请重新获取。',
    verification_cooldown: '验证码发送过于频繁，请等待倒计时结束。',
    email_quota_exceeded: '验证邮件发送额度已用尽，请稍后再试。',
    email_service_unavailable: '验证邮件暂时无法发送，请稍后重试。',
    code_sent: '验证码已发送，10 分钟内有效。请检查收件箱和垃圾邮件。',
    send_code: '发送验证码', sending_code: '正在发送…', verification_label: '邮箱验证码',
    resend_code: '重新发送', code_hint: '请输入 6 位验证码', rate_limited: '操作过于频繁，请稍后再试。',
    network: '网络连接失败，请重试。', invalid_email: '请输入有效的邮箱地址。',
    captcha_required: '请先完成人机验证。',
  },
  en: {
    verification_required: 'Request and enter the 6-digit email verification code.',
    verification_invalid: 'The verification code is incorrect. Check it and try again.',
    verification_expired: 'The verification code has expired or is unavailable. Request a new one.',
    verification_attempts_exceeded: 'Too many incorrect attempts. Request a new verification code.',
    verification_cooldown: 'Please wait for the countdown before requesting another code.',
    email_quota_exceeded: 'The verification email quota has been reached. Please try again later.',
    email_service_unavailable: 'Verification email is temporarily unavailable. Please try again later.',
    code_sent: 'Code sent. It expires in 10 minutes. Check your inbox and spam folder.',
    send_code: 'Send code', sending_code: 'Sending…', verification_label: 'Email verification code',
    resend_code: 'Resend code', code_hint: 'Enter the 6-digit code', rate_limited: 'Too many requests. Please try again later.',
    network: 'Connection failed. Please try again.', invalid_email: 'Enter a valid email address.',
    captcha_required: 'Complete the verification first.',
  },
};
export function registrationLanguage(request) {
  return /^en\b/i.test(request.headers.get('Accept-Language') || '') ? 'en' : 'zh';
}
export function verificationMessage(code, request) {
  return verificationCopy[registrationLanguage(request)][code] || verificationCopy[registrationLanguage(request)].email_service_unavailable;
}
export function verificationLog(event, code, started, extra = {}) {
  console.log(JSON.stringify({module:'auth', event, code, durationMs:Date.now()-started, ...extra}));
}
const hex = bytes => Array.from(new Uint8Array(bytes), x=>x.toString(16).padStart(2,'0')).join('');
export async function verificationHash(env, value) {
  if (!env.JWT_SECRET) throw new Error('verification_configuration');
  const key = await crypto.subtle.importKey('raw',new TextEncoder().encode(env.JWT_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return hex(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('limit-register-v1:'+value)));
}
export async function emailKey(env,email) { return verificationHash(env, 'email:'+email); }
export function generateCode() {
  // Rejection sampling avoids modulo bias.
  const value = new Uint32Array(1);
  do { crypto.getRandomValues(value); } while(value[0] >= 4294000000);
  return String(value[0] % 1000000).padStart(6,'0');
}
export function resendConfigured(env) {
  return typeof env.RESEND_API_KEY==='string' && env.RESEND_API_KEY.startsWith('re_') &&
    typeof env.RESEND_FROM==='string' && env.RESEND_FROM.length <= 254 &&
    !/[\r\n]/.test(env.RESEND_FROM) && /^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+$/.test(env.RESEND_FROM) && !!env.JWT_SECRET;
}

// D1 writes are atomic across isolates, unlike a KV get/increment/put limiter.
export async function reserveEmailBudget(env,scope,limit,windowMs,now=Date.now()) {
  const bucket = Math.floor(now/windowMs)*windowMs;
  const key = await verificationHash(env, 'budget:'+scope);
  const row = await (env.PASSPORT_DB ?? env.DB).prepare(`INSERT INTO registration_email_budgets(scope_key,window_start,used) VALUES(?,?,1)
    ON CONFLICT(scope_key) DO UPDATE SET window_start=excluded.window_start,
    used=CASE WHEN registration_email_budgets.window_start=excluded.window_start THEN registration_email_budgets.used+1 ELSE 1 END
    WHERE registration_email_budgets.window_start<>excluded.window_start OR registration_email_budgets.used<? RETURNING used`)
    .bind(key,bucket,limit).first();
  return {ok:!!row,retryAfter:Math.max(1,Math.ceil((bucket+windowMs-now)/1000))};
}

export async function claimChallenge(env,email,now=Date.now()) {
  const key = await emailKey(env,email);
  const previous = await (env.PASSPORT_DB ?? env.DB).prepare('SELECT * FROM registration_email_challenges WHERE email_key=?').bind(key).first();
  const id = crypto.randomUUID(), code = generateCode();
  const digest = await verificationHash(env, `${key}:${id}:${code}`);
  const row = await (env.PASSPORT_DB ?? env.DB).prepare(`INSERT INTO registration_email_challenges
    (email_key,challenge_id,code_hash,created_at,expires_at,next_send_at,attempts,sent) VALUES(?,?,?,?,?,?,0,0)
    ON CONFLICT(email_key) DO UPDATE SET challenge_id=excluded.challenge_id,code_hash=excluded.code_hash,
    created_at=excluded.created_at,expires_at=excluded.expires_at,next_send_at=excluded.next_send_at,attempts=0,sent=0
    WHERE registration_email_challenges.next_send_at<=? AND registration_email_challenges.challenge_id=?
    AND registration_email_challenges.attempts=? AND registration_email_challenges.sent=? RETURNING challenge_id`)
    .bind(key,id,digest,now,now+CODE_TTL_MS,now+RESEND_COOLDOWN_MS,now,previous?.challenge_id||'',previous?.attempts??0,previous?.sent??0).first();
  if (!row) return {ok:false,retryAfter:Math.max(1,Math.ceil(((previous?.next_send_at||now+RESEND_COOLDOWN_MS)-now)/1000))};
  return {ok:true,key,id,code,digest,previous};
}
export async function rollbackChallenge(env,challenge) {
  const old=challenge.previous;
  if(old) {
    await (env.PASSPORT_DB ?? env.DB).prepare(`UPDATE registration_email_challenges SET challenge_id=?,code_hash=?,created_at=?,expires_at=?,next_send_at=?,attempts=?,sent=? WHERE email_key=? AND challenge_id=?`)
      .bind(old.challenge_id,old.code_hash,old.created_at,old.expires_at,old.next_send_at,old.attempts,old.sent,challenge.key,challenge.id).run();
  } else {
    await (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM registration_email_challenges WHERE email_key=? AND challenge_id=?').bind(challenge.key,challenge.id).run();
  }
}

export async function sendRegistrationEmail(env,email,challenge,language,purpose='registration') {
  const started=Date.now();
  const english=language==='en';
  const payload={from:`Limit <${env.RESEND_FROM}>`,to:[email],
    subject:english?'Your Limit account verification code':'Limit 账号邮箱验证码',
    text:english?`Your Limit registration code is ${challenge.code}. It expires in 10 minutes. If you did not request this, ignore this email.`:
      `你的 Limit 账号注册验证码是 ${challenge.code}，10 分钟内有效。如非本人操作，请忽略此邮件。`,
    html:`<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:32px"><h2>${english?'Verify your Limit account':'验证你的 Limit 账号'}</h2><p>${english?'Your registration verification code:':'你的注册验证码：'}</p><p style="font-size:32px;letter-spacing:8px;font-weight:600">${challenge.code}</p><p>${english?'Expires in 10 minutes. Do not share this code.':'10 分钟内有效，请勿向他人泄露。'}</p><p>${english?'If you did not request this, ignore this email.':'如非本人操作，请忽略此邮件。'}</p></div>`};
  const templateId=english?env.RESEND_VERIFY_TEMPLATE_EN:env.RESEND_VERIFY_TEMPLATE_ZH;
  if(templateId){
    delete payload.html;
    delete payload.text;
    payload.template={id:templateId,variables:{CODE:challenge.code}};
  }
  if(purpose==='account_email') {
    payload.subject=english?'Verify your Limit passport email':'验证你的 Limit 通行证邮箱';
    payload.text=english?`Your email binding code is ${challenge.code}. It expires in 10 minutes. Do not share it.`:`你的邮箱绑定验证码是 ${challenge.code}，10 分钟内有效，请勿向他人泄露。`;
    payload.html=`<div><h2>${english?'Verify your passport email':'验证你的通行证邮箱'}</h2><p>${challenge.code}</p><p>${english?'Expires in 10 minutes. Do not share this code.':'10 分钟内有效，请勿向他人泄露。'}</p></div>`;
  }
  const abort=new AbortController();
  let timer;
  try {
    const task=(async()=>{
      const response=await fetch('https://api.resend.com/emails',{method:'POST',signal:abort.signal,
        headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':`limit-register/${challenge.id}`},body:JSON.stringify(payload)});
      const data=await response.json();
      if(response.ok && typeof data?.id==='string')return {ok:true};
      const quota=['daily_quota_exceeded','monthly_quota_exceeded'].includes(data?.name);
      return {ok:false,code:quota?'email_quota_exceeded':'email_service_unavailable',status:response.status};
    })();
    const timeout=new Promise(resolve=>{timer=setTimeout(()=>{abort.abort();resolve({ok:false,code:'email_service_unavailable'});},8000);});
    const result=await Promise.race([task,timeout]);
    verificationLog('registration_email_delivery',result.ok?'ok':result.code,started,{...(result.status?{providerStatus:result.status}:{})});
    return result;
  } catch {
    verificationLog('registration_email_delivery','email_service_unavailable',started);
    return {ok:false,code:'email_service_unavailable'};
  } finally {clearTimeout(timer);}
}

export async function validateRegistrationCode(env,email,code,now=Date.now()) {
  if(typeof code!=='string'||!/^\d{6}$/.test(code))return {ok:false,code:'verification_required'};
  const key=await emailKey(env,email);
  const row=await (env.PASSPORT_DB ?? env.DB).prepare(`UPDATE registration_email_challenges SET attempts=attempts+1
    WHERE email_key=? AND sent=1 AND expires_at>? AND attempts<? RETURNING *`).bind(key,now,MAX_ATTEMPTS).first();
  if(!row) {
    const current=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT attempts,expires_at,sent FROM registration_email_challenges WHERE email_key=?').bind(key).first();
    return {ok:false,code:current?.attempts>=MAX_ATTEMPTS && current?.sent===1 && current.expires_at>now?'verification_attempts_exceeded':'verification_expired'};
  }
  const digest=await verificationHash(env,`${key}:${row.challenge_id}:${code}`);
  let diff=0;for(let i=0;i<digest.length;i++)diff|=digest.charCodeAt(i)^row.code_hash.charCodeAt(i);
  if(diff)return {ok:false,code:row.attempts>=MAX_ATTEMPTS?'verification_attempts_exceeded':'verification_invalid'};
  return {ok:true,key,id:row.challenge_id,digest};
}

export async function insertVerifiedAccount(env,challenge,user,now=Date.now()) {
  const predicate='email_key=? AND challenge_id=? AND code_hash=? AND sent=1 AND attempts<=5 AND expires_at>?';
  const params=[challenge.key,challenge.id,challenge.digest,now];
  const results=await (env.PASSPORT_DB ?? env.DB).batch([
    (env.PASSPORT_DB ?? env.DB).prepare(`INSERT INTO users (id,email,password_salt,password_hash,nickname,created_at,updated_at,last_login_at)
      SELECT ?,?,?,?,?,?,?,? FROM registration_email_challenges WHERE ${predicate}`)
      .bind(user.id,user.email,user.salt,user.passwordHash,user.nickname,now,now,now,...params),
    (env.PASSPORT_DB ?? env.DB).prepare(`UPDATE registration_email_challenges SET sent=2 WHERE ${predicate} AND EXISTS(SELECT 1 FROM users WHERE id=?)`)
      .bind(...params,user.id),
  ]);
  return results[0].meta.changes===1;
}
