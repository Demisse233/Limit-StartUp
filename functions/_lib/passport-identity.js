// Trusted provider configuration and cryptographic identity validation.
// Never infer ownership from email, nickname, client-supplied subject or OpenID.
export class IdentityFailure extends Error {
 constructor(code,reason){super(code);this.code=code;this.reason=reason;}
}
const definitions={
 apple:{issuer:'https://appleid.apple.com',jwks:'https://appleid.apple.com/auth/keys'},
 huawei:{issuer:'https://accounts.huawei.com',jwks:'https://oauth-login.cloud.huawei.com/oauth2/v3/certs'}
};
export function identityConfig(env,provider){
 const base=definitions[provider];if(!base)throw new IdentityFailure('identity_provider_invalid');
 let clients;try{clients=JSON.parse(env[`PASSPORT_${provider.toUpperCase()}_CLIENTS`]||'{}');}catch{throw new IdentityFailure('identity_not_configured');}
 if(!clients||Array.isArray(clients)||typeof clients!=='object')throw new IdentityFailure('identity_not_configured');
 for(const [client,namespace] of Object.entries(clients)){
  if(!client||client.length>256||typeof namespace!=='string'||!namespace||namespace.length>256)throw new IdentityFailure('identity_not_configured');
 }
 if(!Object.keys(clients).length)throw new IdentityFailure('identity_not_configured');
 return {...base,clients};
}
function decode(value){
 if(!/^[A-Za-z0-9_-]+$/.test(value))throw new IdentityFailure('identity_token_invalid');
 try{return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}catch{throw new IdentityFailure('identity_token_invalid');}
}
function object(value){
 try{const result=JSON.parse(new TextDecoder().decode(decode(value)));if(result&&typeof result==='object'&&!Array.isArray(result))return result;}catch{}
 throw new IdentityFailure('identity_token_invalid');
}
export async function identityHash(value){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
}
// Request-local fetches are injected for tests; production uses only pinned URLs.
// One bounded cache entry per provider, with one concurrent request per URL.
const cache=new Map(),inflight=new Map();
async function publicKeys(config){
 const cached=cache.get(config.jwks);if(cached&&cached.until>Date.now())return cached.keys;
 if(inflight.has(config.jwks))return inflight.get(config.jwks);
 const task=(async()=>{
  // Workers supports manual redirects. The pinned provider must return 2xx.
  const response=await fetch(config.jwks,{signal:AbortSignal.timeout(8000),redirect:'manual'});
  if(!response.ok)throw new IdentityFailure('identity_provider_unavailable');
  const reader=response.body?.getReader();if(!reader)throw new IdentityFailure('identity_provider_unavailable');
  let text='',bytes=0;const decoder=new TextDecoder();
  try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>65536)throw new IdentityFailure('identity_provider_unavailable');text+=decoder.decode(value,{stream:true});}}finally{await reader.cancel().catch(()=>{});}
  let data;try{data=JSON.parse(text+decoder.decode());}catch{throw new IdentityFailure('identity_provider_unavailable');}
  if(!Array.isArray(data.keys)||data.keys.length>32)throw new IdentityFailure('identity_provider_unavailable');
  cache.set(config.jwks,{keys:data.keys,until:Date.now()+300000});return data.keys;
 })();inflight.set(config.jwks,task);try{return await task;}finally{inflight.delete(config.jwks);}
}
export async function verifyIdentityToken(env,provider,token,nonceHash,{keys=publicKeys,expectedAudience,requireNonce=true,now=Math.floor(Date.now()/1000)}={}){
 const config=identityConfig(env,provider);
 if(typeof token!=='string'||token.length>16384)throw new IdentityFailure('identity_token_invalid');
 const parts=token.split('.');if(parts.length!==3)throw new IdentityFailure('identity_token_invalid');
 const header=object(parts[0]),claims=object(parts[1]);
 if(header.alg!=='RS256'||typeof header.kid!=='string'||header.kid.length>256||header.crit!==undefined)throw new IdentityFailure('identity_token_invalid');
 if((expectedAudience!==undefined&&claims.aud!==expectedAudience)||typeof claims.aud!=='string'||!Object.hasOwn(config.clients,claims.aud)||
 (claims.azp!==undefined&&claims.azp!==claims.aud))throw new IdentityFailure('identity_token_invalid','audience');
 if(claims.iss!==config.issuer||typeof claims.sub!=='string'||!claims.sub||claims.sub.length>512)
  throw new IdentityFailure('identity_token_invalid','issuer_or_subject');
 if(!Number.isSafeInteger(claims.exp)||claims.exp<=now||!Number.isSafeInteger(claims.iat)||claims.iat>now+60||claims.iat<now-600||
 (claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>now+60)))throw new IdentityFailure('identity_token_invalid','token_time');
 if(requireNonce&&(typeof claims.nonce!=='string'||claims.nonce.length>256||typeof nonceHash!=='string'||await identityHash(claims.nonce)!==nonceHash))
  throw new IdentityFailure('identity_token_invalid','nonce');
 const jwks=await keys(config);
 const jwk=jwks.find(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
 if(!jwk)throw new IdentityFailure('identity_token_invalid','signing_key');
 try{
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(parts[2]),new TextEncoder().encode(parts[0]+'.'+parts[1])))throw Error();
 }catch{throw new IdentityFailure('identity_token_invalid','signature');}
 // For Huawei, the signed sub is UnionID. Apple clients must share a configured group.
 return {provider,namespace:config.clients[claims.aud],subject:claims.sub,issuer:config.issuer};
}
export async function bindIdentity(env,userId,identity){
 await (env.PASSPORT_DB ?? env.DB).prepare(`INSERT INTO passport_identities(provider,namespace,subject,user_id,created_at)
 VALUES(?,?,?,?,?) ON CONFLICT(provider,namespace,subject) DO NOTHING`)
 .bind(identity.provider,identity.namespace,identity.subject,userId,Date.now()).run();
 const owner=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT user_id FROM passport_identities WHERE provider=? AND namespace=? AND subject=?')
 .bind(identity.provider,identity.namespace,identity.subject).first();
 if(owner?.user_id!==userId)throw new IdentityFailure('identity_already_linked');
}
