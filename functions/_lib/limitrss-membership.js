import {getAuthUser, json, err} from './db.js';
import {verifyOfferCodeProof} from './limitrss-apple-redemption.js';
import {accountOperation} from './account-operation.js';

export class MembershipError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}
const fail = (code, status) => { throw new MembershipError(code, status); };
const idPattern = /^\d{1,32}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encode = bytes => btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const text64 = value => encode(new TextEncoder().encode(JSON.stringify(value)));
function decodePayload(jws) {
  // This is parsing ONLY. Never use client/webhook JWS payload as authority.
  try {
    if (typeof jws !== 'string' || jws.length > 64 * 1024) fail('invalid_transaction');
    const parts = jws.split('.');
    if (parts.length !== 3) fail('invalid_transaction');
    return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch { fail('invalid_transaction'); }
}

// Each store route serves one namespace, including restores and notification retries.
function purchaseEnvironment(env) {
  const mode = env.APPLE_IAP_ENVIRONMENT ?? 'Production';
  if (mode === 'Production') return mode;
  if (mode === 'Sandbox' && env.APPLE_IAP_ALLOW_SANDBOX === 'true') return mode;
  return null;
}

function checkEnvironment(env, environment) {
  if (!environment || environment !== purchaseEnvironment(env)) fail('invalid_environment', 403);
}

export function catalog(env) {
  const products = Object.fromEntries([
    [env.APPLE_IAP_MONTHLY_ID, 'monthly'], [env.APPLE_IAP_YEARLY_ID, 'yearly'],
    [env.APPLE_IAP_LIFETIME_ID, 'lifetime'],
  ].filter(([id]) => typeof id === 'string' && /^[a-zA-Z0-9._-]{3,150}$/.test(id)));
  return {enabled: env.LIMITRSS_IAP_ENABLED === 'true' && !!purchaseEnvironment(env) && products[env.APPLE_IAP_LIFETIME_ID] === 'lifetime' &&
    !!env.APPLE_IAP_PRIVATE_KEY && !!env.APPLE_IAP_KEY_ID && !!env.APPLE_IAP_ISSUER_ID &&
    !!env.APPLE_IAP_BUNDLE_ID, products};
}

async function boundedJson(response, limit = 256 * 1024) {
  if (!response.body) fail('invalid_request');
  const reader = response.body.getReader();
  const chunks = []; let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) fail('request_too_large', 413);
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder().decode(bytes));
  } finally { await reader.cancel().catch(() => {}); }
}

async function authorization(env) {
  const now = Math.floor(Date.now() / 1000);
  const header = text64({alg:'ES256', kid:env.APPLE_IAP_KEY_ID, typ:'JWT'});
  const body = text64({iss:env.APPLE_IAP_ISSUER_ID, iat:now, exp:now+300,
    aud:'appstoreconnect-v1', bid:env.APPLE_IAP_BUNDLE_ID});
  const pem = env.APPLE_IAP_PRIVATE_KEY.replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    {name:'ECDSA', namedCurve:'P-256'}, false, ['sign']);
  const signature = await crypto.subtle.sign({name:'ECDSA', hash:'SHA-256'}, key,
    new TextEncoder().encode(`${header}.${body}`));
  return `${header}.${body}.${encode(new Uint8Array(signature))}`;
}

// Authority is a fresh authenticated HTTPS request to Apple's fixed API, NOT
// a locally decoded client or notification JWS. No user-supplied URLs allowed.
async function appleRequest(env, environment, path, body) {
  checkEnvironment(env, environment);
  const host = environment === 'Production' ? 'api.storekit.apple.com' : 'api.storekit-sandbox.apple.com';
  const response = await fetch(`https://${host}/inApps/v1/${path}`, {
    method:body ? 'PUT' : 'GET',
    headers:{Authorization:`Bearer ${await authorization(env)}`, ...(body && {'Content-Type':'application/json'})},
    body:body && JSON.stringify(body),
    // workerd rejects redirect: 'error'. Never forward the Apple bearer token.
    redirect:'manual', signal:AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    console.log(JSON.stringify({module:'membership',event:'apple_request',environment,status:response.status}));
    fail('apple_unavailable', 503);
  }
  if (body) {
    await response.body?.cancel();
    return;
  }
  return boundedJson(response);
}

export function appleGet(env, environment, path) {
  return appleRequest(env, environment, path);
}

function transactionRecord(env, environment, tx, plan, grace = null) {
  const offerCode = plan === 'lifetime' && tx.offerType === 3;
  if (tx.bundleId !== env.APPLE_IAP_BUNDLE_ID || tx.environment !== environment ||
      !idPattern.test(tx.transactionId) || !idPattern.test(tx.originalTransactionId) ||
      (!(offerCode && tx.appAccountToken == null) && !uuid.test(tx.appAccountToken ?? '')) ||
      tx.inAppOwnershipType !== 'PURCHASED' ||
      (plan === 'lifetime' ? tx.type !== 'Non-Consumable' : tx.type !== 'Auto-Renewable Subscription')) {
    fail('invalid_transaction');
  }
  if (plan !== 'lifetime' && !Number.isSafeInteger(tx.expiresDate)) fail('invalid_transaction');
  return {environment, originalId:tx.originalTransactionId, transactionId:tx.transactionId,
    token:tx.appAccountToken?.toLowerCase() ?? null, productId:tx.productId, plan,
    offerCode,
    expiresAt:plan === 'lifetime' ? null : Math.max(tx.expiresDate, grace ?? 0),
    revoked:tx.revocationDate != null};
}

export async function resolveApplePurchase(env, environment, transactionId, get = appleGet) {
  checkEnvironment(env, environment);
  if (!idPattern.test(transactionId ?? '')) fail('invalid_transaction');
  const response = await get(env, environment, `transactions/${transactionId}`);
  const tx = decodePayload(response.signedTransactionInfo);
  if (tx.transactionId !== transactionId) fail('invalid_transaction');
  const products = catalog(env).products;
  const plan = products[tx.productId];
  if (!plan) fail('unknown_product');
  const base = transactionRecord(env, environment, tx, plan);
  if (plan === 'lifetime') return base;
  // An old receipt must never overwrite the latest upgrade, renewal or refund.
  const statuses = await get(env, environment, `subscriptions/${base.originalId}`);
  const candidates = (statuses.data ?? []).flatMap(group => group.lastTransactions ?? []);
  const matches = [];
  for (const status of candidates) {
    if (status.originalTransactionId !== base.originalId) continue;
    const latest = decodePayload(status.signedTransactionInfo);
    const latestPlan = products[latest.productId];
    if (!latestPlan || latestPlan === 'lifetime') continue;
    const renewal = decodePayload(status.signedRenewalInfo);
    const grace = status.status === 4 && Number.isSafeInteger(renewal.gracePeriodExpiresDate)
      ? renewal.gracePeriodExpiresDate : null;
    const record = transactionRecord(env, environment, latest, latestPlan, grace);
    if (record.originalId !== base.originalId || record.token !== base.token) fail('account_conflict', 409);
    if (status.status === 5) record.revoked = true;
    matches.push(record);
  }
  if (matches.length !== 1) fail('apple_unavailable', 503);
  return matches[0];
}

export function aggregatePurchases(rows, now = Date.now()) {
  const eligible = rows.filter(row => !row.revoked &&
    (row.plan === 'lifetime' || (row.checked_at > now-24*3600000 && row.expires_at > now)));
  eligible.sort((a,b) => (b.plan === 'lifetime')-(a.plan === 'lifetime') || (b.expires_at??0)-(a.expires_at??0));
  const row = eligible[0];
  return {key:'limitrss.member', active:!!row, plan:row?.plan ?? null,
    expiresAt:row && row.plan !== 'lifetime' ? new Date(row.expires_at).toISOString() : null,
    checkedAt:new Date(row?.checked_at ?? now).toISOString()};
}

// Public identity decoration uses the last verified production grant only.
export async function publicPremiumUsers(env, userIds) {
  const ids = [...new Set(userIds.filter(id => id && id !== 'deleted').map(String))];
  if (!ids.length) return new Set();
  const started = Date.now();
  try {
    const now = Date.now();
    const {results} = await (env.LIMITRSS_DB ?? env.DB).prepare(
      `SELECT DISTINCT user_id FROM limitrss_member_purchases
       WHERE user_id IN (${ids.map(() => '?').join(',')})
         AND environment = 'Production' AND revoked = 0
         AND (plan = 'lifetime' OR (expires_at > ? AND checked_at > ?))`,
    ).bind(...ids, now, now - 24 * 3600000).all();
    console.log(JSON.stringify({module:'membership',event:'badge_lookup',result:'success',durationMs:Date.now()-started}));
    return new Set(results.map(row => String(row.user_id)));
  } catch {
    console.log(JSON.stringify({module:'membership',event:'badge_lookup',result:'failed',reason:'entitlements_unavailable',durationMs:Date.now()-started}));
    return new Set();
  }
}

export function allowsPurchase(current, requestedPlan) {
  return !current.active ||
    (requestedPlan === 'lifetime' && ['monthly', 'yearly'].includes(current.plan));
}

async function tokenFor(env, userId) {
  await (env.LIMITRSS_DB ?? env.DB).prepare('INSERT OR IGNORE INTO limitrss_member_accounts(user_id,app_account_token,created_at) VALUES(?,?,?)')
    .bind(userId,crypto.randomUUID(),Date.now()).run();
  return (await (env.LIMITRSS_DB ?? env.DB).prepare('SELECT app_account_token FROM limitrss_member_accounts WHERE user_id=?').bind(userId).first()).app_account_token;
}

async function storePurchase(env, record, userId) {
  // Conditional upsert cannot transfer an existing subscription to another UID.
  await (env.LIMITRSS_DB ?? env.DB).prepare(`INSERT INTO limitrss_member_purchases
    (environment,original_id,user_id,transaction_id,product_id,plan,expires_at,revoked,checked_at)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(provider,environment,original_id) DO UPDATE SET
    transaction_id=excluded.transaction_id,product_id=excluded.product_id,plan=excluded.plan,
    expires_at=excluded.expires_at,revoked=excluded.revoked,checked_at=excluded.checked_at
    WHERE limitrss_member_purchases.user_id=excluded.user_id AND limitrss_member_purchases.checked_at<=excluded.checked_at`)
    .bind(record.environment,record.originalId,userId,record.transactionId,record.productId,
      record.plan,record.expiresAt,record.revoked?1:0,record.checkedAt).run();
  const owner = await purchaseOwner(env, record.environment, record.originalId);
  if (String(owner?.user_id) !== String(userId)) fail('account_conflict',409);
}

function purchaseOwner(env, environment, originalId) {
  return (env.LIMITRSS_DB ?? env.DB).prepare("SELECT user_id FROM limitrss_member_purchases WHERE provider='apple' AND environment=? AND original_id=?")
    .bind(environment,originalId).first();
}

export async function bindPurchase(env, userId, record, proof, put = appleRequest, verify = verifyOfferCodeProof) {
  checkEnvironment(env, record.environment);
  const token = await tokenFor(env,userId);
  if (record.token != null && record.token !== token) fail('account_conflict',409);
  if (record.token == null) {
    const owner = await purchaseOwner(env,record.environment,record.originalId);
    if (owner && String(owner.user_id) !== String(userId)) fail('account_conflict',409);
    if (!owner && (record.revoked || !record.offerCode || !await verify(
      proof, record.transactionId, record.originalId, record.environment, env.APPLE_IAP_BUNDLE_ID, record.productId,
    ))) fail('redemption_required',409);
  }
  // Reserve ownership before updating Apple. Parallel claims and retries
  // can never write another Limit account's token to this order.
  await storePurchase(env,record,userId);
  if (record.token == null && !record.revoked) {
    await put(env,record.environment,`transactions/${record.originalId}/appAccountToken`,{appAccountToken:token});
  }
}

async function purchases(env, userId) {
  // Production and sandbox identities are never aggregated together.
  const environment = purchaseEnvironment(env);
  if (!environment) return [];
  const {results} = await (env.LIMITRSS_DB ?? env.DB).prepare('SELECT * FROM limitrss_member_purchases WHERE user_id=? AND environment=? LIMIT 16')
    .bind(userId,environment).all();
  return results;
}

async function budget(env, scope, limit) {
  const now = Date.now();
  await (env.LIMITRSS_DB ?? env.DB).prepare(`INSERT INTO limitrss_member_budgets(scope,window_start,count) VALUES(?,?,1)
    ON CONFLICT(scope) DO UPDATE SET
    count=CASE WHEN window_start<? THEN 1 ELSE count+1 END,
    window_start=CASE WHEN window_start<? THEN excluded.window_start ELSE window_start END`)
    .bind(scope,now,now-60000,now-60000).run();
  const row = await (env.LIMITRSS_DB ?? env.DB).prepare('SELECT count FROM limitrss_member_budgets WHERE scope=?').bind(scope).first();
  if (row.count > limit) fail('rate_limited',429);
}

async function readEntitlement(env,userId) {
  const rows = await purchases(env,userId);
  let changed = false;
  if (!catalog(env).enabled) return aggregatePurchases(rows);
  for (const row of rows) {
    if (row.provider !== 'apple' || row.checked_at > Date.now()-15*60000) continue;
    const checkedAt = Date.now();
    try {
      const record = await resolveApplePurchase(env,row.environment,row.transaction_id);
      const token = await tokenFor(env,userId);
      if (record.originalId !== row.original_id || (record.token != null && record.token !== token)) fail('account_conflict',409);
      await storePurchase(env,{...record,checkedAt},userId);
      changed = true;
    } catch (error) {
      // A bounded cached grant remains available during Apple outages;
      // never extend its checked_at timestamp on failure.
      if (error.code === 'account_conflict') throw error;
    }
  }
  return aggregatePurchases(changed ? await purchases(env,userId) : rows);
}

// Never select a store from a request body. TestFlight shares authentication
// with production, but uses a separate binding for every sandbox write.
function sandboxStore(primary) {
  const DB = primary.LIMITRSS_IAP_SANDBOX_DB;
  if (primary.LIMITRSS_IAP_SANDBOX_ENABLED !== 'true' || !DB || DB === (primary.LIMITRSS_DB ?? primary.DB) ||
      purchaseEnvironment(primary) !== 'Production') return null;
  return {...primary, LIMITRSS_DB:DB, APPLE_IAP_ENVIRONMENT:'Sandbox',
    APPLE_IAP_ALLOW_SANDBOX:'true', LIMITRSS_IAP_ENABLED:'true'};
}

export async function preferredEntitlement(primary,userId,sandbox = false) {
  const live = {...await readEntitlement(primary,userId), source:purchaseEnvironment(primary)};
  if (live.active || !sandbox) return live;
  const test = sandboxStore(primary);
  return test && catalog(test).enabled
    ? {...await readEntitlement(test,userId), source:'Sandbox'} : live;
}

// The signed snapshot is only for local offline use. Never accept it as
// authentication or as evidence of a transaction on any endpoint.
export async function offlineGrant(env,userId,current,now = Date.now()) {
  if (!current.active) return current;
  const started = Date.now();
  try {
    const source = current.source;
    if (!['Sandbox','Production'].includes(source)) throw new Error();
    const secret = env.LIMITRSS_GRANT_SIGNING_KEY_V1;
    if (!secret || secret.length > 256) throw new Error();
    const until = current.plan === 'lifetime' ? now + 72*3600000 :
      Math.min(Date.parse(current.checkedAt) + 24*3600000, Date.parse(current.expiresAt));
    if (!(until > now)) return current;
    const data = text64({aud:'limitrss.offline.v1',uid:String(userId),source,
      issued:now,until,active:true,plan:current.plan,expiresAt:current.expiresAt,
      checkedAt:current.checkedAt});
    const key = await crypto.subtle.importKey('pkcs8',
      Uint8Array.from(atob(secret),c=>c.charCodeAt(0)), 'Ed25519',false,['sign']);
    const signature = await crypto.subtle.sign('Ed25519',key,new TextEncoder().encode(data));
    return {...current,offlineGrant:data+'.'+encode(new Uint8Array(signature))};
  } catch {
    // Signing outages must not turn a completed purchase into a failed payment.
    console.warn(JSON.stringify({module:'membership',event:'offline_sign',result:'failed',
      reason:'signing_unavailable',durationMs:Date.now()-started}));
    return current;
  }
}

async function grantResponse(primary,userId,current,env) {
  const response = json(await offlineGrant(primary,userId,current),200,env);
  response.headers.set('Cache-Control','private, no-store');
  return response;
}

export const membershipEndpoint = (operation,sandbox = false) => accountOperation(
  `membership_${sandbox ? 'sandbox_' : ''}${operation}`, async context => {
  const {request,env:primary} = context;
  const store = sandbox ? sandboxStore(primary) : primary;
  const env = store ?? primary;
  try {
    if (!store && operation !== 'entitlements') fail('not_configured',503);
    const config = catalog(env);
    if (operation === 'catalog') {
      const products = Object.fromEntries(
        Object.entries(config.products).filter(([, plan]) => plan === 'lifetime'),
      );
      return json({enabled: config.enabled, products},200,env);
    }
    if (!config.enabled && operation !== 'entitlements') fail('not_configured',503);
    if (operation === 'notifications') {
      // Payload is untrusted: use it solely as a hint to refresh an ALREADY
      // bound order from Apple. Ignore notification claims about payment state.
      await budget(env,'apple_notifications',60);
      const body = await boundedJson(request,64*1024);
      const hint = decodePayload(body.signedPayload);
      if (!hint.data?.signedTransactionInfo) return json({received:true},200,env);
      const tx = decodePayload(hint.data.signedTransactionInfo);
      if (!idPattern.test(tx.transactionId ?? '') || !idPattern.test(tx.originalTransactionId ?? '')) fail('invalid_transaction');
      const environment = tx.environment;
      checkEnvironment(env, environment);
      const owner = await purchaseOwner(env,environment,tx.originalTransactionId);
      if (owner?.user_id != null) {
        const checkedAt = Date.now();
        const record = await resolveApplePurchase(env,environment,tx.transactionId);
        const account = await (env.LIMITRSS_DB ?? env.DB).prepare('SELECT app_account_token FROM limitrss_member_accounts WHERE user_id=?').bind(owner.user_id).first();
        if (record.originalId !== tx.originalTransactionId ||
            (record.token != null && record.token !== account?.app_account_token)) fail('account_conflict',409);
        await storePurchase(env,{...record,checkedAt},owner.user_id);
      }
      return json({received:true},200,env);
    }
    const user = await getAuthUser(request,primary,'limitrss');
    if (!user) fail('unauthorized',401);
    await budget(env,`member:${user.id}`,30);
    if (operation === 'entitlements') {
      const current = await preferredEntitlement(primary,user.id,sandbox);
      return grantResponse(primary,user.id,current,env);
    }
    const body = await boundedJson(request,64*1024);
    if (operation === 'intent') {
      if (!Object.hasOwn(config.products, body.productId)) fail('unknown_product');
      const requestedPlan = config.products[body.productId];
      if (requestedPlan !== 'lifetime') fail('unknown_product');
      const current = sandbox ? await preferredEntitlement(primary,user.id,true) : aggregatePurchases(await purchases(env,user.id));
      if (!allowsPurchase(current, requestedPlan)) fail('already_active',409);
      return json({appAccountToken:await tokenFor(env,user.id)},200,env);
    }
    const checkedAt = Date.now();
    const record = await resolveApplePurchase(env,body.environment,body.transactionId);
    await bindPurchase(env,user.id,{...record,checkedAt},body.redemptionProof);
    const current = sandbox ? await preferredEntitlement(primary,user.id,true) : aggregatePurchases(await purchases(env,user.id));
    return grantResponse(primary,user.id,
      sandbox ? current : {...current,source:purchaseEnvironment(env)},env);
  } catch (error) {
    if (error instanceof MembershipError) return err(error.code,error.code,error.status,env);
    throw error;
  }
});
