import test from 'node:test';
import assert from 'node:assert/strict';
import {buildImportLink} from '../limitrss/plaza/import-link.js';
const feed={id:'a'.repeat(32),title:'中文 & News + #',url:'rsshub://hypergryph/arknights/news#',icon:'https://example.com/icon.png?a=1&b=2'};
test('website import link preserves encoded address, Unicode name and icon',()=>{
 const value=buildImportLink(feed),uri=new URL(value);assert.equal(uri.protocol,'limitrss:');assert.equal(uri.hostname,'plaza');assert.equal(uri.pathname,'/import');for(const [key,expected]of Object.entries({id:feed.id,title:feed.title,url:feed.url,icon:feed.icon}))assert.equal(uri.searchParams.get(key),expected);assert.ok(value.length<=4096);
});
test('unsafe or missing metadata falls back to the backwards-compatible ID link',()=>{
 assert.equal(buildImportLink({...feed,url:'javascript:alert(1)'}),'limitrss://plaza/import?id='+feed.id);
 assert.equal(new URL(buildImportLink({...feed,icon:'https://user:secret@example.com/a'})).searchParams.has('icon'),false);
 assert.equal(buildImportLink({...feed,id:'bad'}),null);
});
test('large optional metadata is dropped rather than opening an oversized URL',()=>{
 const value=buildImportLink({...feed,url:'https://example.com/'+ '中'.repeat(500),icon:'https://example.com/'+ '中'.repeat(500)});assert.ok(value.length<=4096);assert.equal(new URL(value).searchParams.get('id'),feed.id);
});
