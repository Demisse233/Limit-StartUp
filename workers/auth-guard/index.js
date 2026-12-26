import {verificationHash} from '../../functions/_lib/registration-email.js';
export default {
  async fetch(request, env) {
    const started = Date.now();
    try {
      const {key,max,windowSec,burstOnly} = await request.json();
      if (typeof key !== 'string' || key.length > 512 || !Number.isInteger(max) || max < 1 || max > 1000 || !Number.isInteger(windowSec) || windowSec < 1 || windowSec > 86400)
        return new Response(null,{status:400});
      const hash = await verificationHash(env,key);
      const limiter = burstOnly && key.startsWith('oauth:') ? env.CONFIG_BURST : env.AUTH_BURST;
      if (!(await limiter.limit({key:hash})).success) return Response.json({ok:false});
      if (burstOnly) return Response.json({ok:true});
      const now = Date.now(), windowMs = windowSec*1000;
      const bucket = Math.floor(now/windowMs)*windowMs;
      const row = await (env.PASSPORT_DB ?? env.DB).prepare(`INSERT INTO auth_rate_limits (scope_key,window_start,used,expires_at) VALUES(?,?,1,?)
        ON CONFLICT(scope_key) DO UPDATE SET window_start=excluded.window_start,
        used=CASE WHEN auth_rate_limits.window_start=excluded.window_start THEN auth_rate_limits.used+1 ELSE 1 END,
        expires_at=excluded.expires_at
        WHERE auth_rate_limits.window_start<>excluded.window_start OR auth_rate_limits.used<? RETURNING used`)
        .bind(hash,bucket,bucket+windowMs,max).first();
      console.info(JSON.stringify({module:'auth',event:'strict_limit',result:row?'allowed':'denied',durationMs:Date.now()-started}));
      return Response.json({ok:!!row});
    } catch {
      console.error(JSON.stringify({module:'auth',event:'guard',result:'unavailable',durationMs:Date.now()-started}));
      return new Response(null,{status:503});
    }
  },
  async scheduled(event,env,ctx) {
    ctx.waitUntil((async()=>{
      const started=Date.now();
      try {
        if (!env.SPONSOR_REFRESH_SECRET) throw new Error('configuration');
        const response=await fetch('https://limit-startup.pages.dev/api/limitrss/sponsors-refresh',{
          method:'POST',headers:{Authorization:'Bearer '+env.SPONSOR_REFRESH_SECRET,'User-Agent':'Mozilla/5.0 LimitRSS-Scheduler/1.0'},signal:AbortSignal.timeout(120000),
        });
        if(!response.ok) throw new Error('refresh_failed');
        console.info(JSON.stringify({module:'sponsors',event:'refresh',result:'success',durationMs:Date.now()-started}));
      }
      catch {console.error(JSON.stringify({module:'sponsors',event:'refresh',result:'failed',durationMs:Date.now()-started}));}
      try {
        const result=await (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM auth_rate_limits WHERE scope_key IN (SELECT scope_key FROM auth_rate_limits WHERE expires_at<? LIMIT 1000)').bind(Date.now()).run();
        console.info(JSON.stringify({module:'auth',event:'limit_cleanup',count:result.meta.changes,durationMs:Date.now()-started}));
      } catch {console.error(JSON.stringify({module:'auth',event:'limit_cleanup',result:'failed'}));}
    })());
  },
};
