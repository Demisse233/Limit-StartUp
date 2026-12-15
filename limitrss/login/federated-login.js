(()=>{
function mount(root){if(!root)return;if(root.dataset.providersMounted)return root.passportProviderControls;root.dataset.providersMounted='true';
const linking = root.dataset.passportLink === 'true';
const headless = root.dataset.passportHeadless === 'true';
const en=()=>document.documentElement.lang.startsWith('en');
const label=(zh,english)=>en()?english:zh;
// Reuse server-rendered controls; discovery must never hide login methods.
const existing=!linking&&root.nextElementSibling?.matches('[data-passport-providers]')?root.nextElementSibling:null;
const box=existing||document.createElement('section');box.className='passport-providers';
box.setAttribute('aria-label',label('其他登录方式','Other sign-in methods'));
const status=existing?.querySelector('[role="status"]')||document.createElement('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
if(!existing){box.append(status);root.after(box);}
const divider=existing?.querySelector('.passport-provider-divider')||document.createElement('div'),dividerLabel=divider.querySelector('span')||document.createElement('span'),logos=existing?.querySelector('.passport-provider-logos')||document.createElement('div');
divider.className='passport-provider-divider';dividerLabel.textContent=label('三方账号登录','Third-party sign-in');if(!dividerLabel.parentNode)divider.append(dividerLabel);logos.className='passport-provider-logos';
if(!linking&&!existing){box.prepend(divider);box.insertBefore(logos,status);}
if(linking){const syncVisibility=()=>{box.style.display=root.hidden?'none':'';};syncVisibility();new MutationObserver(syncVisibility).observe(root,{attributes:true,attributeFilter:['hidden']});}
let busy=false,cancelled=false;
root.closest('dialog')?.addEventListener('close',()=>{cancelled=true;});
async function request(body){
 const start=Date.now();let response,result;
 try{response=await fetch('/api/auth/oauth',{method:body?'POST':'GET',cache:'no-store',signal:AbortSignal.timeout(15000),headers:body?{'Content-Type':'application/json','Accept-Language':en()?'en':'zh-CN',...(linking?{Authorization:'Bearer '+globalThis.LimitRSSSession.readToken()}:{})}:{},...(body?{body:JSON.stringify(body)}:{})});result=await response.json();}
 catch{globalThis.LimitRSSAuthDiagnostics?.record('network',0,Date.now()-start,'passport_oauth');throw {error:'network',message:label('网络连接失败，请重试。','Connection failed. Try again.')};}
 globalThis.LimitRSSAuthDiagnostics?.record(result.error||'ok',response.status,Date.now()-start,'passport_oauth');
 if(!response.ok)throw result;return result;
}
function chooseAccount(){return new Promise(resolve=>{
 const dialog=document.createElement('dialog');dialog.className='passport-choice';
 const title=document.createElement('h2');title.textContent=label('关联或创建通行证','Link or create a passport');dialog.append(title);
 const note=document.createElement('p');note.textContent=label('已有账号请先关联，以保留原 UID 和数据。','Link your existing account to retain its UID and data.');dialog.append(note);
 const feedback=document.createElement('p');feedback.setAttribute('role','alert');dialog.append(feedback);
 function field(text,type,max){const l=document.createElement('label'),input=document.createElement('input');l.textContent=text;input.type=type;input.maxLength=max;input.required=true;l.append(input);return {label:l,input};}
 const email=field(label('已有账号邮箱','Existing account email'),'email',254),password=field(label('密码','Password'),'password',128),nickname=field(label('新账号昵称','New account nickname'),'text',24);
 email.input.autocomplete='username';password.input.autocomplete='current-password';
 const old=document.createElement('form');old.append(email.label,password.label);const link=document.createElement('button');link.textContent=label('关联已有账号','Link existing account');old.append(link);dialog.append(old);
 const fresh=document.createElement('form');fresh.append(nickname.label);const create=document.createElement('button');create.textContent=label('创建新通行证','Create a new passport');fresh.append(create);dialog.append(fresh);
 const close=document.createElement('button');close.type='button';close.textContent=label('取消','Cancel');dialog.append(close);
 let finished=false;function done(value){if(finished)return;finished=true;password.input.value='';dialog.close();dialog.remove();resolve(value);}
 old.onsubmit=e=>{e.preventDefault();done({action:'link-existing',email:email.input.value.trim(),password:password.input.value});};
 fresh.onsubmit=e=>{e.preventDefault();done({action:'create',nickname:nickname.input.value.trim()});};
 close.onclick=()=>done(null);dialog.oncancel=e=>{e.preventDefault();done(null);};document.body.append(dialog);dialog.showModal();
});}
async function signIn(provider){
 if(busy)return;busy=true;cancelled=false;box.querySelectorAll('button').forEach(b=>b.disabled=true);
 let transaction,verifier,popup;
 const cancel=document.createElement('button');cancel.type='button';cancel.textContent=linking?label('取消授权','Cancel authorization'):label('取消登录','Cancel sign-in');cancel.onclick=()=>{cancelled=true;};box.append(cancel);
 try{
  popup=window.open('about:blank','_blank');if(!popup)throw {message:label('请允许打开授权窗口后重试。','Allow the authorization window and try again.')};popup.opener=null;
  verifier=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))),x=>x.toString(16).padStart(2,'0')).join('');
  transaction=await request({action:linking?'begin-link':'begin',provider,clientId:'limit-startup',exchangeHash:hash});
  const url=new URL(transaction.authorizationUrl);if(!['appleid.apple.com','oauth-login.cloud.huawei.com'].includes(url.hostname)||url.protocol!=='https:')throw {message:label('授权地址无效。','Invalid authorization address.')};
  popup.location.href=url.href;status.textContent=label('请在授权窗口完成登录，然后返回本页。','Complete sign-in in the authorization window, then return here.');
  const args={transactionId:transaction.transactionId,verifier};let result;
  while(!cancelled&&Date.now()<transaction.expiresAt){
   try{result=await request({action:'poll',...args});}
   catch(e){if(e.error!=='account_registration_required')throw e;
    while(!cancelled){const choice=await chooseAccount();if(!choice){cancelled=true;break;}
     try{result=await request({...args,...choice});break;}catch(error){status.textContent=error.message||label('登录失败，请重试。','Sign-in failed. Try again.');if(!['invalid_credentials','invalid_nickname','account_merge_confirmation_required'].includes(error.error))throw error;}}
   }
   if(result?.linked){status.textContent=label('绑定成功。','Identity linked.');root.dispatchEvent(new CustomEvent('passport-identity-linked',{detail:{provider}}));return;}
   if(result?.token){globalThis.LimitRSSSession.saveSession(result);const next=globalThis.LimitRSSSession.returnPath(new URLSearchParams(location.search).get('next'));location.assign(next);return;}
   if(!cancelled)await new Promise(r=>setTimeout(r,2000));
  }
  throw {message:cancelled?label('已取消登录。','Sign-in cancelled.'):label('登录超时，请重试。','Sign-in timed out. Try again.')};
 }catch(e){status.textContent=e.message||label('登录失败，请重试。','Sign-in failed. Try again.');}
 finally{
  if(transaction&&verifier)request({action:'cancel',transactionId:transaction.transactionId,verifier}).catch(()=>{});
  popup?.close();cancel.remove();busy=false;box.querySelectorAll('button').forEach(b=>b.disabled=false);
 }
}
function translateProviders(){
 box.setAttribute('aria-label',label('其他登录方式','Other sign-in methods'));
 dividerLabel.textContent=label('三方账号登录','Third-party sign-in');
 box.querySelectorAll('[data-provider]').forEach(button=>{
  const name=button.dataset.provider==='apple'?'Apple':label('华为','HUAWEI');
  const text=linking?label(`绑定 ${name} 账号`,`Link ${name}`):label(`使用 ${name} 账号登录`,`Sign in with ${name}`);
  button.setAttribute('aria-label',text);button.title=text;
  if(linking)button.textContent=text;
 });
}
new MutationObserver(translateProviders).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
// Availability is validated by begin when a method is selected.
if(!headless){
 for(const provider of ['apple','huawei']){
  let button=box.querySelector(`[data-provider="${provider}"]`);
  if(!button){
   button=document.createElement('button');button.type='button';button.dataset.provider=provider;
   if(linking)box.insertBefore(button,status);
   else{
    button.className='passport-provider-logo';
    const icon=document.createElement('span');icon.className='passport-logo passport-logo-'+provider;icon.setAttribute('aria-hidden','true');button.append(icon);logos.append(button);
   }
  }
  button.onclick=()=>signIn(provider);
 }
 translateProviders();
}
root.passportProviderControls={signIn};return root.passportProviderControls;
}
globalThis.LimitPassportProviders={mount};
mount(document.getElementById('plaza-login-form'));
})();
