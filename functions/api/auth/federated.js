import {readSmallJson} from '../../_lib/plaza.js';
import {json,err} from '../../_lib/db.js';
import {accountOperation} from '../../_lib/account-operation.js';
import {rateLimit,getClientIp} from '../../_lib/turnstile.js';
import {identityConfig,identityHash,verifyIdentityToken,IdentityFailure} from '../../_lib/passport-identity.js';
import {allocateAccountId} from '../../_lib/account-id.js';
import {isValidNickname} from '../../_lib/account-nickname.js';
import {issueAppSession} from '../../_lib/app-session.js';
import {signJwt} from '../../_lib/crypto.js';
const messages={
 invalid_body:['请求无效。','Invalid request.'],rate_limited:['操作过于频繁，请稍后重试。','Too many requests. Try again later.'],
 identity_not_configured:['此登录方式尚未配置。','This sign-in method is not configured.'],
 identity_provider_invalid:['不支持此登录方式。','Unsupported sign-in method.'],
 identity_challenge_invalid:['登录授权已过期或已使用，请重新登录。','Authorization expired or was already used. Sign in again.'],
 identity_token_invalid:['授权凭据无效，请重新授权。','Invalid authorization. Authorize again.'],
 account_registration_required:['此身份尚未关联通行证，请选择关联已有账号或创建新账号。','This identity is not linked. Link an existing passport or create a new one.'],
 invalid_nickname:['请填写有效昵称。','Enter a valid nickname.'],
 identity_schema_not_ready:['账号服务正在升级，请稍后重试。','The account service is being upgraded. Try again later.']
};
function failure(request,env,code,status=400){return err(code,(messages[code]||['登录服务暂不可用。','Sign-in is temporarily unavailable.'])[/^en\b/i.test(request.headers.get('Accept-Language')||'')?1:0],status,env);}
export async function resolvePassport(env,identity,{createAccount=false,nickname}={}){
 const params=[identity.provider,identity.namespace,identity.subject];
 const lookup=()=>(env.PASSPORT_DB ?? env.DB).prepare('SELECT u.id,u.email,u.nickname,u.avatar_b64,u.token_version,u.password_hash FROM passport_identities i JOIN users u ON u.id=i.user_id WHERE i.provider=? AND i.namespace=? AND i.subject=?').bind(...params).first();
 let user=await lookup();if(user)return user;
 if(!createAccount)throw new IdentityFailure('account_registration_required');
 if(!isValidNickname(nickname))throw new IdentityFailure('invalid_nickname');
 const columns=await (env.PASSPORT_DB ?? env.DB).prepare('PRAGMA table_info(users)').all();
 if(columns.results.some(c=>['email','password_hash','password_salt'].includes(c.name)&&c.notnull))throw new IdentityFailure('identity_schema_not_ready');
 const id=await allocateAccountId(env),now=Date.now();
 // D1 batch is transactional. A competing first login can only create one
 // owner: the second batch sees the identity and does not insert an orphan.
 await (env.PASSPORT_DB ?? env.DB).batch([
  (env.PASSPORT_DB ?? env.DB).prepare(`INSERT INTO users(id,nickname,created_at,updated_at,last_login_at)
   SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM passport_identities WHERE provider=? AND namespace=? AND subject=?)`).bind(id,nickname,now,now,now,...params),
  (env.PASSPORT_DB ?? env.DB).prepare(`INSERT INTO passport_identities(provider,namespace,subject,user_id,created_at)
   SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=?)`).bind(...params,id,now,id)
 ]);
 user=await lookup();if(!user)throw Error('identity_registration_failed');return user;
}
export const onRequestPost=accountOperation('passport_federated_login',async({request,env})=>{
 if(!(await rateLimit(env,'federated:'+getClientIp(request),20,900)).ok)return failure(request,env,'rate_limited',429);
 const body=await readSmallJson(request);if(!body)return failure(request,env,'invalid_body');
 try{
  if(body.action==='begin'){
   identityConfig(env,body.provider);
   if(!['limitrss','limit-startup'].includes(body.clientId))return failure(request,env,'invalid_body');
   const nonce=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
   const id=crypto.randomUUID(),expiresAt=Date.now()+300000;
   await (env.PASSPORT_DB ?? env.DB).prepare('INSERT INTO passport_login_transactions(id,provider,client_id,nonce_hash,expires_at) VALUES(?,?,?,?,?)').bind(id,body.provider,body.clientId,await identityHash(nonce),expiresAt).run();
   // Bounded cleanup; no unbounded background queue.
   await (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM passport_login_transactions WHERE id IN (SELECT id FROM passport_login_transactions WHERE expires_at<? LIMIT 100)').bind(Date.now()).run();
   return json({ok:true,transactionId:id,nonce,expiresAt},200,env);
  }
  if(body.action!=='complete'||typeof body.transactionId!=='string'||body.transactionId.length>64)return failure(request,env,'invalid_body');
  const transaction=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT * FROM passport_login_transactions WHERE id=? AND expires_at>?').bind(body.transactionId,Date.now()).first();
  if(!transaction)throw new IdentityFailure('identity_challenge_invalid');
  const identity=await verifyIdentityToken(env,transaction.provider,body.idToken,transaction.nonce_hash);
  // Keep the transaction usable while the user chooses existing/new account.
  if(body.createAccount!==true){const existing=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT user_id FROM passport_identities WHERE provider=? AND namespace=? AND subject=?').bind(identity.provider,identity.namespace,identity.subject).first();if(!existing)throw new IdentityFailure('account_registration_required');}
  const consumed=await (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM passport_login_transactions WHERE id=? AND expires_at>? RETURNING id').bind(transaction.id,Date.now()).first();
  if(!consumed)throw new IdentityFailure('identity_challenge_invalid');
  const user=await resolvePassport(env,identity,{createAccount:body.createAccount===true,nickname:body.nickname});
  await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(Date.now(),user.id).run();
  const token=transaction.client_id==='limitrss'?await issueAppSession(user,env):await signJwt({sub:user.id,email:user.email,tv:user.token_version},env.JWT_SECRET);
  return json({ok:true,token,user:{id:user.id,uid:String(user.id),email:user.email,nickname:user.nickname,hasPassword:!!user.password_hash,avatarUrl:user.avatar_b64?'/api/avatar':null}},200,env);
 }catch(error){if(error instanceof IdentityFailure)return failure(request,env,error.code,error.code==='account_registration_required'?409:error.code==='identity_not_configured'||error.code==='identity_schema_not_ready'?503:400);throw error;}
});
