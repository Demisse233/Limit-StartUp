import {finishOAuth} from '../../../_lib/passport-oauth.js';
import {accountOperation} from '../../../_lib/account-operation.js';
export const onRequest=accountOperation('passport_oauth_callback',async({request,env})=>{
 let ok=false;
 if(['GET','POST'].includes(request.method)){
  try{
   let params;
   if(request.method==='POST'){
    // Authorization codes are small; bound the body even without Content-Length.
    const reader=request.body?.getReader();let size=0,text='';const decoder=new TextDecoder();
    if(!reader)throw Error();
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384)throw Error();text+=decoder.decode(value,{stream:true});}}finally{await reader.cancel().catch(()=>{});}
    params=new URLSearchParams(text+decoder.decode());
   }else params=new URL(request.url).searchParams;
   await finishOAuth(env,{state:params.get('state'),code:params.get('code'),error:params.get('error')});ok=true;
  }catch{}
 }
 // No tokens, provider body, account identifiers, scripts or redirect targets.
 const copy = ok ? {
  title: '授权完成',
  heading: 'Authorization complete',
  guidance: '请返回原应用或原登录页面继续。',
  guidanceEn: 'Return to the original app or sign-in page.',
 } : {
  title: '授权未完成',
  heading: 'Authorization was not completed',
  guidance: '请返回原登录页面重新尝试。',
  guidanceEn: 'Return to the sign-in page and try again.',
 };
 return new Response(`<!doctype html>
<html lang="zh-CN">
<head>
 <meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Limit 通行证 / Passport</title>
 <link rel="icon" href="/limitrss/assets/favicon.png">
 <link rel="stylesheet" href="/limitrss/login/passport-result.css">
</head>
<body>
 <header class="brand">
  <img src="/limitrss/assets/icon.png" width="28" height="28" alt="">
  <span>Limit 通行证 <span lang="en">/ Passport</span></span>
 </header>
 <main>
  <article class="result${ok ? '' : ' result--incomplete'}">
   <span class="result-icon" aria-hidden="true"></span>
   <div>
    <h1>${copy.title}</h1>
    <p lang="en">${copy.heading}</p>
   </div>
   <div class="guidance">
    <p>${copy.guidance}</p>
    <p lang="en">${copy.guidanceEn}</p>
   </div>
  </article>
 </main>
</body>
</html>`, {
  status: ok ? 200 : 400,
  headers: {
   'Content-Type': 'text/html; charset=utf-8',
   'Cache-Control': 'no-store',
   'Referrer-Policy': 'no-referrer',
   'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  },
 });
});
