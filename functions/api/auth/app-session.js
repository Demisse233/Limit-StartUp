import {rateLimit} from '../../_lib/turnstile.js';
import {getAuthUser,json,err} from '../../_lib/db.js';
import {issueAppSession,tokenHash} from '../../_lib/app-session.js';
import {accountOperation} from '../../_lib/account-operation.js';
export const onRequestPost=accountOperation('app_session_created',async ({request,env})=>{
 const user=await getAuthUser(request,env,'limitrss');
 if(!user||user.appSession)return err('unauthorized','Sign in required',401,env);
 if(!(await rateLimit(env,'app-session:'+user.id,20,3600)).ok)return err('rate_limited','Try again later',429,env);
 return json({token:await issueAppSession(user,env)},200,env);
});
export const onRequestDelete=accountOperation('app_session_revoked',async ({request,env})=>{
 const user=await getAuthUser(request,env,'limitrss');
 if(!user||!user.appSession)return err('unauthorized','Sign in required',401,env);
 await (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM app_sessions WHERE token_hash=?').bind(await tokenHash(request.headers.get('authorization').slice(7))).run();
 return json({ok:true},200,env);
});
