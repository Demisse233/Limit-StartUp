import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {getPlatformProxy} from 'wrangler';
import {SCHEMA_SQL} from '../functions/_lib/db.js';
import {onRequestPost as operation} from '../functions/api/auth/oauth/index.js';
import {onRequest as callback} from '../functions/api/auth/oauth/callback.js';
import {identityHash} from '../functions/_lib/passport-identity.js';
import {genSalt,hashPassword} from '../functions/_lib/crypto.js';
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'oauth-test',alg:'RS256',use:'sig'};
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
async function fixture(t,fn){
 const proxy=await getPlatformProxy({configPath:'wrangler.toml',persist:false});
 try{
  const DB=proxy.env.DB;
  let sql=SCHEMA_SQL.replace(/(email TEXT UNIQUE|password_salt TEXT|password_hash TEXT) NOT NULL/g,'$1');
  for(const file of ['20261029-app-sessions.sql','20261119-passport-identities.sql','20261120-passport-oauth.sql'])sql+='\n'+await readFile(new URL('../migrations/'+file,import.meta.url),'utf8');
  for(const statement of sql.replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(statement).run();
  const env={DB,JWT_SECRET:'local-test-secret',PASSPORT_APPLE_CLIENTS:'{"web.client":"related"}',PASSPORT_OAUTH_APPLE_CLIENT_ID:'web.client',PASSPORT_OAUTH_APPLE_CLIENT_SECRET:'mock-secret'};
  let nonce,subject='Subject';let exchanges=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
   if(String(url)==='https://appleid.apple.com/auth/keys')return Response.json({keys:[jwk]});
   assert.equal(String(url),'https://appleid.apple.com/auth/token');assert.equal(options.redirect,'error');
   const now=Math.floor(Date.now()/1000),a=b64({kid:'oauth-test',alg:'RS256'}),b=b64({iss:'https://appleid.apple.com',aud:'web.client',sub:subject,iat:now,exp:now+300,nonce});
   const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(a+'.'+b));exchanges++;
   return Response.json({id_token:a+'.'+b+'.'+Buffer.from(signature).toString('base64url')});
  });
  const post=async body=>{
   const response=await operation({env,request:new Request('https://site/api/auth/oauth',{method:'POST',headers:{'Content-Type':'application/json','Accept-Language':'en'},body:JSON.stringify(body)})});
   return {status:response.status,data:await response.json()};
  };
  async function begin(clientId='limitrss'){
   const verifier='a'.repeat(64),r=await post({action:'begin',provider:'apple',clientId,exchangeHash:await identityHash(verifier)});assert.equal(r.status,200);
   const url=new URL(r.data.authorizationUrl);nonce=url.searchParams.get('nonce');
   return {transactionId:r.data.transactionId,verifier,state:url.searchParams.get('state')};
  }
  async function authorize(tx){return callback({env,request:new Request('https://site/api/auth/oauth/callback',{method:'POST',body:new URLSearchParams({state:tx.state,code:'private-code'})})});}
  await fn({DB,post,begin,authorize,setSubject:s=>subject=s,exchanges:()=>exchanges});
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
 const token=await oauthClientSecret(env,'apple'),[header,payload,signature]=token.split('.');const claims=JSON.parse(Buffer.from(payload,'base64url'));
 assert.equal(claims.sub,'web.client');assert.equal(claims.aud,'https://appleid.apple.com');assert.equal(claims.exp-claims.iat,300);
 assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key.publicKey,Buffer.from(signature,'base64url'),new TextEncoder().encode(header+'.'+payload)),true);
});
