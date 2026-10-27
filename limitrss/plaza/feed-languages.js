// Shared by the management UI, public directory and upload validation.
export const feedLanguages = [
 ['zh-hans','简体中文','Simplified Chinese'],
 ['zh-hant','繁体中文','Traditional Chinese'],
 ['en','英语','English'],['ja','日语','Japanese'],['ko','韩语','Korean'],
 ['fr','法语','French'],['de','德语','German'],['es','西班牙语','Spanish'],
 ['pt','葡萄牙语','Portuguese'],['ru','俄语','Russian'],['it','意大利语','Italian'],
 ['ar','阿拉伯语','Arabic'],['hi','印地语','Hindi'],['id','印尼语','Indonesian'],
 ['vi','越南语','Vietnamese'],['th','泰语','Thai'],['und','其他语言','Other languages'],
];
export const feedLanguageCodes = feedLanguages.map(([code])=>code);
// Map feed-declared BCP 47 variants to the options supported by Plaza.
export function normalizeFeedLanguage(value) {
 if(typeof value!=='string'||!value.trim())return null;
 const code=value.trim().replaceAll('_','-').toLowerCase();
 if(!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(code))return null;
 if(code==='zh'||code.startsWith('zh-')){const parts=code.split('-');return parts.includes('hant')?'zh-hant':parts.includes('hans')?'zh-hans':parts.some(part=>['tw','hk','mo'].includes(part))?'zh-hant':'zh-hans';}
 const base=code.split('-')[0];return feedLanguageCodes.includes(base)?base:'und';
}
export function feedLanguageName(code,locale='zh') {
 const entry=feedLanguages.find(([value])=>value===normalizeFeedLanguage(code));
 return entry?entry[locale==='en'?2:1]:(locale==='en'?'Unspecified':'未标注');
}
