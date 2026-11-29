import {emailKey,verificationHash,CODE_TTL_MS,RESEND_COOLDOWN_MS} from '../../functions/_lib/registration-email.js';
// Test-only fixture. Production can activate a challenge only after delivery.
export async function issueCode(env,email,code='123456',now=Date.now()) {
 const key=await emailKey(env,email.trim().toLowerCase()),id=crypto.randomUUID();
 const hash=await verificationHash(env,`${key}:${id}:${code}`);
 await env.DB.prepare(`INSERT OR REPLACE INTO registration_email_challenges
 (email_key,challenge_id,code_hash,created_at,expires_at,next_send_at,attempts,sent) VALUES(?,?,?,?,?,?,0,1)`)
 .bind(key,id,hash,now,now+CODE_TTL_MS,now+RESEND_COOLDOWN_MS).run();
 return code;
}
