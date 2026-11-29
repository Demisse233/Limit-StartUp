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
 return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Limit 通行证 / Passport</title><body><main><h1>${ok?'授权完成':'授权未完成'}</h1><p>${ok?'请返回原应用或原登录页面继续。':'请返回原登录页面重新尝试。'}</p><p lang="en">${ok?'Authorization complete. Return to the original app or sign-in page.':'Authorization was not completed. Return to the sign-in page and try again.'}</p></main></body></html>`,{status:ok?200:400,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"}});
});
