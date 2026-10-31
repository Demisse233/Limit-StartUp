import {authRequest,readToken} from './session.js';
import {diagnose,exportDiagnostics} from './diagnostics.js';
import {feedLanguages,feedLanguageName} from './feed-languages.js?v=20261027-share-test';
const $=id=>document.getElementById(id);
export function parseOpml(text){
 if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('invalidOpml');
 const doc=new DOMParser().parseFromString(text,'application/xml');
 if(doc.querySelector('parsererror')||doc.documentElement.localName.toLowerCase()!=='opml')throw Error('invalidOpml');
 const seen=new Set(),feeds=[];
 for(const outline of doc.querySelectorAll('outline')){
  const raw=outline.getAttribute('xmlUrl')||outline.getAttribute('xmlurl');if(!raw)continue;
  let url;try{url=canonicalUrl(raw);}catch{throw Error('invalidUrl');}
  if(seen.has(url))continue;seen.add(url);feeds.push({url,title:(outline.getAttribute('title')||outline.getAttribute('text')||'').slice(0,200)});
  if(feeds.length>100)throw Error('tooManyFeeds');
 }
 if(!feeds.length)throw Error('emptyOpml');return feeds;
}
export function canonicalUrl(value){const url=new URL(value.trim());if(!['http:','https:','rsshub:'].includes(url.protocol)||url.username||url.password)throw Error('invalidUrl');url.hash='';return url.href;}
export function setupShare({t,onShared}){
 const categories=['technology','development','news','gaming','culture','life','other'];
 let mode='rss',busy=false,operation='',rows=[],inputKey='',lastMessage='',lastCounts=null,generation=0,activeRequest;
 let opening=false,verified=false,openFailed=false,openSequence=0,openRequest;
 const fields=['share-url','share-file','rss-tab','opml-tab','share-category','share-language','share-close'];
 const locale=()=>document.documentElement.lang.startsWith('en')?'en':'zh';
 const terminal=row=>['created','duplicate'].includes(row.status);
 const ready=row=>!terminal(row)&&row.receipt&&row.status!=='blocked';
 function options(select,kind,selected='auto',suggestion,tested=false){
  const choices=[['auto',suggestion?t('autoSuggested')(kind==='category'?t(suggestion):feedLanguageName(suggestion,locale())):t(tested?'autoNotDetected':'autoDetect')],...(kind==='category'?categories.map(code=>[code,t(code)]):[['',t('unknownLanguage')],...feedLanguages.map(([code,zh,en])=>[code,locale()==='en'?en:zh])])];
  select.replaceChildren(...choices.map(([value,text])=>{const option=document.createElement('option');option.value=value;option.textContent=text;return option;}));select.value=selected;
 }
 function reset(){rows=[];inputKey='';lastCounts=null;lastMessage='';render();}
 function setMode(value,focus=false){if(busy)return;if(mode!==value)reset();mode=value;for(const name of ['rss','opml']){const selected=mode===name;$(name+'-tab').setAttribute('aria-selected',String(selected));$(name+'-tab').tabIndex=selected?0:-1;$(name+'-panel').hidden=!selected;}$('share-url').required=mode==='rss';$('share-file').required=mode==='opml';$('share-url').disabled=busy||mode!=='rss';$('share-file').disabled=busy||mode!=='opml';if(focus)$(mode+'-tab').focus();}
 function metadata(row){return {...(row.categoryChoice!=='auto'?{category:row.categoryChoice}:{}),...(row.languageChoice!=='auto'?{language:row.languageChoice||null}:{})};}
 function render(){
  $('share-dialog').setAttribute('aria-busy',String(opening));
  $('share-loading').hidden=!opening&&!openFailed;
  $('share-loading').querySelector('.share-spinner').hidden=!opening;
  $('share-loading-text').textContent=t(opening?'openingShare':'sessionFailed');
  $('share-open-retry').hidden=!openFailed;
  $('share-form').hidden=!verified;
  $('share-dialog').querySelector('[role=tablist]').hidden=!verified;

  for(const kind of ['category','language']){const select=$('share-'+kind);options(select,kind,select.selectedIndex<0?'auto':select.value,rows.length===1?rows[0][kind]:null,rows.length===1&&!!rows[0].testStatus);}
  const available=rows.filter(ready),needsTest=rows.some(row=>!terminal(row)&&row.status!=='blocked'&&!row.receipt);
  $('share-test').textContent=t(busy&&operation==='test'?'testing':rows.length?'testAgain':'testFeeds');$('share-test').disabled=busy;
  $('share-submit').textContent=t(busy&&operation==='share'?'sharing':available.some(row=>row.testStatus==='failed')?'forceShare':'shareSubmit');
  $('share-submit').disabled=busy||!available.length||needsTest;
  $('share-message').textContent=lastCounts?t('shareSummary')(lastCounts):lastMessage?t(lastMessage):'';
  $('share-message').dataset.state=lastCounts&&!lastCounts.rejected?'success':'';
  $('share-results').replaceChildren(...rows.map((row,index)=>{
   const li=document.createElement('li');li.dataset.status=row.status;
   const title=document.createElement('div');title.className='share-result-title';title.textContent=`${row.title||row.url} — ${t(['passed','failed','unknown','blocked'].includes(row.status)?'test_'+row.status:row.status)}`;li.append(title);
   if(row.testStatus&&!row.language&&!terminal(row)){const hint=document.createElement('p');hint.className='account-dialog-hint';hint.textContent=t(row.testStatus==='unknown'?'rsshubLanguageHint':'languageNotDetectedHint');li.append(hint);}
   if(row.code){const reason=document.createElement('p');reason.className='account-dialog-hint';reason.textContent=/^http_\d{3}$/.test(row.code)?t('testHttpError')(row.code.slice(5)):t(row.code==='test_expired'?'testExpired':blockedCodes.has(row.code)?'blockedHint':({invalid_feed:'testInvalidFeed',dns_error:'testDnsError',too_large:'testTooLarge',redirect_limit:'testRedirectLimit'}[row.code]||'testNetworkError'));li.append(reason);}
   if(rows.length>1&&!terminal(row)){
    const controls=document.createElement('div');controls.className='share-metadata';
    for(const kind of ['category','language']){const label=document.createElement('label');label.textContent=t(kind==='language'?'feedLanguage':'category');const select=document.createElement('select');select.setAttribute('aria-label',t('rowMetadata')(index+1,t(kind==='language'?'feedLanguage':'category')));options(select,kind,row[kind+'Choice'],row[kind],!!row.testStatus);select.disabled=busy;select.onchange=()=>{row[kind+'Choice']=select.value;};label.append(select);controls.append(label);}li.append(controls);
   }
   return li;
  }));
  $('export-diagnostics').hidden=!lastMessage&&!rows.some(row=>['rejected','failed','blocked'].includes(row.status));
 }
 const blockedCodes=new Set(['invalid_url','private_url','unsafe_origin','invalid_category','invalid_language']);
 function login(){try{sessionStorage.setItem('plaza-share-pending','1');}catch{}location.href='../login/?next='+encodeURIComponent('/limitrss/plaza/');}
 async function open(){
  if(busy||opening)return;if(!readToken()){login();return;}
  const sequence=++openSequence,token=readToken(),started=performance.now();
  opening=true;verified=false;openFailed=false;
  if(!$('share-dialog').open)$('share-dialog').showModal();render();
  openRequest=new AbortController();const timer=setTimeout(()=>openRequest?.abort(),12000);
  diagnose('share_open_started');
  try{await authRequest('/api/auth/me',{signal:openRequest.signal});
   if(sequence!==openSequence||token!==readToken())return;verified=true;diagnose('share_open_ready',{durationMs:Math.round(performance.now()-started)});
  }catch(error){if(sequence!==openSequence)return;
   diagnose('share_open_failed',{code:error.message==='unauthorized'?'unauthorized':'unavailable',durationMs:Math.round(performance.now()-started)});
   if(error.message==='unauthorized'||!readToken()){$('share-dialog').close();login();return;}openFailed=true;
  }finally{clearTimeout(timer);if(sequence===openSequence){opening=false;openRequest=null;render();}}
 }
 $('share-open-retry').onclick=()=>void open();
 $('share-dialog').addEventListener('close',()=>{openSequence++;openRequest?.abort();openRequest=null;opening=false;verified=false;openFailed=false;});
 $('contribute').onclick=open;$('share-close').onclick=()=>{if(!busy)$('share-dialog').close();};$('share-dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
 for(const name of ['rss','opml']){$(name+'-tab').onclick=()=>setMode(name);$(name+'-tab').onkeydown=event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();setMode(event.key==='Home'?'rss':event.key==='End'?'opml':mode==='rss'?'opml':'rss',true);}};}
 for(const id of ['share-url','share-file'])$(id).addEventListener(id==='share-file'?'change':'input',()=>{if(!busy)reset();});
 for(const kind of ['category','language'])$('share-'+kind).onchange=()=>{for(const row of rows)if(!terminal(row))row[kind+'Choice']=$('share-'+kind).value;render();};
 $('export-diagnostics').onclick=exportDiagnostics;
 async function readInputs(current){
  let feeds,key;
  if(mode==='rss'){feeds=[{url:canonicalUrl($('share-url').value)}];key=feeds[0].url;}
  else{const file=$('share-file').files[0];if(!file)throw Error('chooseFile');if(file.size>1024*1024)throw Error('fileTooLarge');const text=await file.text();feeds=parseOpml(text);key=text;}
  if(current!==generation)return;
  if(key!==inputKey){rows=feeds.map(feed=>({...feed,status:'waiting',categoryChoice:$('share-category').value,languageChoice:$('share-language').value}));inputKey=key;}
 }
 async function run(kind){
  if(busy||!verified)return;const current=generation;operation=kind;lastCounts=null;lastMessage='';busy=true;fields.forEach(id=>$(id).disabled=true);const started=performance.now();activeRequest=new AbortController();
  try{
   await readInputs(current);if(current!==generation)return;
   if(kind==='share'&&rows.some(row=>!terminal(row)&&row.status!=='blocked'&&!row.receipt))throw Error('testFirst');
   const pending=rows.filter(row=>kind==='test'?!terminal(row):ready(row));
   if(!pending.length)throw Error(kind==='test'?'nothingToTest':'testFirst');
   lastMessage=kind==='test'?'testing':'sharing';render();
   const batchSize=kind==='test'?10:5;
   for(let offset=0;offset<pending.length;offset+=batchSize){
    const batch=pending.slice(offset,offset+batchSize);
    if(kind==='test')batch.forEach(row=>{row.status='testing';row.receipt=null;row.code=null;});render();
    const data=await authRequest('/api/limitrss/plaza/share'+(kind==='test'?'/test':''),{method:'POST',body:JSON.stringify({feeds:batch.map(row=>kind==='test'?{url:row.url,title:row.title}:{url:row.url,title:row.title,receipt:row.receipt,force:row.testStatus==='failed',...metadata(row)})}),signal:AbortSignal.any([activeRequest.signal,AbortSignal.timeout(90000)])});
    if(current!==generation)return;
    const valid=kind==='test'?['passed','unknown','failed','blocked','duplicate']:['created','duplicate','rejected'];
    if(!Array.isArray(data.results)||data.results.length!==batch.length||data.results.some((result,index)=>result.index!==index||!valid.includes(result.status)))throw Error('unavailable');
    batch.forEach((row,index)=>{const result=data.results[index];row.status=result.status;row.code=result.code;
     if(['failed','blocked','rejected'].includes(result.status))diagnose(kind==='test'?'share_test_item_failed':'share_item_failed',{code:result.code||'test_failed',durationMs:Math.round(performance.now()-started)});
     if(kind==='test'){row.testStatus=result.status;row.receipt=result.receipt;row.title=result.title||row.title;row.category=result.category;row.language=result.language;}
     else if(result.code==='test_expired'){row.receipt=null;}
    });
    diagnose(kind==='test'?'share_test_batch_completed':'share_batch_completed',{count:batch.length,durationMs:Math.round(performance.now()-started)});render();
   }
   if(kind==='share'){const forced=pending.filter(row=>row.testStatus==='failed'&&row.status==='created').length;if(forced)diagnose('share_forced',{count:forced,durationMs:Math.round(performance.now()-started)});lastCounts=rows.reduce((counts,row)=>(counts[terminal(row)?row.status:'rejected']++,counts),{created:0,duplicate:0,rejected:0});lastMessage='';onShared();}
   else lastMessage=rows.every(terminal)?'nothingToTest':rows.some(row=>row.status==='failed')?'testFailureHint':rows.some(row=>row.status==='blocked')?'blockedHint':'testComplete';
   diagnose(kind==='test'?'share_test_completed':'share_completed',{status:rows.some(row=>['failed','blocked','rejected'].includes(row.status))?207:200,count:rows.length,durationMs:Math.round(performance.now()-started)});
  }catch(error){if(current!==generation)return;lastMessage=['invalidOpml','emptyOpml','tooManyFeeds','invalidUrl','chooseFile','fileTooLarge','testFirst','nothingToTest'].includes(error.message)?error.message:error.message==='unauthorized'?'signInAgain':error.message==='rate_limited'?'rateLimited':kind==='test'?'testServiceFailed':'shareFailed';for(const row of rows)if(row.status==='testing')row.status='waiting';diagnose(kind==='test'?'share_test_failed':'share_failed',{code:lastMessage,durationMs:Math.round(performance.now()-started)});}
  finally{if(current===generation){busy=false;fields.forEach(id=>$(id).disabled=false);setMode(mode);render();}}
 }
 $('share-test').onclick=()=>{if($('share-form').reportValidity())void run('test');};
 $('share-form').onsubmit=event=>{event.preventDefault();void run('share');};
 document.addEventListener('plaza-account-session-ended',()=>{generation++;activeRequest?.abort();busy=false;$('share-url').value='';$('share-file').value='';$('share-category').value='auto';$('share-language').value='auto';rows=[];inputKey='';lastCounts=null;lastMessage='';fields.forEach(id=>$(id).disabled=false);setMode(mode);$('share-dialog').close();render();});
 try{if(sessionStorage.getItem('plaza-share-pending')&&readToken()){sessionStorage.removeItem('plaza-share-pending');void open();}}catch{}
 setMode('rss');render();return {localize:render};
}
