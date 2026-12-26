import {attachAuthGuard} from './fixtures/auth-guard.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {getPlatformProxy} from 'wrangler';
import {SCHEMA_SQL} from '../functions/_lib/db.js';
import {onRequestPost as operation} from '../functions/api/auth/oauth/index.js';
import {onRequest as callback} from '../functions/api/auth/oauth/callback.js';
import {identityHash} from '../functions/_lib/passport-identity.js';
import {genSalt,hashPassword,signJwt} from '../functions/_lib/crypto.js';
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'oauth-test',alg:'RS256',use:'sig'};
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
async function fixture(t,fn){
 const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});
 try{
  const DB=proxy.env.DB;
  let sql=SCHEMA_SQL.replace(/(email TEXT UNIQUE|password_salt TEXT|password_hash TEXT) NOT NULL/g,'$1');
  for(const file of ['20261029-app-sessions.sql','20261119-passport-identities.sql','20261120-passport-oauth.sql'])sql+='\n'+await readFile(new URL('../migrations/'+file,import.meta.url),'utf8');
  for(const statement of sql.replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(statement).run();
  const env={DB,JWT_SECRET:'local-test-secret',PASSPORT_APPLE_CLIENTS:'{"web.client":"related"}',PASSPORT_OAUTH_APPLE_CLIENT_ID:'web.client',PASSPORT_OAUTH_APPLE_CLIENT_SECRET:'mock-secret',PASSPORT_HUAWEI_CLIENTS:'{"huawei.web":"related"}',PASSPORT_OAUTH_HUAWEI_CLIENT_ID:'huawei.web',PASSPORT_OAUTH_HUAWEI_CLIENT_SECRET:'huawei-mock-secret'};await attachAuthGuard(env);
  let nonce,huaweiChallenge,subject='Subject';let exchanges=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
   assert.equal(options.redirect,'manual');
   const huawei=String(url).startsWith('https://oauth-login.cloud.huawei.com/');
   if(['https://appleid.apple.com/auth/keys','https://oauth-login.cloud.huawei.com/oauth2/v3/certs'].includes(String(url)))return Response.json({keys:[jwk]});
   assert.equal(String(url),huawei?'https://oauth-login.cloud.huawei.com/oauth2/v3/token':'https://appleid.apple.com/auth/token');
   if(huawei){
    assert.equal(options.body.get('client_id'),'huawei.web');
    assert.equal(options.body.has('client_secret'),false);
    const verifier=options.body.get('code_verifier');
    assert.match(verifier,/^[A-Za-z0-9_-]{43}$/);
    assert.equal(createHash('sha256').update(verifier).digest('base64url'),huaweiChallenge);
    assert.equal(options.body.get('code'),'test/+/=');
   }
   const now=Math.floor(Date.now()/1000),a=b64({kid:'oauth-test',alg:'RS256'}),b=b64({iss:huawei?'https://accounts.huawei.com':'https://appleid.apple.com',aud:huawei?'huawei.web':'web.client',sub:subject,iat:now,exp:now+300,nonce});
   const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(a+'.'+b));exchanges++;
   return Response.json({id_token:a+'.'+b+'.'+Buffer.from(signature).toString('base64url')});
  });
  const post=async (body,token)=>{
   const response=await operation({env,request:new Request('https://site/api/auth/oauth',{method:'POST',headers:{'Content-Type':'application/json','Accept-Language':'en',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)})});
   return {status:response.status,data:await response.json()};
  };
  async function begin(clientId='limitrss'){
   const verifier='a'.repeat(64),r=await post({action:'begin',provider:'apple',clientId,exchangeHash:await identityHash(verifier)});assert.equal(r.status,200);
   const url=new URL(r.data.authorizationUrl);nonce=url.searchParams.get('nonce');
   return {transactionId:r.data.transactionId,verifier,state:url.searchParams.get('state')};
  }
  async function authorize(tx){return callback({env,request:new Request('https://site/api/auth/oauth/callback',{method:'POST',body:new URLSearchParams({state:tx.state,code:'private-code'})})});}
  await fn({DB,env,post,begin,authorize,setSubject:s=>subject=s,setNonce:n=>nonce=n,setHuaweiChallenge:c=>huaweiChallenge=c,exchanges:()=>exchanges});
 }finally{await proxy.dispose();}
}
test('browser authorization round trip, verifier binding, explicit new account and replay rejection',t=>fixture(t,async({DB,post,begin,authorize,exchanges})=>{
 const tx=await begin();assert.equal((await post({action:'poll',...tx,verifier:'b'.repeat(64)})).status,400);
 assert.equal((await post({action:'poll',...tx})).data.pending,true);
 const response=await authorize(tx);assert.equal(response.status,200);assert.ok(!(await response.text()).includes('private-code'));
 assert.equal((await authorize(tx)).status,400);assert.equal(exchanges(),1);
 assert.equal((await post({action:'poll',...tx})).data.error,'account_registration_required');
 const created=await post({action:'create',...tx,nickname:'Reader'});assert.equal(created.status,200);assert.match(created.data.token,/^lr_app_/);assert.equal(created.data.user.email,null);
 assert.equal((await post({action:'poll',...tx})).status,400);
 assert.equal((await DB.prepare('SELECT COUNT(*) n FROM users').first()).n,1);
}));
test('old mailbox account links only after password proof; website login returns the original UID',t=>fixture(t,async({DB,post,begin,authorize})=>{
 const salt=genSalt();await DB.prepare('INSERT INTO users(id,email,password_salt,password_hash,nickname,created_at,updated_at) VALUES(?,?,?,?,?,1,1)').bind('10009','old@example.com',salt,await hashPassword('SecretPass123',salt),'Original').run();
 const tx=await begin('limit-startup');await authorize(tx);
 assert.equal((await post({action:'link-existing',...tx,email:'old@example.com',password:'wrong'})).status,401);
 const linked=await post({action:'link-existing',...tx,email:'old@example.com',password:'SecretPass123'});assert.equal(linked.data.user.id,'10009');assert.equal(linked.data.user.nickname,'Original');
 const second=await begin('limit-startup');await authorize(second);const logged=await post({action:'poll',...second});assert.equal(logged.data.user.id,'10009');assert.match(logged.data.token,/^[^.]+\.[^.]+\.[^.]+$/);
 assert.equal((await DB.prepare('SELECT COUNT(*) n FROM users').first()).n,1);
}));
test('Apple client secret is generated from a protected P-256 key and expires in five minutes',async()=>{
 const {oauthClientSecret}=await import('../functions/_lib/passport-oauth.js');
 const key=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',key.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
 const env={PASSPORT_APPLE_CLIENTS:'{"web.client":"related"}',PASSPORT_OAUTH_APPLE_CLIENT_ID:'web.client',PASSPORT_APPLE_TEAM_ID:'Q76DHK4PBG',PASSPORT_APPLE_KEY_ID:'TESTKEY123',PASSPORT_APPLE_PRIVATE_KEY:pem};
 for(const privateKey of [pem,pem.replaceAll('\n','\\n'),pem.replaceAll('\n','\\r\\n')]){
  const token=await oauthClientSecret({...env,PASSPORT_APPLE_PRIVATE_KEY:privateKey},'apple');
  const [header,payload,signature]=token.split('.');
  const claims=JSON.parse(Buffer.from(payload,'base64url'));
  assert.equal(claims.sub,'web.client');assert.equal(claims.aud,'https://appleid.apple.com');assert.equal(claims.exp-claims.iat,300);
  assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key.publicKey,Buffer.from(signature,'base64url'),new TextEncoder().encode(header+'.'+payload)),true);
 }
});

test('binding requires an authenticated account and verified provider without a password field',t=>fixture(t,async({DB,env,post,authorize,setSubject,setNonce})=>{
 await DB.prepare("INSERT INTO users(id,nickname,created_at,updated_at) VALUES('10021','External',1,1)").run();
 const salt=genSalt();
 await DB.prepare("INSERT INTO users(id,email,password_salt,password_hash,nickname,created_at,updated_at) VALUES('10022','mail@example.com',?,?, 'Mailbox',1,1)").bind(salt,await hashPassword('SecretPass123',salt)).run();
 const verifier='a'.repeat(64);
 const body={action:'begin-link',provider:'apple',clientId:'limit-startup',exchangeHash:await identityHash(verifier)};
 assert.equal((await post(body)).status,401);
 const mailbox=await signJwt({sub:'10022',tv:1},env.JWT_SECRET);
 const other=await signJwt({sub:'10021',tv:1},env.JWT_SECRET);
 const begin=await post(body,mailbox);assert.equal(begin.status,200);
 const tx={transactionId:begin.data.transactionId,verifier};
 const row=await DB.prepare('SELECT user_id,token_version FROM passport_oauth_transactions WHERE id=?').bind(tx.transactionId).first();
 assert.equal(row.user_id,'10022');assert.equal(row.token_version,1);
 assert.equal((await post({action:'poll',...tx},mailbox)).data.pending,true);
 const url=new URL(begin.data.authorizationUrl);
 setNonce(url.searchParams.get('nonce'));
 setSubject('VerifiedAccount');
 assert.equal((await authorize({state:url.searchParams.get('state')})).status,200);
 assert.equal((await post({action:'poll',...tx},other)).status,401);
 assert.equal((await post({action:'poll',...tx},mailbox)).data.linked,true);
 assert.equal((await DB.prepare("SELECT user_id FROM passport_identities WHERE subject='VerifiedAccount'").first()).user_id,'10022');
}));
test('registered external identity cannot be merged even when an old client sends mergeEmpty=true',t=>fixture(t,async({DB,env,post})=>{
 await DB.prepare("INSERT INTO users(id,nickname,created_at,updated_at) VALUES('10031','External',1,1)").run();
 const salt=genSalt();await DB.prepare("INSERT INTO users(id,email,password_salt,password_hash,nickname,created_at,updated_at) VALUES('10032','target@example.com',?,?,'Target',1,1)").bind(salt,await hashPassword('SecretPass123',salt)).run();
 await DB.prepare("INSERT INTO passport_identities VALUES('apple','related','Subject','10031',1)").run();
 const token=await signJwt({sub:'10032',tv:1},env.JWT_SECRET),verifier='c'.repeat(64);
 const begin=await post({action:'begin-link',provider:'apple',clientId:'limit-startup',password:'SecretPass123',exchangeHash:await identityHash(verifier)},token);assert.equal(begin.status,200);
 await DB.prepare('UPDATE passport_oauth_transactions SET identity_json=? WHERE id=?').bind(JSON.stringify({provider:'apple',namespace:'related',subject:'Subject'}),begin.data.transactionId).run();
 for(const mergeEmpty of [false,true]){const result=await post({action:'poll',transactionId:begin.data.transactionId,verifier,mergeEmpty},token);assert.equal(result.status,409);assert.equal(result.data.error,'identity_already_linked');assert.match(result.data.message,/delete that passport/);}
 assert.equal((await DB.prepare('SELECT COUNT(*) n FROM users').first()).n,2);assert.equal((await DB.prepare("SELECT user_id FROM passport_identities WHERE subject='Subject'").first()).user_id,'10031');
}));

test('native signed credential uses verifier, nonce and single-use completion before account creation',t=>fixture(t,async({env,post})=>{
 env.PASSPORT_NATIVE_APPLE_CLIENT_ID='web.client';
 const verifier='d'.repeat(64);
 const begin=await post({action:'begin',provider:'apple',clientId:'limitrss',nativePlatform:'ios',exchangeHash:await identityHash(verifier)});
 assert.equal(begin.status,200);assert.equal(begin.data.authorizationUrl,undefined);
 const tx={transactionId:begin.data.transactionId,verifier};
 const now=Math.floor(Date.now()/1000),a=b64({kid:'oauth-test',alg:'RS256'});
 async function token(nonce){const b=b64({iss:'https://appleid.apple.com',aud:'web.client',sub:'Native',iat:now,exp:now+300,nonce});const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(a+'.'+b));return a+'.'+b+'.'+Buffer.from(sig).toString('base64url');}
 assert.equal((await post({action:'native-authorize',...tx,verifier:'e'.repeat(64),idToken:await token(begin.data.nonce)})).status,400);
 assert.equal((await post({action:'native-authorize',...tx,idToken:await token(begin.data.nonce)})).status,200);
 assert.equal((await post({action:'native-authorize',...tx,idToken:await token(begin.data.nonce)})).status,400);
 assert.equal((await post({action:'poll',...tx})).data.error,'account_registration_required');
 assert.equal((await post({action:'create',...tx,nickname:'Native reader'})).status,200);
}));


test('Huawei PKCE binds in LimitRSS and signs in to the same Passport on Plaza',t=>fixture(t,async({DB,env,post,setHuaweiChallenge})=>{
 await DB.prepare("INSERT INTO users(id,nickname,created_at,updated_at) VALUES('10023','Reader',1,1)").run();
 const session=await signJwt({sub:'10023',tv:1},env.JWT_SECRET);
 async function authorize(action,clientId,verifier,token){
  const begin=await post({action,provider:'huawei',clientId,exchangeHash:await identityHash(verifier)},token);
  assert.equal(begin.status,200);
  const url=new URL(begin.data.authorizationUrl);
  assert.equal(url.searchParams.has('nonce'),false);
  assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  setHuaweiChallenge(url.searchParams.get('code_challenge'));
  const callbackUrl=new URL(url.searchParams.get('redirect_uri'));
  callbackUrl.search=new URLSearchParams({state:url.searchParams.get('state'),code:'test/+/='});
  assert.equal((await callback({env,request:new Request(callbackUrl)})).status,200);
  return post({action:'poll',transactionId:begin.data.transactionId,verifier},token);
 }
 const linked=await authorize('begin-link','limitrss','e'.repeat(64),session);
 assert.equal(linked.data.linked,true);
 const login=await authorize('begin','limit-startup','f'.repeat(64));
 assert.equal(login.status,200);
 assert.equal(login.data.user.uid,'10023');
 assert.match(login.data.token,/^[^.]+\.[^.]+\.[^.]+$/);
 assert.equal((await DB.prepare("SELECT COUNT(*) n FROM users").first()).n,1);
}));
