import {fixedGuard} from './fixtures/auth-guard.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Script,createContext} from 'node:vm';
import {isValidPassword,isValidRegistrationPassword} from '../functions/_lib/crypto.js';
import {onRequestPost as register} from '../functions/api/auth/register.js';
function node(){const listeners={};return {value:'',dataset:{},children:[],attributes:{},classList:{add(){}},setAttribute(k,v){this.attributes[k]=v;},append(...items){this.children.push(...items);},addEventListener(k,f){listeners[k]=f;},removeEventListener(k){delete listeners[k];},fire(k){listeners[k]?.();}};}
async function runtime(){const context=createContext({document:{createElement:()=>node()}});new Script(await readFile('limitrss/password-requirements.js','utf8')).runInContext(context);return context.LimitPasswordRequirements;}
test('registration enforces 8–16 characters with ASCII letters and digits, while existing long passwords remain supported',async()=>{
 const hints=await runtime();
 for(const [value,valid]of [['abc1234',false],['abcd1234',true],['abcdefghijklmno1',true],['abcdefghijklmnop1',false],['abcdefgh',false],['12345678',false],['中文中文1234',false],['Abc12!@#',true],['',false]]){
  assert.equal(isValidRegistrationPassword(value),valid,value);
  const state=hints.evaluate(value);assert.equal(state.length&&state.letter&&state.number,valid,value);
 }
 assert.equal(isValidPassword('LongExistingPassword123'),true);
});
test('registration API rejects 17-character passwords before CAPTCHA, storage or hashing and localizes the new limit',async()=>{
 for(const language of ['zh-CN','en']){
  const response=await register({env:{AUTH_GUARD:fixedGuard(true)},request:new Request('https://site/api/auth/register',{method:'POST',headers:{'Accept-Language':language},body:JSON.stringify({email:'reader@example.com',password:'abcdefghijklmnop1',nickname:'Reader'})})});
  assert.equal(response.status,400);const body=await response.json();assert.equal(body.error,'weak_password');assert.match(body.message,/8–16/);
 }
});
test('hints show independent live checks, character counts and accessible localized states without persisting input',async()=>{
 const hints=await runtime(),input=node(),container=node();container.id='requirements';let language='zh';
 const control=hints.mount({input,container,language:()=>language});
 assert.equal(input.maxLength,16);assert.equal(input.attributes['aria-describedby'],'requirements');
 assert.equal(control.isValid(),false);assert.equal(container.children.length,3);
 input.value='abcdefgh';input.fire('input');assert.equal(container.children[0].dataset.met,'true');assert.equal(container.children[1].dataset.met,'true');assert.equal(container.children[2].dataset.met,'false');
 input.value='abcdefg1';input.fire('input');assert.equal(control.isValid(),true);assert.ok(container.children.every(x=>x.children[0].textContent==='✓'));
 input.value='a1';input.fire('input');assert.equal(container.children[0].dataset.met,'false');assert.match(container.children[0].children[1].textContent,/2\/16/);
 language='en';control.render();assert.match(container.children[1].attributes['aria-label'],/Includes a letter.*Met/);
 assert.ok(!JSON.stringify(container).includes('abcdefg1'));control.destroy();
});
