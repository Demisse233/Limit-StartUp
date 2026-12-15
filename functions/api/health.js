import {offlineGrant} from '../_lib/limitrss-membership.js';

// Fixed, non-account fixture. Never expose the token or accept caller-supplied
// claims. The public key must match the one pinned by the shipped client.
async function signingReady(env) {
  try {
    const key = await crypto.subtle.importKey('jwk', {
      kty:'OKP', crv:'Ed25519', x:'5R0tw518HoJpssesvMukH2Aqv4EMwrZWcuVSn_lZWoo',
    },'Ed25519',false,['verify']);
    const result = await offlineGrant(env,'health-only',{
      active:true, source:'Sandbox', plan:'lifetime', expiresAt:null,
      checkedAt:new Date().toISOString(),
    });
    if (!result.offlineGrant) return false;
    const [payload,sig] = result.offlineGrant.split('.');
    const bytes = Uint8Array.from(atob(sig.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
    return await crypto.subtle.verify('Ed25519',key,bytes,new TextEncoder().encode(payload));
  } catch { return false; }
}

// GET /api/health
export async function onRequestGet({request,env}) {
  const data = {ok:true,ts:Date.now()};
  if (request && new URL(request.url).searchParams.get('membership') === 'signing') {
    data.membershipSigning = await signingReady(env);
  }
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control':'no-store' }
  });
}
