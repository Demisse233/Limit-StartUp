import {getAuthUser} from './db.js';
import {signJwt,verifyJwt} from './crypto.js';
import {categoryValue,languageValue} from './plaza-metadata.js';
import {respond,readSmallJson,quota,feedUrl,isRssHubFeed,safeFetch,parseFeed,classify} from './plaza.js';
import {uploadFeeds} from '../api/limitrss/plaza/index.js';

const blockedCodes=new Set(['invalid_url','private_url','unsafe_origin','invalid_category','invalid_language']);
function failureCode(error){const code=error?.message;return blockedCodes.has(code)||['invalid_feed','dns_error','too_large','redirect_limit'].includes(code)||/^http_\d{3}$/.test(code)?code:'network_error';}
function manualMetadata(item){return {...(Object.hasOwn(item,'category')?{category:categoryValue(item.category)}:{}),...(Object.hasOwn(item,'language')?{language:languageValue(item.language)}:{})};}
async function inspect(item,url){
 const title=typeof item.title==='string'&&item.title.trim()?item.title.trim().slice(0,200):url.slice(0,200);
 if(isRssHubFeed(url))return {status:'unknown',title,category:classify(title,'',url),language:null};
 try{const parsed=parseFeed(await safeFetch(url),url);return {status:'passed',title:parsed.title,category:parsed.category,language:parsed.language};}
 catch(error){const code=failureCode(error);return {status:blockedCodes.has(code)?'blocked':'failed',code,title,category:classify(title,'',url),language:null};}
}
// Signed, user/URL-bound, short-lived receipts prevent a second fetch. Neither
// receipts nor source addresses are included in diagnostic logs.
export async function webShare({request,env},testing=false){
 const started=Date.now();
 const finish=(data,status)=>{console.log(JSON.stringify({module:'plaza',event:testing?'web_test_result':'web_share_result',status,count:data.results?.length??0,durationMs:Date.now()-started}));return respond(data,status);};
 try{
  const user=await getAuthUser(request,env);
  if(!user||!await (env.PASSPORT_DB ?? env.DB).prepare('SELECT id FROM users WHERE id=?').bind(user.id).first())return finish({error:'unauthorized'},401);
  if(!await quota(request,env,testing?'web_share_test':'web_share_resolve',testing?15:30,testing?150:300))return finish({error:'rate_limited'},429);
  const input=await readSmallJson(request);
  if(!Array.isArray(input?.feeds)||!input.feeds.length||input.feeds.length>10)return finish({error:'invalid_batch'},400);
  const resolved=new Array(input.feeds.length),trusted=new Map();let next=0;
  await Promise.all(Array.from({length:Math.min(3,input.feeds.length)},async()=>{
   while(next<input.feeds.length){const index=next++;try{
    const item=input.feeds[index],url=feedUrl(item?.url),manual=manualMetadata(item);
    const existing=await (env.LIMITRSS_DB ?? env.DB).prepare('SELECT id FROM plaza_feeds WHERE url=?').bind(url).first();
    if(existing){resolved[index]={status:'duplicate'};continue;}
    if(testing){
     const result=await inspect(item,url);
     const receipt=result.status==='blocked'?null:await signJwt({sub:user.id,purpose:'plaza_share_test',url,...result,exp:Math.floor(Date.now()/1000)+900},env.JWT_SECRET+':plaza-share-test:v1');
     resolved[index]={...result,receipt};
     console.log(JSON.stringify({module:'plaza',event:'web_test_item',status:result.status,code:result.code||'ok',durationMs:Date.now()-started}));
     continue;
    }
    let result;
    if(item.receipt){
     const proof=typeof item.receipt==='string'&&item.receipt.length<=8192?await verifyJwt(item.receipt,env.JWT_SECRET+':plaza-share-test:v1'):null;
     if(!proof||proof.purpose!=='plaza_share_test'||proof.sub!==user.id||proof.url!==url){resolved[index]={status:'rejected',code:'test_expired'};continue;}
     result=proof;
     if(!['passed','unknown','failed'].includes(result.status)||result.status==='failed'&&item.force!==true){resolved[index]={status:'rejected',code:'test_required'};continue;}
     if(blockedCodes.has(result.code)){resolved[index]={status:'rejected',code:result.code};continue;}
     trusted.set(url,result);
     if(result.status==='failed')console.log(JSON.stringify({module:'plaza',event:'web_share_forced',code:result.code||'network_error',durationMs:Date.now()-started}));
    }else{
     // Preserve older callers; force always requires a failed-test receipt.
     if(item.force===true){resolved[index]={status:'rejected',code:'test_required'};continue;}
     result=await inspect(item,url);
     if(!['passed','unknown'].includes(result.status)){resolved[index]={status:'rejected',code:result.code};continue;}
    }
    resolved[index]={feed:{url,title:result.title,...(!isRssHubFeed(url)?{icon:new URL('/favicon.ico',url).href}:{}),...manual}};
   }catch(error){const code=failureCode(error);resolved[index]={status:testing?'blocked':'rejected',code};console.log(JSON.stringify({module:'plaza',event:testing?'web_test_item_failed':'web_share_item_failed',code,durationMs:Date.now()-started}));}}
  }));
  if(testing)return finish({results:resolved.map((row,index)=>({index,...row}))},200);
  const feeds=resolved.filter(row=>row.feed).map(row=>row.feed);let uploaded=[];
  if(feeds.length){const response=await uploadFeeds({env,request:new Request(request.url,{method:'POST',headers:request.headers,body:JSON.stringify({feeds})})},user.id,trusted);const data=await response.json();if(!response.ok)return finish(data,response.status);uploaded=data.results;}
  let cursor=0;return finish({results:resolved.map((row,index)=>({...(row.feed?uploaded[cursor++]:row),index}))},201);
 }catch{return finish({error:'unavailable'},503);}
}
