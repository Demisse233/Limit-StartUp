import {readSmallJson} from '../../_lib/plaza.js';
// Native clients have a password-only login. Web login and registration keep
// their existing Turnstile checks; no header can disable those checks.
import {normalizeEmail,isValidEmail,verifyPassword} from '../../_lib/crypto.js';
import {json,err} from '../../_lib/db.js';
import {rateLimit,getClientIp} from '../../_lib/turnstile.js';
import {issueAppSession,tokenHash} from '../../_lib/app-session.js';
import {accountOperation} from '../../_lib/account-operation.js';
export const onRequestPost=accountOperation('native_login',async ({request,env})=>{
 const ip=await rateLimit(env,'native-login:ip:'+getClientIp(request),10,3600);
 if(!ip.ok)return err('rate_limited','Try again later',429,env);
 if(Number(request.headers.get('content-length'))>4096)return err('invalid_body','Invalid request',400,env);
 const body=await readSmallJson(request);if(!body)return err('invalid_body','Invalid request',400,env);
 const email=normalizeEmail(body?.email),password=body?.password;
 if(!isValidEmail(email)||email.length>254||typeof password!=='string'||!password||password.length>128)return err('invalid_credentials','Incorrect email or password',401,env);
 const identity=await tokenHash('native-login:account:'+email);
 if(!(await rateLimit(env,identity,10,900)).ok)return err('rate_limited','Try again later',429,env);
 const user=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT id,email,password_salt,password_hash,nickname,avatar_b64,id AS uid FROM users WHERE email=?').bind(email).first();
 // Run the same password derivation for missing users to reduce account enumeration.
 const valid=await verifyPassword(password,user?.password_salt??'0'.repeat(32),user?.password_hash??'0'.repeat(64));
 if(!user||!valid)return err('invalid_credentials','Incorrect email or password',401,env);
 await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(Date.now(),user.id).run();
 return json({ok:true,token:await issueAppSession(user,env),user:{id:user.id,uid:String(user.uid),email:user.email,nickname:user.nickname,avatarUrl:user.avatar_b64?'/api/avatar':null}},200,env);
});
