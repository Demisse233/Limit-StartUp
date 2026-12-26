import {getAuthUser,json,err} from '../../_lib/db.js';
import {accountOperation} from '../../_lib/account-operation.js';
import {readSmallJson} from '../../_lib/plaza.js';
import {verifyPassword} from '../../_lib/crypto.js';
import {rateLimit} from '../../_lib/turnstile.js';
import {oauthConfig} from '../../_lib/passport-oauth.js';
export const onRequestPost=accountOperation('passport_unlink',async({request,env})=>{
 const en=/^en\b/i.test(request.headers.get('Accept-Language')||'');const fail=(code,zh,english,status=400)=>err(code,en?english:zh,status,env);
 const user=await getAuthUser(request,env,'limitrss');if(!user)return fail('unauthorized','请先登录。','Sign in first.',401);
 if(!(await rateLimit(env,'unlink:'+user.id,10,900)).ok)return fail('rate_limited','操作过于频繁。','Too many requests.',429);
 const body=await readSmallJson(request);if(!['email','apple','huawei'].includes(body?.method))return fail('invalid_body','请求无效。','Invalid request.');
 const row=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT * FROM users WHERE id=?').bind(user.id).first();if(!row)return fail('unauthorized','请重新登录。','Sign in again.',401);
 if(row.password_hash){if(typeof body.password!=='string'||body.password.length>128||!await verifyPassword(body.password,row.password_salt,row.password_hash))return fail('invalid_credentials','密码不正确。','Incorrect password.',401);}
 else if(!Number.isFinite(user.authenticatedAt)||Date.now()-user.authenticatedAt>600000)return fail('reauthentication_required','请重新登录后再解绑。','Sign in again before unlinking.',401);
 const available=['apple','huawei'].filter(p=>{try{oauthConfig(env,p);return true;}catch{return false;}});
 const providerList=available.map(()=>'?').join(',')||"''";
 const id=crypto.randomUUID(),method=body.method;
 const remaining=`((CASE WHEN email IS NOT NULL AND password_hash IS NOT NULL AND password_salt IS NOT NULL AND ?<>'email' THEN 1 ELSE 0 END)+(SELECT COUNT(DISTINCT provider) FROM passport_identities WHERE user_id=users.id AND provider<>? AND provider IN (${providerList})))>0`;
 const exists=method==='email'?'email IS NOT NULL':'EXISTS(SELECT 1 FROM passport_identities WHERE user_id=users.id AND provider=?)';
 const guard='EXISTS(SELECT 1 FROM passport_merge_guards WHERE id=?)';
 const statements=[(env.PASSPORT_DB ?? env.DB).prepare(`INSERT INTO passport_merge_guards(id,allowed) SELECT ?,1 FROM users WHERE id=? AND token_version=? AND ${exists} AND ${remaining}`).bind(id,user.id,row.token_version,...(method==='email'?[]:[method]),method,method,...available),
 (env.PASSPORT_DB ?? env.DB).prepare(`UPDATE users SET token_version=token_version+1,updated_at=?${method==='email'?',email=NULL,password_salt=NULL,password_hash=NULL':''} WHERE id=? AND ${guard}`).bind(Date.now(),user.id,id)];
 statements.push(method==='email'?(env.PASSPORT_DB ?? env.DB).prepare(`DELETE FROM passport_email_verifications WHERE user_id=? AND ${guard}`).bind(user.id,id):(env.PASSPORT_DB ?? env.DB).prepare(`DELETE FROM passport_identities WHERE user_id=? AND provider=? AND ${guard}`).bind(user.id,method,id));
 statements.push((env.PASSPORT_DB ?? env.DB).prepare(`DELETE FROM app_sessions WHERE user_id=? AND ${guard}`).bind(user.id,id),(env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM passport_merge_guards WHERE id=?').bind(id));
 const result=await (env.PASSPORT_DB ?? env.DB).batch(statements);if(result[0].meta.changes!==1)return fail('last_login_method','必须保留至少一种可用登录方式；绑定状态可能已变化，请刷新后重试。','Keep at least one available sign-in method. Refresh if your bindings changed.',409);
 return json({ok:true,requiresSignIn:true},200,env);
});
