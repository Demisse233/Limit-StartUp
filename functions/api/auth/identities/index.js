import {getAuthUser,json,err} from '../../../_lib/db.js';
import {verifyPassword} from '../../../_lib/crypto.js';
import {accountOperation} from '../../../_lib/account-operation.js';
import {rateLimit,getClientIp} from '../../../_lib/turnstile.js';
import {identityConfig,identityHash,verifyIdentityToken,bindIdentity,IdentityFailure} from '../../../_lib/passport-identity.js';
const copy={
 identity_not_configured:['此登录方式尚未配置。','This sign-in method is not configured.'],
 identity_provider_invalid:['不支持此登录方式。','Unsupported sign-in method.'],
 identity_token_invalid:['授权凭据无效，请重新授权。','Invalid authorization. Please authorize again.'],
 identity_already_linked:["此登录身份已注册其他通行证账号。请先登录并注销对应的通行证账号，再回到当前账号绑定。", "This sign-in identity is registered to another passport. Sign in to and delete that passport first, then return here to link it."],
 identity_challenge_invalid:['授权请求已过期或已使用，请重试。','The authorization request expired or was already used. Try again.'],
 identity_provider_unavailable:['第三方登录服务暂时不可用。','The identity provider is temporarily unavailable.'],
 invalid_credentials:['密码不正确。','Incorrect password.'],
 unauthorized:['请先登录通行证。','Sign in to your passport first.'],
 invalid_body:['请求无效。','Invalid request.'],rate_limited:['操作过于频繁，请稍后重试。','Too many requests. Try again later.']
};
function failure(request,env,code,status){return err(code,(copy[code]||copy.identity_provider_unavailable)[/^en\b/i.test(request.headers.get('Accept-Language')||'')?1:0],status,env);}
function providerStatus(env,provider){try{identityConfig(env,provider);return {provider,configured:true};}catch{return {provider,configured:false};}}
export const onRequestGet=accountOperation('passport_identities_list',async({request,env})=>{
 const user=await getAuthUser(request,env,'limitrss');if(!user)return failure(request,env,'unauthorized',401);
 const rows=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT provider,created_at FROM passport_identities WHERE user_id=? ORDER BY created_at').bind(user.id).all();
 return json({ok:true,identities:rows.results,providers:['apple','huawei'].map(p=>providerStatus(env,p))},200,env);
});
export const onRequestPost=accountOperation('passport_identity_bind',async({request,env})=>{
 const user=await getAuthUser(request,env,'limitrss');if(!user)return failure(request,env,'unauthorized',401);
 if(!(await rateLimit(env,'identity-bind:'+getClientIp(request),15,900)).ok || !(await rateLimit(env,'identity-bind-user:'+user.id,10,900)).ok)return failure(request,env,'rate_limited',429);
 // Bound payload reads, independent of an absent/untrusted Content-Length.
 const reader=request.body?.getReader();if(!reader)return failure(request,env,'invalid_body',400);
 let bytes=0,text='';const decoder=new TextDecoder();
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>20000)return failure(request,env,'invalid_body',400);text+=decoder.decode(value,{stream:true});}}finally{await reader.cancel().catch(()=>{});}
 let body;try{body=JSON.parse(text+decoder.decode());}catch{return failure(request,env,'invalid_body',400);}
 try{
  if(body?.action==='begin'){
   identityConfig(env,body.provider);
   if(typeof body.password!=='string'||!body.password||body.password.length>128)return failure(request,env,'invalid_credentials',401);
   const row=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT password_salt,password_hash FROM users WHERE id=?').bind(user.id).first();
   if(!row||!await verifyPassword(body.password,row.password_salt,row.password_hash))return failure(request,env,'invalid_credentials',401);
   const nonce=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
   const id=crypto.randomUUID(),expiresAt=Date.now()+300000;
   await (env.PASSPORT_DB ?? env.DB).batch([
    (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM passport_identity_challenges WHERE expires_at<=? OR user_id=?').bind(Date.now(),user.id),
    (env.PASSPORT_DB ?? env.DB).prepare('INSERT INTO passport_identity_challenges(id,user_id,provider,nonce_hash,expires_at) VALUES(?,?,?,?,?)').bind(id,user.id,body.provider,await identityHash(nonce),expiresAt)
   ]);
   return json({ok:true,challengeId:id,nonce,expiresAt},200,env);
  }
  if(body?.action!=='complete'||typeof body.challengeId!=='string'||body.challengeId.length>64)return failure(request,env,'invalid_body',400);
  const challenge=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT * FROM passport_identity_challenges WHERE id=? AND user_id=? AND expires_at>?').bind(body.challengeId,user.id,Date.now()).first();
  if(!challenge)throw new IdentityFailure('identity_challenge_invalid');
  const identity=await verifyIdentityToken(env,challenge.provider,body.idToken,challenge.nonce_hash);
  const claimed=await (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM passport_identity_challenges WHERE id=? AND user_id=? AND expires_at>? RETURNING id').bind(challenge.id,user.id,Date.now()).first();
  if(!claimed)throw new IdentityFailure('identity_challenge_invalid');
  await bindIdentity(env,user.id,identity);
  return json({ok:true,provider:identity.provider},200,env);
 }catch(error){
  if(error instanceof IdentityFailure)return failure(request,env,error.code,error.code==='identity_already_linked'?409:error.code==='identity_not_configured'||error.code==='identity_provider_unavailable'?503:400);
  throw error;
 }
});
