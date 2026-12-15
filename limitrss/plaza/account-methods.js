import '../login/federated-login.js?v=20261205-immediate';
const $=id=>document.getElementById('passport-'+id);
const profile=document.getElementById('profile-dialog'),details=$('methods');
const text=(zh,en)=>document.documentElement.lang.startsWith('en')?en:zh;
let status=null,identityStatus=null,loaded=false,busy=false,providerBusy=false,selectedProvider='',unlinking=false,changingEmail=false,generation=0,cooldownUntil=0,timer;
const bound=provider=>identityStatus?.identities?.some(identity=>identity.provider===provider)===true;
const providerName=provider=>provider==='apple'?'Apple':text('华为','HUAWEI');
function render(){
 $('methods-title').textContent=text('账号绑定','Account bindings');
 $('methods-hint').textContent=text('必须保留至少一种可用登录方式。','Keep at least one available sign-in method.');
 $('email-title').textContent=changingEmail?text('更改邮箱','Change email'):text('绑定邮箱','Link email');
 $('provider-title').textContent=text(`绑定 ${providerName(selectedProvider)} 账号`,`Link ${providerName(selectedProvider)}`);
 $('provider-start').textContent=unlinking?text('确认解绑并退出登录','Unlink and sign out'):text('继续授权','Continue');
 if(unlinking)$('provider-title').textContent=text('解绑账号','Unlink account');
 $('rule').textContent=text('密码需 8–16 位，包含字母和数字。','Use 8–16 characters including letters and numbers.');
 $('save').textContent=changingEmail?text('确认更改邮箱','Change email'):text('绑定邮箱并设置密码','Link email and set password');$('retry').textContent=text('重试','Retry');
 const copy={email:text('邮箱','Email'),current:text('当前密码','Current password'),code:text('邮箱验证码','Email verification code'),password:text('新密码','New password'),confirm:text('确认新密码','Confirm new password'),cancel:text('取消','Cancel')};
 document.querySelectorAll('[data-passport-copy]').forEach(e=>e.textContent=copy[e.dataset.passportCopy]);
 document.querySelectorAll('[data-passport-close][aria-label]').forEach(e=>e.setAttribute('aria-label',text('关闭','Close')));
 const remaining=Math.max(0,Math.ceil((cooldownUntil-Date.now())/1000));$('send').textContent=text('发送绑定验证码','Send binding code')+(remaining?` (${remaining})`:'');$('send').disabled=busy||remaining>0;$('save').disabled=busy;
 $('bindings').replaceChildren();if(!status)return;
 for(const method of ['email','apple','huawei']){
  const row=document.createElement('div');row.className='passport-binding-row';row.dataset.binding=method;
  const icon=document.createElement('span');icon.className='passport-binding-icon passport-binding-icon--'+method;icon.setAttribute('aria-hidden','true');
  if(method==='email'){
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.6');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
   const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm-1 1 9 7 9-7');svg.append(path);icon.append(svg);
  }else if(method==='huawei'){const image=document.createElement('img');image.src='../assets/passport-huawei.svg';image.alt='';image.width=28;image.height=28;icon.append(image);}
  const description=document.createElement('div');description.className='passport-binding-description';
  const heading=document.createElement('div');heading.className='passport-binding-heading';
  const name=document.createElement('strong');name.textContent=method==='email'?text('邮箱','Email'):providerName(method);heading.append(name);description.append(heading);
  row.append(icon);
  const linked=method==='email'?!!status.email:bound(method);
  if(method==='email'&&status.email){const address=document.createElement('span');address.className='passport-binding-email';address.textContent=status.email;description.append(address);}
  row.append(description);
  if(linked){const badge=document.createElement('span');badge.className='passport-binding-linked';badge.textContent=text('已绑定','Linked');heading.append(badge);
   if(method==='email'){const change=document.createElement('button');change.type='button';change.textContent=text('更改邮箱','Change email');change.onclick=()=>openEmail(true);row.append(change);}
   const unlink=document.createElement('button');unlink.type='button';unlink.textContent=text('解绑','Unlink');const count=(status.email&&status.hasPassword?1:0)+new Set(identityStatus.identities.filter(e=>identityStatus.providers.some(p=>p.provider===e.provider&&p.configured)).map(e=>e.provider)).size;unlink.disabled=busy||providerBusy||count<=1;unlink.title=count<=1?text('必须保留至少一种可用登录方式。','Keep at least one available sign-in method.'):'';unlink.onclick=()=>openUnlink(method);row.append(unlink);
  }
  else{
   const button=document.createElement('button');button.type='button';button.textContent=method==='email'?text('绑定邮箱','Link email'):text('绑定','Link');
   const available=method==='email'?identityStatus.identities.length>0:identityStatus.providers.some(p=>p.provider===method&&p.configured);
   button.disabled=!available||busy||providerBusy;button.onclick=()=>method==='email'?openEmail():openProvider(method);row.append(button);
  }
  const actions=document.createElement('span');actions.className='passport-binding-actions';while(row.children.length>2)actions.append(row.children[2]);row.append(actions);$('bindings').append(row);
 }
}
async function request(path,body){
 const started=Date.now();let response,result;
 try{response=await fetch(path,{method:body?'POST':'GET',cache:'no-store',signal:AbortSignal.timeout(15000),headers:{...(body?{'Content-Type':'application/json'}:{}),'Accept-Language':document.documentElement.lang.startsWith('en')?'en':'zh-CN',Authorization:'Bearer '+globalThis.LimitRSSSession.readToken()},...(body?{body:JSON.stringify(body)}:{})});result=await response.json();}
 catch{globalThis.LimitRSSAuthDiagnostics?.record('network',0,Date.now()-started,'passport_bindings');throw Error(text('网络连接失败，请重试。','Connection failed. Try again.'));}
 globalThis.LimitRSSAuthDiagnostics?.record(result.error||'ok',response.status,Date.now()-started,'passport_bindings');
 if(!response.ok)throw Error(result.message||text('操作失败，请重试。','Operation failed. Try again.'));return result;
}
async function load(){
 const current=++generation;$('feedback').textContent=text('正在加载绑定状态…','Loading account bindings…');$('retry').hidden=true;
 try{
  const [email,identities]=await Promise.all([request('/api/auth/email-credentials'),request('/api/auth/identities')]);
  if(current!==generation)return;status=email;identityStatus=identities;loaded=true;$('feedback').textContent='';render();
 }catch(e){if(current!==generation)return;loaded=false;$('feedback').textContent=e.message;$('retry').hidden=false;}
}
function openEmail(change=false){
 if(!change&&(status?.email||!identityStatus?.identities.length))return;changingEmail=change;
 $('email-current-label').hidden=!change;$('email-current-password').required=change&&status.hasPassword;
 for(const id of ['new-password','confirm']){$(id).closest('label').hidden=change;$(id).disabled=change;} $('rule').hidden=change;
 $('email-form').reset();$('email-feedback').textContent='';clearInterval(timer);if(cooldownUntil>Date.now())timer=setInterval(()=>{render();if(Date.now()>=cooldownUntil)clearInterval(timer);},1000);render();$('email-dialog').showModal();
}
async function openProvider(provider){
 if(bound(provider)||providerBusy)return;
 unlinking=false;
 selectedProvider=provider;
 $('provider-form').hidden=true;
 $('provider-controls').hidden=false;
 providerBusy=true;
 render();
 $('provider-dialog').showModal();
 try{await controls.signIn(provider);}
 finally{providerBusy=false;render();}
}
function openUnlink(method){
 unlinking=true;selectedProvider=method;$('provider-form').hidden=false;$('provider-controls').hidden=true;$('provider-form').reset();$('current-label').hidden=!status.hasPassword;$('current-password').required=!!status.hasPassword;render();$('provider-dialog').showModal();
}
function signedOut(){globalThis.LimitRSSSession.clearSession();profile.close();document.dispatchEvent(new CustomEvent('plaza-account-session-ended'));location.assign('../login/?next=%2Flimitrss%2Fplaza%2F');}
async function run(action){if(busy)return;busy=true;render();try{await action();}catch(e){$('email-feedback').textContent=e.message;}finally{busy=false;render();}}
details.addEventListener('toggle',()=>{if(details.open&&!loaded)load();});$('retry').onclick=load;
$('send').onclick=()=>run(async()=>{
 if(!$('email').reportValidity())return;
 await request('/api/auth/email-credentials',{action:'send',email:$('email').value,currentPassword:$('email-current-password').value,...(changingEmail?{intent:'change'}:{})});$('email-feedback').textContent=text('验证码已发送，10 分钟内有效。','Code sent. It expires in 10 minutes.');cooldownUntil=Date.now()+60000;clearInterval(timer);timer=setInterval(()=>{render();if(Date.now()>=cooldownUntil)clearInterval(timer);},1000);
});
$('email-form').onsubmit=e=>{e.preventDefault();run(async()=>{
 if(!changingEmail&&$('new-password').value!==$('confirm').value){$('email-feedback').textContent=text('两次密码不一致。','Passwords do not match.');return;}
 await request('/api/auth/email-credentials',{action:'complete',email:$('email').value,currentPassword:$('email-current-password').value,...(changingEmail?{intent:'change'}:{}),code:$('code').value,newPassword:$('new-password').value});
 globalThis.LimitRSSSession.clearSession();$('email-dialog').close();profile.close();document.dispatchEvent(new CustomEvent('plaza-account-session-ended'));location.assign('../login/?next=%2Flimitrss%2Fplaza%2F');
});};
const controls=globalThis.LimitPassportProviders.mount($('provider-controls'));
$('provider-form').onsubmit=async e=>{e.preventDefault();if(providerBusy)return;providerBusy=true;$('provider-start').disabled=true;try{if(unlinking){await request('/api/auth/unlink',{method:selectedProvider,password:$('current-password').value});signedOut();}}catch(error){$('feedback').textContent=error.message;$('provider-dialog').close();}finally{providerBusy=false;$('provider-start').disabled=false;$('current-password').value='';render();}};
$('provider-controls').addEventListener('passport-identity-linked',async()=>{await load();$('provider-dialog').close();});
for(const dialog of ['email','provider']){
 document.querySelectorAll(`[data-passport-close="${dialog}"]`).forEach(button=>button.onclick=()=>{if(dialog==='email'&&busy)return;$(dialog+'-dialog').close();});
 $(dialog+'-dialog').addEventListener('close',()=>{if(dialog==='email')for(const id of ['email','email-current-password','new-password','confirm','code'])$(id).value='';else $('current-password').value='';});
}
$('email-dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
profile.addEventListener('close',()=>{generation++;loaded=false;status=null;identityStatus=null;details.open=false;clearInterval(timer);for(const name of ['email','provider'])if($(name+'-dialog').open)$(name+'-dialog').close();render();});
document.addEventListener('limitrss-language-change',render);render();
