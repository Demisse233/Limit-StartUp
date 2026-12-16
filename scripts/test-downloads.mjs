import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildPayload} from './gen-update-api.mjs';
import {onRequestGet as windowsInstaller} from '../functions/limitrss/api/update-package/[file].js';
import {RELEASE_REPO, releaseManifest, resolvePackage} from '../limitrss/src/downloads.mjs';
import {loadManifest, downloadResponse} from '../functions/_lib/downloads.js';
const release = (version, suffixes) => ({tag_name: `v${version}`, assets: suffixes.map(suffix => ({name: `LimitRSS-${version}-${suffix}`, state: 'uploaded', size: 100}))});
const six = ['Android.apk','iOS.ipa','macOS-arm64.dmg','macOS-x86_64.dmg','Windows-x64.exe','Windows-arm64.exe'];
test('public downloads distinguish architecture and exclude incomplete or prerelease assets', () => {
  const releases = [release('0.4.0',six), release('0.5.0',six), {...release('0.6.0',six), prerelease:true}, {...release('0.7.0',six), draft:true}];
  releases[1].assets.push({name:'LimitRSS-0.5.0-Harmony.hap',state:'uploaded',size:0});
  const manifest=releaseManifest(releases);
  assert.deepEqual(Object.keys(manifest.versions),['0.5.0','0.4.0']);
  assert.equal(manifest.repo,RELEASE_REPO);
  assert.match(resolvePackage(manifest,'mac','x86_64').url,/Releases\/releases\/download\/v0.5.0\/LimitRSS-0.5.0-macOS-x86_64.dmg$/);
  assert.match(resolvePackage(manifest,'windows','arm64').fileName,/Windows-arm64.exe$/);
  assert.match(resolvePackage(manifest,'windows').fileName,/Windows-x64.exe$/);
  assert.equal(resolvePackage(manifest,'harmony'),null);
  assert.equal(resolvePackage(manifest,'mac','bad'),null);
});
test('downloads use only deployment snapshot, with no KV or upstream access', async () => {
  const manifest=releaseManifest([release('0.5.0',six)]);
  const context={request:new Request('https://example.test/mac.json'),env:{
    RL:{get(){throw Error('KV accessed');},put(){throw Error('KV written');}},
    ASSETS:{fetch:async()=>Response.json(manifest)},
  }};
  assert.equal((await downloadResponse(context,'mac')).status,200);
  assert.deepEqual(await loadManifest(context),manifest);
  context.env.ASSETS.fetch=async()=>new Response(null,{status:404});
  await assert.rejects(()=>loadManifest(context),/snapshot unavailable/);
});
test('CNB serves the latest published packages and GitHub fills missing versions and architectures', () => {
  const cnbRelease = (version, suffixes) => ({
    ...release(version, suffixes),
    assets: release(version, suffixes).assets.map(asset => ({
      name: asset.name, size: asset.size, browser_download_url: 'https://cnb.cool/download',
    })),
  });
  const github = [release('0.9.0',['Windows-x64.exe']), release('0.8.0',six)];
  const cnb = [cnbRelease('0.9.0',['Windows-x64.exe', 'Android.apk']),
    {...cnbRelease('1.0.0',six), draft: true}];
  const manifest = releaseManifest(github, new Date(), cnb);
  assert.deepEqual(Object.keys(manifest.versions), ['0.9.0','0.8.0']);
  assert.match(resolvePackage(manifest,'android').url, /^https:\/\/cnb\.cool\/.*\/v0\.9\.0\/LimitRSS-0\.9\.0-Android\.apk$/);
  assert.match(resolvePackage(manifest,'windows','x64').fallbackUrl, /^https:\/\/github\.com\//);
  assert.match(resolvePackage(manifest,'windows','arm64').url, /^https:\/\/github\.com\/.*\/v0\.8\.0\//);
  const partial = releaseManifest(null, new Date(), cnb, manifest);
  assert.deepEqual(partial.versions, manifest.versions);
});
test('invalid architecture is rejected and HEAD does not return a body', async()=>{
  const manifest=releaseManifest([release('0.5.0',six)]);
  const context={request:new Request('https://example.test/mac.json?arch=x64'),env:{ASSETS:{fetch:async()=>Response.json(manifest)}}};
  assert.equal((await downloadResponse(context,'mac')).status,400);
  context.request=new Request('https://example.test/windows.json',{method:'HEAD'});
  const response=await downloadResponse(context,'windows');
  assert.equal(response.status,200);assert.equal(await response.text(),'');
});

test('Windows update feed supports old clients and preserves the direct CNB URL', async t => {
  const cnb = release('0.9.0', ['Windows-x64.exe', 'Android.apk']);
  for (const asset of cnb.assets) asset.browser_download_url = 'https://cnb.cool/download';
  const manifest = releaseManifest([], new Date(), [cnb]);
  const base = 'https://example.test/limitrss';
  const {platforms} = buildPayload({versions: [{version: '0.9.0'}]}, manifest, base);
  const {windows, android} = platforms;
  assert.equal(windows.downloadUrl, `${base}/api/update-package/${windows.fileName}`);
  assert.equal(windows.directDownloadUrl, resolvePackage(manifest, 'windows').url);
  assert.equal(android.downloadUrl, resolvePackage(manifest, 'android').url);

  const bytes = Uint8Array.of(77, 90, 0, 0);
  const fetch = t.mock.method(globalThis, 'fetch');
  const context = {
    request: new Request(windows.downloadUrl),
    params: {file: windows.fileName},
    env: {ASSETS: {fetch: async () => Response.json(manifest)}},
  };
  assert.equal((await windowsInstaller({...context, params: {file: android.fileName}})).status, 404);
  assert.equal(fetch.mock.callCount(), 0);

  fetch.mock.mockImplementationOnce(async url => {
    assert.equal(url, windows.directDownloadUrl);
    return new Response(bytes, {headers: {
      'Content-Type': 'application/vnd.microsoft.portable-executable',
      'Content-Disposition': 'attachment; filename=installer.exe',
      'Content-Length': String(bytes.length),
    }});
  });
  const response = await windowsInstaller(context);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'application/octet-stream');
  assert.equal(response.headers.get('Content-Disposition'), `attachment; filename="${windows.fileName}"`);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);

  fetch.mock.mockImplementationOnce(async () => new Response('<html>unavailable</html>'));
  assert.equal((await windowsInstaller(context)).status, 502);
});

test('edge refresh picks up CNB releases, skips drafts and preserves links during outages', async t => {
  const base = releaseManifest([release('0.9.0',six)]);
  let stored, calls = 0;
  const context = {request:new Request('https://example.test/limitrss/data/downloads.json'),
    env:{ASSETS:{fetch:async()=>Response.json(base)}}, waitUntil(){}};
  globalThis.caches = {default:{
    match:async()=>stored?.clone(), put:async(_,response)=>{ stored=response; },
  }};
  t.after(()=>{delete globalThis.caches;});
  const published = release('0.10.1',six);
  for (const asset of published.assets) asset.browser_download_url='https://cnb.cool/download';
  t.mock.method(globalThis,'fetch',async()=>{
    if (++calls>1) return new Response(null,{status:503});
    return Response.json([published,{...release('0.11.0',six),assets:published.assets.map(a=>({...a,name:a.name.replace('0.10.1','0.11.0')})),draft:true}]);
  });
  const fresh = await loadManifest(context);
  assert.match(resolvePackage(fresh,'android').url,/^https:\/\/cnb\.cool\/.*\/v0\.10\.1\//);
  assert.deepEqual(await loadManifest(context),fresh);
  assert.equal(calls,1);
  stored=Response.json({checked:0,manifest:fresh});
  assert.deepEqual(await loadManifest(context),{...fresh,stale:true});
  stored=null;
  assert.deepEqual(await loadManifest(context),{...base,stale:true});
});
