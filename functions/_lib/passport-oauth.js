import {identityConfig,identityHash,verifyIdentityToken,IdentityFailure} from './passport-identity.js';
const endpoints={apple:{authorize:'https://appleid.apple.com/auth/authorize',token:'https://appleid.apple.com/auth/token'},huawei:{authorize:'https://oauth-login.cloud.huawei.com/oauth2/v3/authorize',token:'https://oauth-login.cloud.huawei.com/oauth2/v3/token'}};
export function oauthConfig(env,provider){
 const identity=identityConfig(env,provider),prefix='PASSPORT_OAUTH_'+provider.toUpperCase();
 const clientId=env[prefix+'_CLIENT_ID'],secret=env[prefix+'_CLIENT_SECRET'];
 const appleKey = provider==='apple' && typeof env.PASSPORT_APPLE_PRIVATE_KEY==='string' && env.PASSPORT_APPLE_PRIVATE_KEY.includes('BEGIN PRIVATE KEY') && /^[A-Z0-9]{10}$/.test(env.PASSPORT_APPLE_KEY_ID||'') && /^[A-Z0-9]{10}$/.test(env.PASSPORT_APPLE_TEAM_ID||'');
 if(!clientId||!Object.hasOwn(identity.clients,clientId)||(!(typeof secret==='string'&&secret)&&!appleKey))throw new IdentityFailure('identity_not_configured');
 const origin=new URL(env.PASSPORT_ORIGIN||'https://www.demisse.cn');
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw new IdentityFailure('identity_not_configured');
 return {...endpoints[provider],clientId,secret,redirectUri:origin.origin+'/api/auth/oauth/callback'};
}
export const randomSecret=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const huaweiPkceMarker='pkce:s256';
const encodeUrl=bytes=>btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const utf8=new TextEncoder();
async function huaweiPkceVerifier(secret,state){
 // Derive an independent verifier so neither the browser nor the database holds it.
 const key=await crypto.subtle.importKey('raw',utf8.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return encodeUrl(new Uint8Array(await crypto.subtle.sign('HMAC',key,utf8.encode('passport:huawei:pkce:v1:'+state))));
}
export async function startOAuth(env,{provider,clientId,exchangeHash,user,nativePlatform}){
 const config=nativePlatform?nativeConfig(env,provider,nativePlatform):oauthConfig(env,provider);
 if(!['limitrss','limit-startup'].includes(clientId)||!/^([a-f0-9]{64})$/.test(exchangeHash||''))throw new IdentityFailure('invalid_body');
 const usePkce=provider==='huawei'&&!nativePlatform;
 const id=crypto.randomUUID(),state=randomSecret(),nonce=usePkce?null:randomSecret(),expiresAt=Date.now()+300000;
 const nonceHash=usePkce?huaweiPkceMarker:await identityHash(nonce);
 await (env.PASSPORT_DB ?? env.DB).prepare(`INSERT INTO passport_oauth_transactions(id,state_hash,exchange_hash,provider,client_id,audience,nonce_hash,user_id,token_version,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
 .bind(id,(nativePlatform?'native:':'')+await identityHash(state),exchangeHash,provider,clientId,config.clientId,nonceHash,user?.id??null,user?.token_version??null,expiresAt).run();
 await (env.PASSPORT_DB ?? env.DB).prepare('DELETE FROM passport_oauth_transactions WHERE id IN (SELECT id FROM passport_oauth_transactions WHERE expires_at<? LIMIT 100)').bind(Date.now()).run();
 if(nativePlatform)return {transactionId:id,nonce,state,expiresAt};
 const url=new URL(config.authorize);
 url.search=new URLSearchParams({client_id:config.clientId,redirect_uri:config.redirectUri,response_type:'code',scope:'openid',state});
 if(usePkce){
  const verifier=await huaweiPkceVerifier(config.secret,state);
  const challenge=await crypto.subtle.digest('SHA-256',utf8.encode(verifier));
  url.searchParams.set('code_challenge',encodeUrl(new Uint8Array(challenge)));
  url.searchParams.set('code_challenge_method','S256');
 }else{
  url.searchParams.set('nonce',nonce);
  url.searchParams.set('response_mode','form_post');
 }
 return {transactionId:id,authorizationUrl:url.toString(),expiresAt};
}
async function boundedJson(response){
 const reader=response.body?.getReader();if(!reader)throw new IdentityFailure('identity_provider_unavailable');
 let bytes=0,text='';const decoder=new TextDecoder();
 try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.length;if(bytes>65536)throw new IdentityFailure('identity_provider_unavailable');text+=decoder.decode(value,{stream:true});}}finally{await reader.cancel().catch(()=>{});}
 try{return JSON.parse(text+decoder.decode());}catch{throw new IdentityFailure('identity_provider_unavailable');}
}
export async function finishOAuth(env,{state,code,error},{verify=verifyIdentityToken}={}){
 if(typeof state!=='string'||!/^[a-f0-9]{64}$/.test(state))throw new IdentityFailure('identity_challenge_invalid');
 const row=await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE passport_oauth_transactions SET callback_claimed=1 WHERE state_hash=? AND expires_at>? AND callback_claimed=0 RETURNING *').bind(await identityHash(state),Date.now()).first();
 if(!row)throw new IdentityFailure('identity_challenge_invalid');
 const started=Date.now();
 let stage='callback_parameters',status,providerCode;
 try{
  if(error)throw new IdentityFailure('identity_authorization_cancelled');
  if(typeof code!=='string'||!code||code.length>8192)throw new IdentityFailure('identity_token_invalid');
  stage='token_exchange';
  const config=oauthConfig(env,row.provider);if(config.clientId!==row.audience)throw new IdentityFailure('identity_not_configured');
  const usePkce=row.provider==='huawei'&&row.nonce_hash===huaweiPkceMarker;
  const body=new URLSearchParams({client_id:config.clientId,grant_type:'authorization_code',code,redirect_uri:config.redirectUri});
  if(usePkce)body.set('code_verifier',await huaweiPkceVerifier(config.secret,state));
  else body.set('client_secret',await oauthClientSecret(env,row.provider));
  const response=await fetch(config.token,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/x-www-form-urlencoded'},body});
  status=response.status;
  if(response.status>=300&&response.status<400){
   await response.body?.cancel().catch(()=>{});
   throw new IdentityFailure('identity_provider_unavailable');
  }
  const data=await boundedJson(response);
  if(!response.ok||typeof data?.id_token!=='string'){
   const reported=data?.error ?? data?.errorCode ?? data?.error_code;
   const value=typeof reported==='number'||typeof reported==='string'?String(reported):'';
   if(/^\d{1,9}$/.test(value)||['invalid_client','invalid_grant','invalid_request','invalid_scope','unauthorized_client'].includes(value))providerCode=value;
   throw new IdentityFailure('identity_token_invalid');
  }
  stage='identity_verification';
  const identity=await verify(env,row.provider,data.id_token,row.nonce_hash,{expectedAudience:row.audience,requireNonce:!usePkce});
  stage='save_identity';
  await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE passport_oauth_transactions SET identity_json=? WHERE id=?').bind(JSON.stringify(identity),row.id).run();
  console.log(JSON.stringify({module:'account',event:'passport_oauth_callback_verified',provider:row.provider,durationMs:Date.now()-started}));
  return true;
 }catch(e){
  const failure=e instanceof IdentityFailure?e.code:'identity_provider_unavailable';
  const reason=e instanceof IdentityFailure?e.reason:undefined;
  await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE passport_oauth_transactions SET error_code=? WHERE id=?').bind(failure,row.id).run();
  console.log(JSON.stringify({module:'account',event:'passport_oauth_callback_failure',provider:row.provider,stage,status,
   code:failure,reason,providerCode,durationMs:Date.now()-started}));
  throw new IdentityFailure(failure);
 }
}

// Apple client secrets are short-lived signed JWTs, generated server-side from
// the protected .p8 key. No six-month static token expiry in deployed config.
export async function oauthClientSecret(env,provider){
 const config=oauthConfig(env,provider);
 if(config.secret)return config.secret;
 const encode=bytes=>btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
 const json=value=>encode(new TextEncoder().encode(JSON.stringify(value)));
 // Deployment secrets can contain literal newline escapes from .dev.vars.
 const pem=env.PASSPORT_APPLE_PRIVATE_KEY.replace(/\\r\\n|\\n/g,'\n')
  .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
 let key;
 try{key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(pem),c=>c.charCodeAt(0)),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);}catch{throw new IdentityFailure('identity_not_configured');}
 const now=Math.floor(Date.now()/1000);
 const input=json({alg:'ES256',kid:env.PASSPORT_APPLE_KEY_ID,typ:'JWT'})+'.'+json({iss:env.PASSPORT_APPLE_TEAM_ID,sub:config.clientId,aud:'https://appleid.apple.com',iat:now,exp:now+300});
 const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(input));
 return input+'.'+encode(new Uint8Array(signature));
}

export function nativeConfig(env,provider,platform){
 if(!((provider==='apple'&&platform==='ios')||(provider==='huawei'&&platform==='ohos')))throw new IdentityFailure('invalid_body');
 const clientId=env['PASSPORT_NATIVE_'+provider.toUpperCase()+'_CLIENT_ID'];
 if(!clientId||!Object.hasOwn(identityConfig(env,provider).clients,clientId))throw new IdentityFailure('identity_not_configured');
 return {clientId};
}
export async function finishNativeOAuth(env,row,idToken){
 if(!row.state_hash.startsWith('native:'))throw new IdentityFailure('identity_challenge_invalid');
 const claimed=await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE passport_oauth_transactions SET callback_claimed=1 WHERE id=? AND callback_claimed=0 AND expires_at>? RETURNING id').bind(row.id,Date.now()).first();
 if(!claimed)throw new IdentityFailure('identity_challenge_invalid');
 try{
  const identity=await verifyIdentityToken(env,row.provider,idToken,row.nonce_hash,{expectedAudience:row.audience});
  await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE passport_oauth_transactions SET identity_json=? WHERE id=?').bind(JSON.stringify(identity),row.id).run();
 }catch(e){
  const code=e instanceof IdentityFailure?e.code:'identity_provider_unavailable';
  await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE passport_oauth_transactions SET error_code=? WHERE id=?').bind(code,row.id).run();
  throw new IdentityFailure(code);
 }
}
