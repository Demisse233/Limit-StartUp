// Cloudflare Turnstile 验证 + KV 限流
// 部署时需要:
//   - 环境变量 TURNSTILE_SECRET (Cloudflare 后台设置)
//   - KV namespace binding "RL" (wrangler kv namespace create RL)
// 默认值 (本地开发) 为 Cloudflare 官方 test key, 永远通过

const TEST_SECRET = '1x0000000000000000000000000000000AA';

export async function verifyTurnstile(token, env, remoteIp) {
  const secret = env.TURNSTILE_SECRET || TEST_SECRET;
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (remoteIp) body.set('remoteip', remoteIp);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: body
    });
    const j = await r.json();
    return j.success === true;
  } catch (e) {
    console.warn('[turnstile] verify failed', e);
    return false;
  }
}

// KV 限流: 同 key 在 windowSec 秒内允许 max 次
export async function rateLimit(env, key, max, windowSec) {
  const started = Date.now();
  // Public configuration/session creation need burst protection, not durable counters.
  const burstOnly = key.startsWith('oauth:') || key.startsWith('app-session:');
  try {
    if (!env.AUTH_GUARD) throw new Error('guard_unavailable');
    const response = await env.AUTH_GUARD.fetch('https://guard/check', {
      method: 'POST', body: JSON.stringify({key, max, windowSec, burstOnly}),
    });
    if (!response.ok) throw new Error('guard_unavailable');
    const result = await response.json();
    console.info(JSON.stringify({module:'auth',event:'rate_limit',result:result.ok?'allowed':'denied',durationMs:Date.now()-started}));
    return result;
  } catch {
    // Fail closed: missing bindings must never silently disable protection.
    console.error(JSON.stringify({module:'auth',event:'rate_limit',result:'unavailable',durationMs:Date.now()-started}));
    return {ok:false, unavailable:true};
  }
}

export function getClientIp(request) {
  return request.headers.get('cf-connecting-ip') || '0.0.0.0';
}
