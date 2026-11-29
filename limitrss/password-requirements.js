// Shared registration hints. Never persist or log password input.
(()=>{
const copy={
 zh:{length:'8–16 位',letter:'包含字母（A–Z）',number:'包含数字（0–9）',requirements:'密码要求',met:'已满足',pending:'未满足'},
 en:{length:'8–16 characters',letter:'Includes a letter (A–Z)',number:'Includes a number (0–9)',requirements:'Password requirements',met:'Met',pending:'Not met'},
};
function evaluate(value){return {length:value.length>=8&&value.length<=16,letter:/[a-zA-Z]/.test(value),number:/[0-9]/.test(value),count:value.length};}
function mount({input,container,language=()=> 'zh'}){
 const rows={};container.classList.add('limit-password-rules');container.setAttribute('role','list');
 for(const rule of ['length','letter','number']){
  const row=document.createElement('span'),icon=document.createElement('span'),text=document.createElement('span');
  row.className='limit-password-rule';row.setAttribute('role','listitem');row.dataset.rule=rule;
  icon.className='limit-password-rule-icon';icon.setAttribute('aria-hidden','true');
  row.append(icon,text);container.append(row);rows[rule]={row,icon,text};
 }
 input.maxLength=16;input.minLength=8;
 if(container.id)input.setAttribute('aria-describedby',container.id);
 function render(){
  const state=evaluate(input.value),t=copy[language()==='en'?'en':'zh'];
  container.setAttribute('aria-label',t.requirements);
  for(const [rule,{row,icon,text}]of Object.entries(rows)){
   row.dataset.met=String(state[rule]);icon.textContent=state[rule]?'✓':'○';
   text.textContent=t[rule]+(rule==='length'?` · ${state.count}/16`:'');
   row.setAttribute('aria-label',text.textContent+' · '+t[state[rule]?'met':'pending']);
  }
  return state;
 }
 input.addEventListener('input',render);input.addEventListener('change',render);render();
 return {render,isValid(){const s=render();return s.length&&s.letter&&s.number;},destroy(){input.removeEventListener('input',render);input.removeEventListener('change',render);}};
}
globalThis.LimitPasswordRequirements={mount,evaluate,copy};
})();
