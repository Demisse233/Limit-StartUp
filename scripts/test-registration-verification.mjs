import guard from '../workers/auth-guard/index.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Script,createContext} from 'node:vm';
import {getPlatformProxy} from 'wrangler';
import {SCHEMA_SQL} from '../functions/_lib/db.js';
import {onRequestPost as sendCode} from '../functions/api/auth/email-code.js';
import {onRequestPost as register} from '../functions/api/auth/register.js';
import {onRequestPost as login} from '../functions/api/auth/login.js';
import {emailKey,validateRegistrationCode,reserveEmailBudget,claimChallenge,rollbackChallenge,verificationCopy,sendRegistrationEmail,resendConfigured} from '../functions/_lib/registration-email.js';
import {issueCode} from './fixtures/registration-code.mjs';

async function fixture(t,fn){
 const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});
 try{
  const DB=proxy.env.DB;
  for(const sql of SCHEMA_SQL.replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await DB.prepare(sql).run();
  const env={DB,JWT_SECRET:'local-email-verification-test-secret',RESEND_API_KEY:'re_local_mock_only',RESEND_FROM:'accounts@example.com'};
  await DB.exec('CREATE TABLE auth_rate_limits(scope_key TEXT PRIMARY KEY,window_start INTEGER NOT NULL,used INTEGER NOT NULL,expires_at INTEGER NOT NULL)');
  env.AUTH_GUARD={fetch:(url,options)=>guard.fetch(new Request(url,options),{...env,AUTH_BURST:{limit:async()=>({success:true})},CONFIG_BURST:{limit:async()=>({success:true})}})};
  const deliveries=[],logs=[];let mode='ok',captcha=true;
  t.mock.method(console,'log',line=>logs.push(JSON.parse(line)));
  t.mock.method(globalThis,'fetch',async(url,options)=>{
   if(String(url).includes('siteverify'))return Response.json({success:captcha});
   if(String(url).includes('dns-query'))return Response.json({Status:0,Answer:[{type:15,data:'10 mx.example.com.'}]});
   assert.equal(String(url),'https://api.resend.com/emails');
   const body=JSON.parse(options.body);deliveries.push({body,headers:options.headers});
   if(mode==='offline')throw Error('provider body with sensitive data');
   if(mode!=='ok')return Response.json({name:mode},{status:429});
   return Response.json({id:crypto.randomUUID()});
  });
  const req=(body,language='en',ip='192.0.2.1')=>new Request('https://site/api/auth/email-code',{method:'POST',headers:{'Content-Type':'application/json','Accept-Language':language,'cf-connecting-ip':ip},body:JSON.stringify(body)});
  const send=(email='reader@example.com',overrides={},language='en',ip)=>sendCode({env,request:req({email,turnstileToken:'private-captcha',...overrides},language,ip)});
  const signup=(email,code,overrides={})=>register({env,request:req({email,emailCode:code,password:'SecretPass123',nickname:'Reader',turnstileToken:'private-captcha',...overrides})});
  await fn({DB,env,deliveries,logs,send,signup,req,setMode:v=>mode=v,setCaptcha:v=>captcha=v});
 }finally{await proxy.dispose();}
}

test('missing configuration and CAPTCHA failures never send or create accounts',t=>fixture(t,async({env,send,signup,DB,deliveries,setCaptcha})=>{
 delete env.RESEND_API_KEY;
 assert.equal((await send()).status,503);
 assert.equal((await signup('reader@example.com','123456')).status,400);
 env.RESEND_API_KEY='re_local_mock_only';setCaptcha(false);
 assert.equal((await send()).status,403);
 assert.equal(deliveries.length,0);
 assert.equal((await DB.prepare('SELECT count(*) n FROM users').first()).n,0);
}));

test('delivery activates a hashed challenge, verification creates one account, replay cannot create another',t=>fixture(t,async({env,DB,send,signup,deliveries,logs,req})=>{
 assert.equal((await signup('reader@example.com','')).status,400);
 let response=await send(' Reader@Example.com ');assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');
 const mail=deliveries[0];const code=mail.body.text.match(/\b\d{6}\b/)[0];
 assert.deepEqual(mail.body.to,['reader@example.com']);assert.match(mail.body.html,new RegExp(code));
 assert.match(mail.headers['Idempotency-Key'],/^limit-register\/[\w-]+$/);
 const row=await DB.prepare('SELECT * FROM registration_email_challenges').first();
 assert.equal(row.sent,1);assert.ok(!JSON.stringify(row).includes('reader@example.com'));assert.notEqual(row.code_hash,code);
 response=await send();assert.equal(response.status,429);assert.equal(deliveries.length,1);assert.ok(Number(response.headers.get('Retry-After'))>0);
 const wrong=await signup('other@example.com',code);assert.equal((await wrong.json()).error,'verification_expired');
 const results=await Promise.all([signup('reader@example.com',code),signup('reader@example.com',code)]);
 assert.equal(results.filter(r=>r.status===200).length,1);
 assert.equal((await DB.prepare('SELECT count(*) n FROM users').first()).n,1);
 assert.equal((await DB.prepare('SELECT sent FROM registration_email_challenges').first()).sent,2);
 assert.equal((await signup('other@example.com',code)).status,400);
 response=await login({env,request:req({email:'reader@example.com',password:'SecretPass123',turnstileToken:'private-captcha'})});assert.equal(response.status,200);
 const serialized=JSON.stringify(logs);for(const secret of ['reader@example.com',code,'private-captcha','SecretPass123',env.RESEND_API_KEY])assert.ok(!serialized.includes(secret));
 assert.ok(logs.some(x=>x.event==='registration_email_send_result'&&x.code==='ok'));
 assert.ok(logs.some(x=>x.event==='registration_email_verify_result'&&x.code==='verification_expired'));
}));

test('expired codes, five wrong attempts and successful resends enforce verification rules',t=>fixture(t,async({DB,env,send,deliveries})=>{
 const email='expiry@example.com';await issueCode(env,email,'123456',Date.now()-600001);
 assert.equal((await validateRegistrationCode(env,email,'123456')).code,'verification_expired');
 await issueCode(env,email);
 for(let n=1;n<=5;n++)assert.equal((await validateRegistrationCode(env,email,'000000')).code,n===5?'verification_attempts_exceeded':'verification_invalid');
 assert.equal((await validateRegistrationCode(env,email,'123456')).code,'verification_attempts_exceeded');
 await DB.prepare('UPDATE registration_email_challenges SET next_send_at=0').run();
 assert.equal((await send(email,{},'zh-CN')).status,200);
 const code=deliveries.at(-1).body.text.match(/\d{6}/)[0];assert.match(deliveries.at(-1).body.subject,/验证码/);
 const current=await DB.prepare('SELECT attempts FROM registration_email_challenges').first();assert.equal(current.attempts,0);
 assert.equal((await validateRegistrationCode(env,email,code)).ok,true);
}));

test('provider quota and transient failures preserve the earlier valid code and report failure',t=>fixture(t,async({DB,env,send,setMode,deliveries,logs})=>{
 const email='retry@example.com';await issueCode(env,email,'123456');
 await DB.prepare('UPDATE registration_email_challenges SET next_send_at=0,attempts=2').run();
 for(const mode of ['daily_quota_exceeded','monthly_quota_exceeded','rate_limit_exceeded','offline']){
  setMode(mode);const response=await send(email);assert.equal(response.status,503);
  assert.equal((await response.json()).error,mode.includes('quota')?'email_quota_exceeded':'email_service_unavailable');
  const row=await DB.prepare('SELECT sent,attempts FROM registration_email_challenges').first();assert.deepEqual(row,{sent:1,attempts:2});
 }
 assert.equal((await validateRegistrationCode(env,email,'123456')).ok,true);
 assert.equal(deliveries.length,4);assert.ok(logs.some(x=>x.code==='email_quota_exceeded'));
}));

test('parallel sends and D1 budgets prevent duplicate mail and quota overspending',t=>fixture(t,async({env,send,deliveries,DB})=>{
 const responses=await Promise.all(Array.from({length:6},()=>send('parallel@example.com')));
 assert.equal(responses.filter(r=>r.status===200).length,1);assert.equal(deliveries.length,1);
 const budgets=await Promise.all(Array.from({length:12},()=>reserveEmailBudget(env,'test-concurrent',3,3600000)));
 assert.equal(budgets.filter(r=>r.ok).length,3);
 env.REGISTRATION_EMAIL_DAILY_LIMIT='1';
 const full=await send('second@example.com');assert.equal(full.status,429);assert.equal((await full.json()).error,'email_quota_exceeded');
 assert.equal(deliveries.length,1);assert.equal((await DB.prepare('SELECT count(*) n FROM registration_email_challenges').first()).n,1);
}));

test('rollback does not restore stale attempt counts and new challenges invalidate older verification',t=>fixture(t,async({env,DB})=>{
 const email='claim@example.com';await issueCode(env,email);
 await DB.prepare('UPDATE registration_email_challenges SET next_send_at=0,attempts=3').run();
 const first=await claimChallenge(env,email);assert.equal(first.ok,true);
 assert.equal((await validateRegistrationCode(env,email,'123456')).ok,false);
 await rollbackChallenge(env,first);
 assert.equal((await DB.prepare('SELECT attempts FROM registration_email_challenges').first()).attempts,3);
 const old=await validateRegistrationCode(env,email,'123456');assert.equal(old.ok,true);
 const next=await claimChallenge(env,email);assert.equal(next.ok,true);
 assert.notEqual(next.id,old.id);await rollbackChallenge(env,next);
}));

test('additive migration preserves existing accounts and can be applied twice',t=>fixture(t,async({env,DB})=>{
 const sql=await readFile('migrations/20261119-registration-email.sql','utf8');
 for(let n=0;n<2;n++)for(const stmt of sql.replace(/--[^\n]*/g,'').split(';').filter(x=>x.trim()))await DB.prepare(stmt).run();
 await DB.prepare("INSERT INTO users(id,email,password_salt,password_hash,created_at,updated_at) VALUES('legacy','legacy@example.com','salt','hash',1,1)").run();
 assert.equal((await DB.prepare("SELECT password_hash FROM users WHERE id='legacy'").first()).password_hash,'hash');
 const tables=await DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'registration_email_%' OR name='account_email_verifications') ORDER BY name").all();
 assert.deepEqual(tables.results.map(row=>row.name),['registration_email_budgets','registration_email_challenges']);
 assert.deepEqual(Object.keys(verificationCopy.en).sort(),Object.keys(verificationCopy.zh).sort());
}));

test('delivery timeout bounds stalled response bodies',async t=>{
 t.mock.method(console,'log',()=>{});
 t.mock.method(globalThis,'fetch',async()=>({ok:true,json:()=>new Promise(()=>{})}));
 // Advance only the provider timeout; real cleanup still runs.
 t.mock.method(globalThis,'setTimeout',callback=>{queueMicrotask(callback);return 1;});
 const result=await sendRegistrationEmail({RESEND_FROM:'accounts@example.com',RESEND_API_KEY:'re_mock'},'timeout@example.com',{id:'test',code:'123456'},'en');
 assert.deepEqual(result,{ok:false,code:'email_service_unavailable'});
});

function element(value='') {const listeners={};return {value,disabled:false,textContent:'',dataset:{},placeholder:'',setAttribute(){},focus(){this.focused=true;},checkValidity:()=>true,addEventListener:(key,fn)=>listeners[key]=fn,removeEventListener(){},fire:key=>listeners[key]?.()};}
test('shared controls prevent double sends, localize countdown, reset CAPTCHA and ignore stale email responses',async()=>{
 const context=createContext({Date,Math,Number,AbortSignal,setInterval:()=>1,clearInterval(){}});
 new Script(await readFile('limitrss/email-verification.js','utf8')).runInContext(context);
 const email=element('Reader@example.com'),code=element(),send=element(),status=element(),label=element();let complete,calls=0,resets=0,error='',language='zh';
 const controls=context.LimitEmailVerification.mount({email,code,send,status,label,language:()=>language,getCaptcha:()=> 'mock-captcha',resetCaptcha:()=>resets++,onError:key=>error=key,request:async(path,options)=>{calls++;assert.equal(path,'/api/auth/email-code');assert.equal(JSON.parse(options.body).email,'reader@example.com');return new Promise(resolve=>complete=resolve);}});
 const pending=send.fire('click');await send.fire('click');assert.equal(calls,1);assert.equal(controls.isSending(),true);
 complete({ok:true,retryAfter:60});await pending;assert.equal(resets,1);assert.equal(code.focused,true);assert.match(status.textContent,/10 分钟/);assert.equal(send.disabled,true);
 language='en';controls.render();assert.match(status.textContent,/10 minutes/);assert.match(send.textContent,/Resend code/);
 email.value='new@example.com';email.fire('input');assert.equal(send.disabled,false);assert.equal(code.value,'');assert.equal(status.textContent,'');
 controls.setBusy(true);await send.fire('click');assert.equal(calls,1);controls.destroy();
 // Separate request to verify stale completion does not affect the changed email.
 const e=element('reader@example.com'),c=element(),b=element(),s=element();let finish;
 context.LimitEmailVerification.mount({email:e,code:c,send:b,status:s,getCaptcha:()=> 'mock',resetCaptcha:()=>resets++,onError:key=>error=key,request:()=>new Promise(resolve=>finish=resolve)});
 const p=b.fire('click');e.value='other@example.com';e.fire('input');finish({ok:true,retryAfter:60});await p;assert.equal(s.textContent,'');assert.equal(b.disabled,false);assert.equal(resets,2);assert.equal(error,'');
});

test('both entry points collect and export bounded verification diagnostics without inputs',async()=>{
 const data=new Map();let exported;
 const context=createContext({Date,JSON,Number,Set,Blob,sessionStorage:{getItem:key=>data.get(key),setItem:(k,v)=>data.set(k,v)},URL:{createObjectURL:b=>{exported=b;return 'blob:test';},revokeObjectURL(){}},document:{createElement:()=>({click(){}})},setTimeout(){}});
 new Script(await readFile('limitrss/auth-diagnostics.js','utf8')).runInContext(context);
 const diag=context.LimitRSSAuthDiagnostics;
 for(let n=0;n<55;n++)diag.record('verification_invalid',400,n,'email_code_result');
 diag.record('email_quota_exceeded',429,10,'email_code_result');diag.exportDiagnostics();
 const entries=JSON.parse(await exported.text()).entries;assert.equal(entries.length,50);assert.equal(entries.at(-1).code,'email_quota_exceeded');assert.equal(entries.at(-1).event,'email_code_result');
 for(const path of ['index.html','limitrss/plaza/session-runtime.js'])assert.match(await readFile(path,'utf8'),/email_code_result/);
 const html=await readFile('index.html','utf8');for(const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))if(match[1].trim())new Script(match[1]);
});

// Exercise Wrangler's effective bindings, not only manually supplied test values.
test('deployment config provides the sender and budget without dashboard-only variables',async()=>{
 const proxy=await getPlatformProxy({configPath:'wrangler.toml',persist:false});
 try{
  assert.equal(proxy.env.RESEND_FROM,'noreply@auth.demisse.cn');
  assert.equal(Number(proxy.env.REGISTRATION_EMAIL_DAILY_LIMIT),90);
  assert.equal(resendConfigured({...proxy.env,JWT_SECRET:'test-secret',RESEND_API_KEY:'re_mock_only'}),true);
 }finally{await proxy.dispose();}
});


test('published templates follow the selected language and preserve leading zeroes',async t=>{
 const bodies=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{bodies.push(JSON.parse(options.body));return Response.json({id:'mock-delivery'});});
 t.mock.method(console,'log',()=>{});
 const env={RESEND_FROM:'accounts@example.com',RESEND_API_KEY:'re_mock',RESEND_VERIFY_TEMPLATE_ZH:'zh-template',RESEND_VERIFY_TEMPLATE_EN:'en-template'};
 for(const language of ['zh','en'])assert.equal((await sendRegistrationEmail(env,'mock@example.com',{id:language,code:'038291'},language)).ok,true);
 assert.deepEqual(bodies.map(x=>x.template),[{id:'zh-template',variables:{CODE:'038291'}},{id:'en-template',variables:{CODE:'038291'}}]);
 for(const body of bodies){assert.equal(body.html,undefined);assert.equal(body.text,undefined);assert.equal(body.from,'Limit <accounts@example.com>');}
});
