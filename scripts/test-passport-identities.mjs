import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const {verifyIdentityToken,identityHash,bindIdentity,identityConfig}=await import('../functions/_lib/passport-identity.js');
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'test',alg:'RS256',use:'sig'};
const env={PASSPORT_APPLE_CLIENTS:JSON.stringify({'ios.app':'related-group','web.app':'related-group'}),PASSPORT_HUAWEI_CLIENTS:JSON.stringify({'harmony.app':'developer'})};
const b64=v=>Buffer.from(typeof v==='string'?v:JSON.stringify(v)).toString('base64url');
async function token(changes={},header={}){
 const a=b64({alg:'RS256',kid:'test',...header}),b=b64({iss:'https://appleid.apple.com',aud:'ios.app',sub:'subject',iat:1000,exp:1500,nonce:'server-nonce',...changes});
 return a+'.'+b+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(a+'.'+b))).toString('base64url');
}
const options={now:1100,keys:async()=>[jwk]};const nonce=await identityHash('server-nonce');
test('Apple app and website map to configured group; emails do not affect identity',async()=>{
 for(const aud of ['ios.app','web.app'])assert.deepEqual(await verifyIdentityToken(env,'apple',await token({aud,email:'different@example.com'}),nonce,options),{provider:'apple',namespace:'related-group',subject:'subject',issuer:'https://appleid.apple.com'});
});
test('Huawei signed sub maps to developer-scoped UnionID',async()=>{
 const identity=await verifyIdentityToken(env,'huawei',await token({iss:'https://accounts.huawei.com',aud:'harmony.app',sub:'UnionID'}),nonce,options);
 assert.equal(identity.subject,'UnionID');assert.equal(identity.namespace,'developer');
});
for(const [name,changes,header] of [
 ['untrusted audience',{aud:'attacker'}],['wrong issuer',{iss:'https://attacker.test'}],['expired',{exp:1100}],['future issuance',{iat:1200}],['stale issuance',{iat:1}],['wrong nonce',{nonce:'attacker'}],['missing nonce',{nonce:null}],['future not-before',{nbf:1300}],['wrong authorized party',{azp:'attacker'}],['algorithm confusion',{}, {alg:'HS256'}],['unrecognized critical header',{}, {crit:['custom']}]
])test('reject '+name,async()=>assert.rejects(verifyIdentityToken(env,'apple',await token(changes,header),nonce,options),/identity_token_invalid/));
test('signature tampering rejected',async()=>{
 const t=await token();const [a,b,c]=t.split('.');await assert.rejects(verifyIdentityToken(env,'apple',a+'.'+b64({...JSON.parse(Buffer.from(b,'base64url')),sub:'attacker'})+'.'+c,nonce,options),/identity_token_invalid/);
});
test('missing configuration fails closed',()=>assert.throws(()=>identityConfig({},'apple'),/identity_not_configured/));
test('binding is idempotent and never reassigns an existing identity',async()=>{
 let owner;const db={prepare:sql=>({bind:(...args)=>({run:async()=>{owner??=args[3];},first:async()=>({user_id:owner})})})};
 const i={provider:'apple',namespace:'group',subject:'caseSensitive'};
 await bindIdentity({DB:db},'10001',i);await bindIdentity({DB:db},'10001',i);
 await assert.rejects(bindIdentity({DB:db},'10002',i),/identity_already_linked/);assert.equal(owner,'10001');
});
