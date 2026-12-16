import { CNB_BASE, releaseManifest, RELEASE_REPO, PLATFORM_VARIANTS, resolvePackage } from '../../limitrss/src/downloads.mjs';
// Keep a last-known-good copy for outages without writing to KV.
export async function loadManifest(context) {
  const {request, env} = context;
  const cache = globalThis.caches?.default;
  if (!cache) return snapshot(env, request);
  const key = new Request(new URL('/limitrss/.cache/cnb-v1', request.url));
  function remember(manifest, ttl) {
    const checked = Date.now();
    context.waitUntil(cache.put(key, Response.json({checked, manifest}, {
      headers: {'Cache-Control': 'public, max-age=' + ttl},
    })).catch(() => console.warn('CNB cache write failed')));
    return manifest;
  }
  let previous, base;
  const started = Date.now();
  try {
    previous = await (await cache.match(key))?.json();
    if (previous && started - previous.checked < 300000) return previous.manifest;
    base = await snapshot(env, request);
    const response = await fetch(CNB_BASE, {
      headers: {Accept: 'application/vnd.cnb.api+json'},
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error('HTTP ' + response.status);
    const releases = await response.json();
    if (!Array.isArray(releases)) throw Error('Invalid CNB release list');
    const manifest = releaseManifest(null, new Date(), releases, base);
    if (!Object.keys(manifest.providers.cnb).length) throw Error('No published CNB packages');
    console.log('CNB refresh', Object.keys(manifest.providers.cnb)[0], Date.now() - started);
    return remember(manifest, 86400);
  } catch (error) {
    console.warn('CNB refresh failed', error.message, Date.now() - started);
    const manifest = previous?.manifest ?? base ?? await snapshot(env, request);
    return remember({...manifest, stale: true}, 60);
  }
}

async function snapshot(env, request) {
  const response = await env.ASSETS.fetch(new Request(new URL('/limitrss/data/downloads.json', request.url)));
  if (!response.ok) throw new Error('Public download snapshot unavailable');
  const manifest = await response.json();
  if (manifest.repo !== RELEASE_REPO || !manifest.versions) throw new Error('Invalid download snapshot');
  return manifest;
}
export function jsonResponse(data, request, status = 200) {
  return new Response(request.method === 'HEAD' ? null : JSON.stringify(data), {status, headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=60',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'X-Content-Type-Options': 'nosniff',
  }});
}
export async function manifestResponse(context) {
  try { return jsonResponse(await loadManifest(context), context.request); }
  catch { return jsonResponse({error: 'Downloads temporarily unavailable'}, context.request, 503); }
}
export async function downloadResponse(context, platform) {
  const request = context.request;
  const arch = new URL(request.url).searchParams.get('arch');
  if (arch && !PLATFORM_VARIANTS[platform]?.[arch]) return jsonResponse({error: 'Unsupported architecture'}, request, 400);
  try {
    const manifest = await loadManifest(context);
    const platforms = {mac: 'macOS', windows: 'Windows', ios: 'iOS', android: 'Android', harmony: 'HarmonyOS'};
    const latestVersion = Object.keys(manifest.versions)[0] || null;
    const base = new URL('/limitrss/', request.url).href;
    const payload = key => {
      const hit = resolvePackage(manifest, key, arch);
      const variants = Object.fromEntries(Object.keys(PLATFORM_VARIANTS[key] || {}).map(architecture => [architecture, resolvePackage(manifest, key, architecture)]));
      return {schemaVersion: 1, product: 'LimitRSS', platform: key, label: platforms[key], available: Boolean(hit),
        version: hit?.version || null, fileName: hit?.fileName || null, url: hit?.url || null,
        latestVersion, upToDateWithLatest: hit?.version === latestVersion, variants,
        releasePage: hit?.releasePage ?? null, fallbackUrl: hit?.fallbackUrl ?? null,
        generatedAt: manifest.generatedAt, stale: Boolean(manifest.stale),
        file: `${base}api/download/${key}.json`, downloads: base, changelog: `${base}changelog`};
    };
    if (platform === 'index') return jsonResponse({schemaVersion: 1, product: 'LimitRSS', repo: RELEASE_REPO, latestVersion,
      platforms: Object.fromEntries(Object.keys(platforms).map(key => [key, payload(key)]))}, request);
    if (!platforms[platform]) return jsonResponse({error: 'Unknown platform'}, request, 404);
    return jsonResponse(payload(platform), request);
  } catch { return jsonResponse({error: 'Downloads temporarily unavailable'}, request, 503); }
}
export function optionsResponse() {return new Response(null, {status: 204, headers: {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS'}});}
