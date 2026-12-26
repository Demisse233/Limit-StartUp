import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getPlatformProxy} from 'wrangler';
import {SCHEMA_SQL,getAuthUser} from '../functions/_lib/db.js';
import {schema,parseFeed,checkFeed,publicFeed} from '../functions/_lib/plaza.js';
import {signJwt,verifyJwt} from '../functions/_lib/crypto.js';
import {normalizeFeedLanguage} from '../limitrss/plaza/feed-languages.js';
import {onRequestPost as testFeeds} from '../functions/api/limitrss/plaza/share/test.js';
import {onRequestPost as share} from '../functions/api/limitrss/plaza/share.js';
import {listPlazaFeeds} from '../functions/_lib/plaza-directory.js';

async function fixture(fn){
 const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});
 try{const DB=proxy.env.DB,env={DB,JWT_SECRET:'share-test-secret'};
  for(const sql of (SCHEMA_SQL+schema).replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(sql).run();
  const tokens={};for(const id of ['reader','other']){await DB.prepare('INSERT INTO users (id,email,nickname,password_salt,password_hash,created_at,updated_at) VALUES (?,?,?,?,?,0,0)').bind(id,id+'@example.com',id,'unused','unused').run();tokens[id]=await signJwt({sub:id,tv:1},env.JWT_SECRET);}
  const request=(feeds,identity='reader')=>new Request('https://site/api/limitrss/plaza/share',{method:'POST',headers:identity?{Authorization:'Bearer '+tokens[identity]}:{},body:JSON.stringify({feeds})});
  const post=async(handler,feeds,identity)=>{const response=await handler({env,request:request(feeds,identity)});return {status:response.status,...await response.json()};};
  await fn({DB,env,tokens,request,post});
 }finally{await proxy.dispose();}
}
const xml=(language='en-US')=>`<rss><channel><title>Publisher technology</title><language>${language}</language><description>Technology</description></channel></rss>`;
function transport(url){return String(url).includes('dns-query')?Response.json({Answer:[{type:1,data:'1.1.1.1'}]}):new Response(xml());}

test('declared language variants map into existing options for parsing and historical display',()=>{
 for(const [input,expected] of [['en-us','en'],['EN_GB','en'],['zh-CN','zh-hans'],['zh-SG','zh-hans'],['zh-Hans-CN','zh-hans'],['zh-TW','zh-hant'],['zh-HK','zh-hant'],['ja-JP','ja'],['pt-BR','pt'],['nl-NL','und'],['bad<script>',null],[null,null]]){
  assert.equal(normalizeFeedLanguage(input),expected,String(input));assert.equal(publicFeed({language:input}).language,expected);
 }
 assert.equal(parseFeed(xml()).language,'en');assert.equal(parseFeed(xml('zh_TW')).language,'zh-hant');
});

test('testing requires a live account, performs no insertion, and sharing uses the result without a second fetch',t=>fixture(async({DB,env,post,request})=>{
 let fetches=0;t.mock.method(globalThis,'fetch',async url=>{fetches++;return transport(url);});
 assert.equal((await post(testFeeds,[{url:'https://example.com/pass'}],null)).status,401);assert.equal(fetches,0);
 const tested=await post(testFeeds,[{url:'https://example.com/pass'}]);assert.equal(tested.status,200);assert.equal(tested.results[0].status,'passed');assert.equal(tested.results[0].language,'en');assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM plaza_feeds').first()).n,0);
 const receipt=tested.results[0].receipt;assert.equal(await getAuthUser(new Request('https://site',{headers:{Authorization:'Bearer '+receipt}}),env),null,'A test receipt cannot authenticate as an account token');
 const before=fetches;const shared=await post(share,[{url:'https://example.com/pass',receipt,category:'blog',language:'zh-hant'}]);assert.equal(shared.results[0].status,'created');assert.equal(fetches,before);
 const saved=await DB.prepare('SELECT f.*,s.language,c.language_locked,x.override_category FROM plaza_feeds f JOIN plaza_feed_stats s ON s.feed_id=f.id JOIN plaza_feed_controls c ON c.feed_id=f.id JOIN plaza_classification x ON x.feed_id=f.id').first();
 assert.equal(saved.status,'healthy');assert.equal(saved.published,1);assert.equal(saved.category,'blog');assert.equal(saved.language,'zh-hant');assert.equal(saved.language_locked,1);assert.equal(saved.override_category,'blog');
 await checkFeed(saved,env,transport);const preserved=await DB.prepare('SELECT f.category,s.language FROM plaza_feeds f JOIN plaza_feed_stats s ON s.feed_id=f.id').first();assert.deepEqual(preserved,{category:'blog',language:'zh-hant'});
}));

test('automatic suggestions stay unlocked while manual category and language are preserved independently',t=>fixture(async({DB,env,post})=>{
 t.mock.method(globalThis,'fetch',transport);
 const url='https://example.com/auto',tested=(await post(testFeeds,[{url}])).results[0];await post(share,[{url,receipt:tested.receipt}]);
 const row=await DB.prepare('SELECT f.*,s.language,c.language_locked,x.override_category FROM plaza_feeds f JOIN plaza_feed_stats s ON s.feed_id=f.id JOIN plaza_feed_controls c ON c.feed_id=f.id JOIN plaza_classification x ON x.feed_id=f.id').first();assert.equal(row.language,'en');assert.equal(row.language_locked,0);assert.equal(row.override_category,null);
 await checkFeed(row,env,async url=>String(url).includes('dns-query')?transport(url):new Response(xml('ja-JP')));assert.equal((await DB.prepare('SELECT language FROM plaza_feed_stats').first()).language,'ja');
}));

test('failed tests require explicit force and become public with an issue status without weakening later checks',t=>fixture(async({DB,env,post})=>{
 t.mock.method(globalThis,'fetch',async url=>String(url).includes('dns-query')?transport(url):new Response('',{status:503}));
 const url='https://example.com/fail',tested=(await post(testFeeds,[{url}])).results[0];assert.equal(tested.status,'failed');assert.equal(tested.code,'http_503');assert.ok(tested.receipt);
 assert.equal((await post(share,[{url,receipt:tested.receipt}])).results[0].status,'rejected');assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM plaza_feeds').first()).n,0);
 const saved=await post(share,[{url,receipt:tested.receipt,force:true,category:'traditional-media',language:'en'}]);assert.equal(saved.results[0].status,'created');
 const row=await DB.prepare('SELECT * FROM plaza_feeds').first();assert.equal(row.status,'degraded');assert.equal(row.published,1);assert.equal(row.reason,'http_503');assert.equal(row.failures,1);
 await checkFeed(row,env,globalThis.fetch);assert.equal((await DB.prepare('SELECT published FROM plaza_feeds').first()).published,1);
}));

test('private origins and credential URLs cannot be forced, including mixed-batch result indices',t=>fixture(async({DB,post})=>{
 t.mock.method(globalThis,'fetch',async url=>String(url).includes('dns-query')?Response.json({Answer:[{type:1,data:'127.0.0.1'}]}):new Response(xml()));
 const tested=await post(testFeeds,[{url:'http://127.0.0.1/rss'},{url:'https://example.com/private'},{url:'https://example.com/rss?token=secret'},{url:'rsshub://github/trending'}]);
 assert.deepEqual(tested.results.map(row=>row.status),['blocked','blocked','blocked','unknown']);for(const row of tested.results.slice(0,3))assert.ok(!row.receipt);
 const result=await post(share,[{url:'https://example.com/private',force:true},{url:'rsshub://github/trending',receipt:tested.results[3].receipt,category:'programming',language:'en'}]);assert.deepEqual(result.results.map(row=>[row.index,row.status]),[[0,'rejected'],[1,'created']]);assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM plaza_feeds').first()).n,1);
}));

test('receipts reject tampering, different accounts, changed URLs, expiration and invalid metadata',t=>fixture(async({DB,env,post})=>{
 t.mock.method(globalThis,'fetch',transport);const url='https://example.com/receipt';const receipt=(await post(testFeeds,[{url}])).results[0].receipt;
 const expired=await signJwt({sub:'reader',purpose:'plaza_share_test',url,status:'passed',exp:1},env.JWT_SECRET+':plaza-share-test:v1');
 for(const [item,identity] of [[{url,receipt:receipt+'x'},'reader'],[{url,receipt},'other'],[{url:url+'changed',receipt},'reader'],[{url,receipt:expired},'reader'],[{url,receipt,language:'en-us'},'reader'],[{url,receipt,category:'invalid'},'reader']])assert.equal((await post(share,[item],identity)).results[0].status,'rejected');
 assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM plaza_feeds').first()).n,0);
}));

test('duplicate shares never replace the original account or its metadata; test batches validate size',t=>fixture(async({DB,post})=>{
 t.mock.method(globalThis,'fetch',transport);const url='https://example.com/duplicate';const receipt=(await post(testFeeds,[{url}])).results[0].receipt;
 await post(share,[{url,receipt,category:'game',language:'ja'}]);assert.equal((await post(testFeeds,[{url}],'other')).results[0].status,'duplicate');
 assert.equal((await post(share,[{url,category:'blog',language:'en'}],'other')).results[0].status,'duplicate');
 assert.deepEqual(await DB.prepare('SELECT c.user_id,f.category,s.language FROM plaza_contributions c JOIN plaza_feeds f ON c.feed_id=f.id JOIN plaza_feed_stats s ON s.feed_id=f.id').first(),{user_id:'reader',category:'game',language:'ja'});
 assert.equal((await post(testFeeds,[])).status,400);assert.equal((await post(testFeeds,Array.from({length:11},()=>({url})))).status,400);
}));

test('historical language variants display and filter through the canonical language options',()=>fixture(async({DB,env})=>{
 const codes=['en-US','en','zh_CN','zh-TW'];
 for(let n=0;n<codes.length;n++){const id=String(n).padStart(32,'0');await DB.prepare('INSERT INTO plaza_feeds (id,url,title,published,created_at) VALUES (?,?,?,1,0)').bind(id,`https://example.com/${n}`,'Historical').run();await DB.prepare('INSERT INTO plaza_feed_stats (feed_id,language) VALUES (?,?)').bind(id,codes[n]).run();}
 const list=async language=>(await listPlazaFeeds({env,request:new Request('https://site/api/limitrss/plaza?language='+language)})).json();
 assert.equal((await list('en')).total,2);assert.equal((await list('en-us')).total,2);assert.equal((await list('zh-hans')).total,1);assert.equal((await list('zh-hant')).total,1);
 const all=await list('');assert.deepEqual(new Set(all.filters.languages),new Set(['en','zh-hans','zh-hant']));assert.ok(all.feeds.every(feed=>!['en-us','zh-cn','zh_CN','zh-tw'].includes(feed.language)));
}));
