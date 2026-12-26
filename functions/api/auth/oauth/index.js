import {readSmallJson} from '../../../_lib/plaza.js';
import {getAuthUser,json,err} from '../../../_lib/db.js';
import {accountOperation} from '../../../_lib/account-operation.js';
import {rateLimit,getClientIp} from '../../../_lib/turnstile.js';
import {normalizeEmail,verifyPassword,signJwt} from '../../../_lib/crypto.js';
import {issueAppSession} from '../../../_lib/app-session.js';
import {identityHash,bindIdentity,IdentityFailure} from '../../../_lib/passport-identity.js';
import {oauthConfig,startOAuth,finishNativeOAuth} from '../../../_lib/passport-oauth.js';
import {isValidNickname} from '../../../_lib/account-nickname.js';
import {resolvePassport} from '../federated.js';
const messages={
 invalid_body:['请求无效。','Invalid request.'],unauthorized:['请重新登录。','Sign in again.'],invalid_credentials:['邮箱或密码不正确。','Incorrect email or password.'],
 identity_not_configured:['此登录方式尚未配置。','This sign-in method is not configured.'],
 reauthentication_required:['请重新登录后再绑定账号。','Sign in again before linking an account.'],
 identity_challenge_invalid:['授权请求已过期或已使用，请重新登录。','Authorization expired or was already used. Sign in again.'],
 identity_already_linked:["此登录身份已注册其他通行证账号。请先登录并注销对应的通行证账号，再回到当前账号绑定。", "This sign-in identity is registered to another passport. Sign in to and delete that passport first, then return here to link it."],
 account_merge_confirmation_required:['此第三方账号没有业务数据。请明确确认合并到已有通行证后重试。','This external account has no product data. Explicitly confirm merging it into your existing passport.'],
 account_merge_has_data:['两边账号均已有资料，不能自动合并或覆盖。请保留账号并联系支持处理数据冲突。','These accounts contain data and cannot be automatically merged or overwritten. Keep both accounts and contact support to resolve conflicts.'],
 account_registration_required:['请选择关联已有账号或创建新账号。','Link an existing passport or create a new one.'],
 identity_authorization_cancelled:['已取消第三方授权。','Authorization cancelled.'],rate_limited:['操作过于频繁，请稍后重试。','Too many requests. Try again later.'],
 invalid_nickname:['请填写有效昵称。','Enter a valid nickname.'],identity_schema_not_ready:['账号服务正在升级，请稍后重试。','Account service is being upgraded. Try again later.']
};
function failure(request,env,code,status=400){return err(code,(messages[code]||['授权服务暂不可用，请重试。','Authorization is temporarily unavailable. Try again.'])[/^en\b/i.test(request.headers.get('Accept-Language')||'')?1:0],status,env);}
export const onRequestGet=accountOperation('passport_oauth_providers',async({env})=>json({ok:true,providers:['apple','huawei'].filter(p=>{try{oauthConfig(env,p);return true;}catch{return false;}})},200,env));
export const onRequestPost=accountOperation('passport_oauth_operation',async({request,env})=>{
 if(!(await rateLimit(env,'oauth:'+getClientIp(request),180,300)).ok)return failure(request,env,'rate_limited',429);
 const body=await readSmallJson(request);if(!body)return failure(request,env,'invalid_body');
 try{
  if(body.action==='begin'||body.action==='begin-link'){
   if(!(await rateLimit(env,'oauth-begin:'+getClientIp(request),10,300)).ok)return failure(request,env,'rate_limited',429);
   let user;
   if(body.action==='begin-link'){
    const session=await getAuthUser(request,env,'limitrss');if(!session)throw new IdentityFailure('unauthorized');
    user=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT id,token_version FROM users WHERE id=?').bind(session.id).first();
    if(!user)throw new IdentityFailure('unauthorized');
   }
   return json({ok:true,...await startOAuth(env,{provider:body.provider,clientId:body.clientId,exchangeHash:body.exchangeHash,user,nativePlatform:body.nativePlatform})},200,env);
  }
  if(!['native-authorize','poll','cancel','create','link-existing'].includes(body.action)||typeof body.transactionId!=='string'||body.transactionId.length>64||typeof body.verifier!=='string'||!/^[a-f0-9]{64}$/.test(body.verifier))throw new IdentityFailure('invalid_body');
  const row=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT * FROM passport_oauth_transactions WHERE id=? AND exchange_hash=? AND expires_at>?').bind(body.transactionId,await identityHash(body.verifier),Date.now()).first();
  if(!row)throw new IdentityFailure('identity_challenge_invalid');
  if(body.action==='cancel'){await (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM passport_oauth_transactions WHERE id=?').bind(row.id).run();return json({ok:true,cancelled:true},200,env);}
  if(body.action==='native-authorize'){await finishNativeOAuth(env,row,body.idToken);return json({ok:true},200,env);}
  if(row.error_code)throw new IdentityFailure(row.error_code.split(':',1)[0]); // Accept failures from in-flight diagnostic transactions.
  if(!row.identity_json)return json({ok:true,pending:true},200,env);
  const identity=JSON.parse(row.identity_json);
  let user;
  if(row.user_id){
   const session=await getAuthUser(request,env,'limitrss');
   user=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT * FROM users WHERE id=? AND token_version=?').bind(row.user_id,row.token_version).first();
   if(!session||session.id!==row.user_id||!user)throw new IdentityFailure('unauthorized');
  }else if(body.action==='link-existing'){
   if(!(await rateLimit(env,'oauth-link:'+getClientIp(request),10,900)).ok)throw new IdentityFailure('rate_limited');
   if(typeof body.email!=='string'||body.email.length>254||typeof body.password!=='string'||!body.password||body.password.length>128)throw new IdentityFailure('invalid_credentials');
   user=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT * FROM users WHERE email=?').bind(normalizeEmail(body.email)).first();
   const valid=await verifyPassword(body.password,user?.password_salt,user?.password_hash);
   if(!user||!valid)throw new IdentityFailure('invalid_credentials');
  }else{
   try{user=await resolvePassport(env,identity);}catch(e){if(e.code!=='account_registration_required'||body.action!=='create')throw e;}
  }
  if(!user&&body.action==='create'&&!isValidNickname(body.nickname))throw new IdentityFailure('invalid_nickname');
  if(row.user_id||body.action==='link-existing'){
   const owner=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT user_id FROM passport_identities WHERE provider=? AND namespace=? AND subject=?').bind(identity.provider,identity.namespace,identity.subject).first();
   if(owner&&owner.user_id!==user.id)throw new IdentityFailure('identity_already_linked');
  }
  const claimed=await (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM passport_oauth_transactions WHERE id=? AND exchange_hash=? AND expires_at>? RETURNING id').bind(row.id,await identityHash(body.verifier),Date.now()).first();
  if(!claimed)throw new IdentityFailure('identity_challenge_invalid');
  if(row.user_id||body.action==='link-existing')await bindIdentity(env,user.id,identity);
  else if(!user)user=await resolvePassport(env,identity,{createAccount:true,nickname:body.nickname});
  if(row.user_id)return json({ok:true,linked:true,provider:identity.provider},200,env);
  await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(Date.now(),user.id).run();
  const token=row.client_id==='limitrss'?await issueAppSession(user,env):await signJwt({sub:user.id,email:user.email,tv:user.token_version},env.JWT_SECRET);
  return json({ok:true,token,user:{id:user.id,uid:String(user.id),email:user.email,nickname:user.nickname,hasPassword:!!user.password_hash,avatarUrl:user.avatar_b64?'/api/avatar':null}},200,env);
 }catch(e){if(e instanceof IdentityFailure)return failure(request,env,e.code,e.code==='account_registration_required'||e.code==='identity_already_linked'||e.code.startsWith('account_merge_')?409:e.code==='unauthorized'||e.code==='invalid_credentials'||e.code==='reauthentication_required'?401:e.code==='identity_not_configured'||e.code==='identity_schema_not_ready'?503:400);throw e;}
});
