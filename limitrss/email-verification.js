// Shared registration controls. No codes or email addresses are persisted.
(()=>{
const copy={
  "zh": {
    "verification_required": "请先获取并填写 6 位邮箱验证码。",
    "verification_invalid": "验证码不正确，请检查后重试。",
    "verification_expired": "验证码已过期或不可用，请重新获取。",
    "verification_attempts_exceeded": "验证码错误次数过多，请重新获取。",
    "verification_cooldown": "验证码发送过于频繁，请等待倒计时结束。",
    "email_quota_exceeded": "验证邮件发送额度已用尽，请稍后再试。",
    "email_service_unavailable": "验证邮件暂时无法发送，请稍后重试。",
    "code_sent": "验证码已发送，10 分钟内有效。请检查收件箱和垃圾邮件。",
    "send_code": "发送验证码",
    "sending_code": "正在发送…",
    "verification_label": "邮箱验证码",
    "resend_code": "重新发送",
    "code_hint": "请输入 6 位验证码",
    "rate_limited": "操作过于频繁，请稍后再试。",
    "network": "网络连接失败，请重试。",
    "invalid_email": "请输入有效的邮箱地址。",
    "captcha_required": "请先完成人机验证。"
  },
  "en": {
    "verification_required": "Request and enter the 6-digit email verification code.",
    "verification_invalid": "The verification code is incorrect. Check it and try again.",
    "verification_expired": "The verification code has expired or is unavailable. Request a new one.",
    "verification_attempts_exceeded": "Too many incorrect attempts. Request a new verification code.",
    "verification_cooldown": "Please wait for the countdown before requesting another code.",
    "email_quota_exceeded": "The verification email quota has been reached. Please try again later.",
    "email_service_unavailable": "Verification email is temporarily unavailable. Please try again later.",
    "code_sent": "Code sent. It expires in 10 minutes. Check your inbox and spam folder.",
    "send_code": "Send code",
    "sending_code": "Sending…",
    "verification_label": "Email verification code",
    "resend_code": "Resend code",
    "code_hint": "Enter the 6-digit code",
    "rate_limited": "Too many requests. Please try again later.",
    "network": "Connection failed. Please try again.",
    "invalid_email": "Enter a valid email address.",
    "captcha_required": "Complete the verification first."
  }
};
function mount({email,code,send,status,request,getCaptcha,resetCaptcha,language=()=> 'zh',onError=()=>{},onClear=()=>{},label}) {
 let sending=false,externalBusy=false,until=0,sent=false,timer=null,revision=0;
 const lang=()=>language()==='en'?'en':'zh';
 const text=key=>copy[lang()][key]||copy[lang()].email_service_unavailable;
 const normalized=()=>email.value.trim().toLowerCase();
 function render(){
  const seconds=Math.max(0,Math.ceil((until-Date.now())/1000));
  send.disabled=sending||externalBusy||seconds>0;
  send.setAttribute('aria-busy',String(sending));
  send.textContent=sending?text('sending_code'):seconds>0?`${text('resend_code')} (${seconds}s)`:text(sent?'resend_code':'send_code');
  code.placeholder=text('code_hint');if(label)label.textContent=text('verification_label');
  if(status.dataset.message)status.textContent=text(status.dataset.message);
  if(!seconds&&timer){clearInterval(timer);timer=null;}
 }
 function countdown(seconds){until=Date.now()+Math.min(86400,Math.max(0,seconds))*1000;if(!timer)timer=setInterval(render,1000);render();}
 function clearOnEmailChange(){revision++;code.value='';sent=false;until=0;status.dataset.message='';status.textContent='';render();}
 email.addEventListener('input',clearOnEmailChange);
 async function sendCode(){
  if(sending||externalBusy||Date.now()<until)return;
  if(!normalized()||!email.checkValidity()){onError('invalid_email');return;}
  const turnstileToken=getCaptcha();if(!turnstileToken){onError('captcha_required');return;}
  onClear();sending=true;status.dataset.message='';status.textContent='';render();
  const version=revision,target=normalized();
  try {
   const result=await request('/api/auth/email-code',{method:'POST',headers:{'Accept-Language':lang()==='en'?'en':'zh-CN'},signal:AbortSignal.timeout(12000),body:JSON.stringify({email:target,turnstileToken})});
   if(version!==revision||target!==normalized())return;
   if(result.ok!==true)throw Error('email_service_unavailable');
   sent=true;status.dataset.message='code_sent';status.textContent=text('code_sent');countdown(Number(result.retryAfter)||60);code.focus();
  }catch(error){
   if(version!==revision||target!==normalized())return;
   const key=error.code||error.message;
   onError(key);
   if(key==='verification_cooldown')countdown(Number(error.retryAfter)||60);
  }finally{sending=false;resetCaptcha();render();}
 }
 send.addEventListener('click',sendCode);render();
 return {render,isSending:()=>sending,setBusy(value){externalBusy=!!value;render();},destroy(){if(timer)clearInterval(timer);email.removeEventListener('input',clearOnEmailChange);send.removeEventListener('click',sendCode);}};
}
globalThis.LimitEmailVerification={copy,mount};
})();
