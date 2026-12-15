import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {allowsPurchase, catalog, aggregatePurchases, publicPremiumUsers, resolveApplePurchase, membershipEndpoint, bindPurchase} from '../functions/_lib/limitrss-membership.js';
import {verifyOfferCodeProof} from '../functions/_lib/limitrss-apple-redemption.js';
const token='00000000-0000-4000-8000-000000000001';
const env={APPLE_IAP_ENVIRONMENT:'Sandbox',APPLE_IAP_ALLOW_SANDBOX:'true',LIMITRSS_IAP_ENABLED:'true',APPLE_IAP_MONTHLY_ID:'test.monthly',APPLE_IAP_YEARLY_ID:'test.yearly',
 APPLE_IAP_LIFETIME_ID:'test.lifetime',APPLE_IAP_BUNDLE_ID:'test.bundle',APPLE_IAP_PRIVATE_KEY:'test',
 APPLE_IAP_KEY_ID:'test',APPLE_IAP_ISSUER_ID:'test'};
const jws=data=>`unused.${Buffer.from(JSON.stringify(data)).toString('base64url')}.unused`;
const tx=(extra={})=>({bundleId:'test.bundle',environment:'Sandbox',transactionId:'123',
 originalTransactionId:'100',appAccountToken:token,inAppOwnershipType:'PURCHASED',
 productId:'test.monthly',type:'Auto-Renewable Subscription',expiresDate:Date.now()+60000,...extra});
const mockGet=(transaction,latest=transaction,status=1,renewal={})=>async(_env,_environment,path)=>
 path.startsWith('transactions/')?{signedTransactionInfo:jws(transaction)}:
 {data:[{lastTransactions:[{originalTransactionId:'100',status,
 signedTransactionInfo:jws(latest),signedRenewalInfo:jws(renewal)}]}]};
test('default is disabled and only a lifetime product is required',()=>{
 assert.equal(catalog({}).enabled,false);
 assert.equal(catalog(env).enabled,true);
 assert.equal(catalog({...env,APPLE_IAP_YEARLY_ID:undefined,APPLE_IAP_MONTHLY_ID:undefined}).enabled,true);
 assert.equal(catalog({...env,APPLE_IAP_LIFETIME_ID:undefined}).enabled,false);
});
test('old transaction resolves latest renewal and upgrade from Apple',async()=>{
 const latest=tx({transactionId:'456',productId:'test.yearly',expiresDate:Date.now()+86400000});
 const r=await resolveApplePurchase(env,'Sandbox','123',mockGet(tx(),latest));
 assert.equal(r.transactionId,'456');assert.equal(r.plan,'yearly');
});
test('billing grace comes only from fresh Apple subscription status',async()=>{
 const grace=Date.now()+7200000;
 const r=await resolveApplePurchase(env,'Sandbox','123',mockGet(tx({expiresDate:Date.now()-1}),tx({expiresDate:Date.now()-1}),4,{gracePeriodExpiresDate:grace}));
 assert.equal(r.expiresAt,grace);
});
test('revoked state, foreign bundle, environment and ownership are rejected',async()=>{
 const r=await resolveApplePurchase(env,'Sandbox','123',mockGet(tx(),tx({revocationDate:Date.now()}),5));
 assert.equal(r.revoked,true);
 for(const bad of [{bundleId:'attacker'},{environment:'Production'},{inAppOwnershipType:'FAMILY_SHARED'},
 {appAccountToken:null},{type:'Consumable'},{transactionId:'999'}]){
 await assert.rejects(resolveApplePurchase(env,'Sandbox','123',mockGet(tx(bad))));
 }
});
test('unknown product and account-token changes cannot transfer a purchase',async()=>{
 await assert.rejects(resolveApplePurchase(env,'Sandbox','123',mockGet(tx({productId:'unknown'}))));
 await assert.rejects(resolveApplePurchase(env,'Sandbox','123',mockGet(tx(),tx({appAccountToken:'00000000-0000-4000-8000-000000000002'}))),/account_conflict/);
});
test('lifetime dominates subscriptions; refunds do not erase unrelated grants',()=>{
 const now=Date.now();
 const monthly={plan:'monthly',expires_at:now+10000,revoked:0,checked_at:now};
 const life={plan:'lifetime',expires_at:null,revoked:0,checked_at:now};
 assert.equal(aggregatePurchases([monthly,life],now).plan,'lifetime');
 assert.equal(aggregatePurchases([monthly,{...life,revoked:1}],now).plan,'monthly');
 assert.equal(aggregatePurchases([{...life,checked_at:now-86400001}],now).active,true);
 assert.equal(aggregatePurchases([{...monthly,checked_at:now-86400001}],now).active,false);
 assert.equal(aggregatePurchases([{...monthly,expires_at:now}],now).active,false);
});
test('disabled endpoints never access DB or Apple',async()=>{
 const response=await membershipEndpoint('intent')({request:new Request('https://test/intent',{method:'POST'}),env:{}});
 assert.equal(response.status,503);assert.equal((await response.json()).error,'not_configured');
});
test('additive schema preserves users, enforces unique order ownership and allows deletion',async()=>{
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES (\'10001\'),(\'10002\');');
 const sql=await readFile(new URL('../migrations/20261203-limitrss-membership.sql',import.meta.url),'utf8');
 db.exec(sql);db.exec(sql);
 db.prepare('INSERT INTO limitrss_member_accounts VALUES(?,?,?)').run('10001',token,Date.now());
 const insert=db.prepare('INSERT INTO limitrss_member_purchases (environment,original_id,user_id,transaction_id,product_id,plan,expires_at,revoked,checked_at) VALUES(?,?,?,?,?,?,?,?,?)');
 insert.run('Sandbox','100','10001','123','test.monthly','monthly',Date.now()+10000,0,Date.now());
 assert.throws(()=>insert.run('Sandbox','100','10002','123','test.monthly','monthly',Date.now()+10000,0,Date.now()));
 db.prepare('DELETE FROM users WHERE id=?').run('10001');
 assert.equal(db.prepare('SELECT user_id FROM limitrss_member_purchases').get().user_id,null);
 assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n,1);
 db.close();
});

test('active monthly and yearly can convert to lifetime, with duplicate buys blocked', () => {
  for (const plan of ['monthly', 'yearly']) {
    const current = {active: true, plan};
    assert.equal(allowsPurchase(current, 'lifetime'), true);
    assert.equal(allowsPurchase(current, 'monthly'), false);
    assert.equal(allowsPurchase(current, 'yearly'), false);
  }
  for (const next of ['monthly', 'yearly', 'lifetime']) {
    assert.equal(allowsPurchase({active: true, plan: 'lifetime'}, next), false);
    assert.equal(allowsPurchase({active: false, plan: null}, next), true);
  }
});

test('public catalog only advertises lifetime even with legacy product IDs configured', async () => {
  const response = await membershipEndpoint('catalog')({
    request: new Request('https://test/catalog'),
    env,
  });
  assert.deepEqual(await response.json(), {
    enabled: true,
    products: {'test.lifetime': 'lifetime'},
  });
});


test('Plaza badges use only active production grants and degrade without the membership table', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const env = {DB: {prepare: sql => ({
      bind: (...values) => ({all: async () => ({results: db.prepare(sql).all(...values)})}),
    })}};
    assert.equal((await publicPremiumUsers(env, ['member'])).size, 0);
    db.exec('CREATE TABLE users(id TEXT PRIMARY KEY)');
    const addUser = db.prepare('INSERT INTO users VALUES (?)');
    for (const id of ['member','tester','refunded','expired']) addUser.run(id);
    db.exec(await readFile(new URL('../migrations/20261203-limitrss-membership.sql', import.meta.url), 'utf8'));
    const now = Date.now();
    const insert = db.prepare(`INSERT INTO limitrss_member_purchases
      (environment,original_id,user_id,transaction_id,product_id,plan,expires_at,revoked,checked_at)
      VALUES(?,?,?,?,?,?,?,?,?)`);
    insert.run('Production','1','member','1','lifetime','lifetime',null,0,now);
    insert.run('Sandbox','2','tester','2','lifetime','lifetime',null,0,now);
    insert.run('Production','3','refunded','3','lifetime','lifetime',null,1,now);
    insert.run('Production','4','expired','4','monthly','monthly',now-1,0,now);
    assert.deepEqual([...await publicPremiumUsers(env, ['member','tester','refunded','expired','member','deleted'])], ['member']);
  } finally { db.close(); }
});

test('only Apple-confirmed lifetime offer codes may arrive without an account token', async () => {
  const offer = tx({productId:'test.lifetime', type:'Non-Consumable', offerType:3, appAccountToken:undefined});
  const resolved = await resolveApplePurchase(env,'Sandbox','123',mockGet(offer));
  assert.equal(resolved.token,null);
  assert.equal(resolved.offerCode,true);
  for (const changed of [{offerType:2},{inAppOwnershipType:'FAMILY_SHARED'},{type:'Consumable'}]) {
    await assert.rejects(resolveApplePurchase(env,'Sandbox','123',mockGet({...offer,...changed})), /invalid_transaction/);
  }
  const fakeHeader = Buffer.from(JSON.stringify({alg:'ES256',x5c:['fake','fake','fake']})).toString('base64url');
  const fakePayload = Buffer.from(JSON.stringify({...offer,signedDate:Date.now()})).toString('base64url');
  assert.equal(await verifyOfferCodeProof(fakeHeader + '.' + fakePayload + '.fake','123','100','Sandbox','test.bundle','test.lifetime'), false);
});

test('a verified redemption reserves one owner and retries Apple after a partial failure', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('u1'),('u2')");
    db.exec(await readFile(new URL('../migrations/20261203-limitrss-membership.sql', import.meta.url), 'utf8'));
    const DB = {prepare:sql => ({bind:(...values) => ({
      run:async () => db.prepare(sql).run(...values),
      first:async () => db.prepare(sql).get(...values),
    })})};
    const record = {...await resolveApplePurchase(env,'Sandbox','123',mockGet(tx({
      productId:'test.lifetime',type:'Non-Consumable',offerType:3,appAccountToken:null,
    }))), checkedAt:Date.now()};
    const configuration = {...env,DB};
    let writes = 0;
    const put = async (_env, environment, path, body) => {
      assert.equal(environment,'Sandbox');
      assert.equal(path,'transactions/100/appAccountToken');
      assert.equal(body.appAccountToken,db.prepare('SELECT app_account_token FROM limitrss_member_accounts WHERE user_id=?').get('u1').app_account_token);
      if (++writes === 1) throw new Error('Apple unavailable');
    };
    const verify = async proof => proof === 'verified by fixture';
    await assert.rejects(bindPurchase(configuration,'u2',record,undefined,put,verify), /redemption_required/);
    assert.equal(db.prepare('SELECT count(*) AS n FROM limitrss_member_purchases').get().n,0);
    await assert.rejects(bindPurchase(configuration,'u1',{...record,revoked:true},'verified by fixture',put,verify), /redemption_required/);
    await assert.rejects(bindPurchase(configuration,'u1',record,'verified by fixture',put,verify), /Apple unavailable/);
    await assert.rejects(bindPurchase(configuration,'u2',record,'verified by fixture',put,verify), /account_conflict/);
    await bindPurchase(configuration,'u1',record,undefined,put,verify);
    assert.equal(writes,2);
    assert.equal(db.prepare('SELECT user_id FROM limitrss_member_purchases').get().user_id,'u1');
    db.prepare('DELETE FROM users WHERE id=?').run('u1');
    await assert.rejects(bindPurchase(configuration,'u2',record,'verified by fixture',put,verify), /account_conflict/);
    assert.equal(writes,2);
  } finally { db.close(); }
});

test('TestFlight and App Store purchases cannot cross environments, even with sandbox enabled', async () => {
  const live = {...env, APPLE_IAP_ENVIRONMENT:'Production'};
  const lifetime = {productId:'test.lifetime',type:'Non-Consumable'};
  for (const [config, wrong] of [[live,'Sandbox'], [env,'Production']]) {
    let requests = 0;
    await assert.rejects(resolveApplePurchase(config,wrong,'123',async () => {requests++;}),/invalid_environment/);
    assert.equal(requests,0);
    await assert.rejects(bindPurchase(config,'tester',{environment:wrong}),/invalid_environment/);
    const mode = config.APPLE_IAP_ENVIRONMENT;
    const record = await resolveApplePurchase(config,mode,'123',mockGet(tx({...lifetime,environment:mode})));
    assert.equal(record.environment,mode);
    assert.equal(record.plan,'lifetime');
  }
  assert.equal(catalog({...env,APPLE_IAP_ALLOW_SANDBOX:'false'}).enabled,false);
  assert.equal(catalog({...env,APPLE_IAP_ENVIRONMENT:'invalid'}).enabled,false);
});

test('TestFlight prefers valid paid access and only falls back to isolated test orders', async () => {
  const {preferredEntitlement} = await import('../functions/_lib/limitrss-membership.js');
  const live = new DatabaseSync(':memory:');
  const testStore = new DatabaseSync(':memory:');
  const binding = db => ({prepare:sql => ({bind:(...args) => ({
    all:async () => ({results:db.prepare(sql).all(...args)}),
  })})});
  try {
    live.exec("CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('u1')");
    live.exec(await readFile('migrations/20261203-limitrss-membership.sql','utf8'));
    testStore.exec(await readFile('config/limitrss-sandbox.sql','utf8'));
    const primary = {...env,APPLE_IAP_ENVIRONMENT:'Production',DB:binding(live),
      LIMITRSS_IAP_SANDBOX_ENABLED:'true',LIMITRSS_IAP_SANDBOX_DB:binding(testStore)};
    const insert = (db,mode,plan) => db.prepare(`INSERT INTO limitrss_member_purchases
      (environment,original_id,user_id,transaction_id,product_id,plan,expires_at,checked_at)
      VALUES(?,'100','u1','123','test',?,?,?)`).run(mode,plan,plan==='monthly'?Date.now()+60000:null,Date.now());
    assert.throws(()=>insert(testStore,'Production','monthly'),/CHECK/);
    insert(testStore,'Sandbox','lifetime');
    assert.equal((await preferredEntitlement(primary,'u1')).active,false);
    assert.equal((await preferredEntitlement(primary,'u1',true)).plan,'lifetime');
    assert.equal((await preferredEntitlement(primary,'u1',true)).source,'Sandbox');
    assert.equal((await preferredEntitlement(primary,'u2',true)).active,false);
    assert.equal((await preferredEntitlement({...primary,LIMITRSS_IAP_SANDBOX_ENABLED:'false'},'u1',true)).active,false);
    insert(live,'Production','monthly');
    assert.equal((await preferredEntitlement(primary,'u1',true)).plan,'monthly');
    assert.equal((await preferredEntitlement(primary,'u1',true)).source,'Production');
    assert.equal((await preferredEntitlement({...primary,LIMITRSS_IAP_SANDBOX_DB:null},'u1',true)).plan,'monthly');
    live.exec('UPDATE limitrss_member_purchases SET revoked=1');
    assert.equal((await preferredEntitlement(primary,'u1',true)).plan,'lifetime');
    assert.equal((await preferredEntitlement(primary,'u1')).active,false);
    testStore.exec('UPDATE limitrss_member_purchases SET revoked=1');
    assert.equal((await preferredEntitlement(primary,'u1',true)).active,false);
  } finally {live.close();testStore.close();}
});

test('Apple lookup works in workerd and rejects redirects without forwarding credentials', async () => {
  const {Miniflare, convertV4MiniflareOptions} = await import('miniflare');
  const {build} = await import('esbuild');
  const {generateKeyPairSync} = await import('node:crypto');
  const key = generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'pem'});
  const script = (await build({
    stdin:{resolveDir:process.cwd(), contents:`
      import {resolveApplePurchase} from './functions/_lib/limitrss-membership.js';
      export default {async fetch(request, env) {
        try {
          const record = await resolveApplePurchase(env,'Sandbox','123');
          return new Response(record.plan);
        } catch (e) { return new Response(e.code || 'unexpected', {status:503}); }
      }};`},
    bundle:true,format:'esm',write:false,
  })).outputFiles[0].text;
  const urls = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules:true, script, compatibilityDate:'2026-06-15',
    bindings:{...env,APPLE_IAP_PRIVATE_KEY:key},
    outboundService:async request => {
      urls.push(request.url);
      if (urls.length === 2) return Response.redirect('https://example.invalid/');
      return Response.json({signedTransactionInfo:jws(tx({type:'Non-Consumable',productId:'test.lifetime'}))});
    },
  }));
  try {
    assert.equal(await (await mf.dispatchFetch('http://localhost/')).text(),'lifetime');
    assert.equal(await (await mf.dispatchFetch('http://localhost/')).text(),'apple_unavailable');
    assert.deepEqual(urls,Array(2).fill('https://api.storekit-sandbox.apple.com/inApps/v1/transactions/123'));
  } finally { await mf.dispose(); }
});

test('offline grants bind user, environment and bounded validity; signing failure leaves online access intact', async () => {
  const {offlineGrant} = await import('../functions/_lib/limitrss-membership.js');
  const pair = await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
  const config = {LIMITRSS_GRANT_SIGNING_KEY_V1: Buffer.from(
    await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')};
  const now = Date.now();
  for (const source of ['Sandbox','Production']) {
    for (const plan of ['monthly','lifetime']) {
      const grant = {source,plan,active:true,checkedAt:new Date(now).toISOString(),
        expiresAt:plan==='monthly'?new Date(now+60000).toISOString():null};
      const response = await offlineGrant(config,10001,grant,now);
      const [payload,sig] = response.offlineGrant.split('.');
      const claims = JSON.parse(Buffer.from(payload,'base64url'));
      assert.equal(claims.uid,'10001');
      assert.equal(claims.source,source);
      assert.equal(claims.until,now+(plan==='monthly'?60000:72*3600000));
      const verify = value=>crypto.subtle.verify('Ed25519',pair.publicKey,Buffer.from(sig,'base64url'),Buffer.from(value));
      assert.equal(await verify(payload),true);
      assert.equal(await verify(payload+'X'),false);
      assert.equal((await offlineGrant(config,10001,{...grant,active:false})).offlineGrant,undefined);
      assert.deepEqual(await offlineGrant({},10001,grant),grant);
    }
  }
});
