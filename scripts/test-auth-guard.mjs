import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import guard from '../workers/auth-guard/index.js';
import {rateLimit} from '../functions/_lib/turnstile.js';
const request = data => new Request('https://guard/check',{method:'POST',body:JSON.stringify(data)});
test('native bursts avoid DB; rejected bursts never reach DB', async()=>{
 let calls=0;
 const env={JWT_SECRET:'test-only',AUTH_BURST:{limit:async()=>({success:true})},CONFIG_BURST:{limit:async()=>({success:true})},DB:{prepare(){calls++;throw Error();}}};
 assert.deepEqual(await (await guard.fetch(request({key:'oauth:test',max:180,windowSec:300,burstOnly:true}),env)).json(),{ok:true});
 assert.equal(calls,0);
 env.AUTH_BURST.limit=async()=>({success:false});
 assert.deepEqual(await (await guard.fetch(request({key:'reset:test',max:5,windowSec:3600}),env)).json(),{ok:false});
 assert.equal(calls,0);
});
test('strict SQL enforces maximum, rollover and hashed identifiers',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'auth-limit-')),db=join(dir,'test.db');
 const sql=(query,params=[])=>{
  const result=spawnSync('python3',['-c',`import sqlite3,json,sys
c=sqlite3.connect(sys.argv[1]);c.row_factory=sqlite3.Row
q=json.loads(sys.argv[2]);p=json.loads(sys.argv[3])
if not p:c.executescript(q);row=None
else:row=c.execute(q,p).fetchone()
c.commit();print(json.dumps(dict(row) if row else None))`,db,JSON.stringify(query),JSON.stringify(params)],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);
 };
 try {
  sql(readFileSync(new URL('../migrations/20261202-auth-rate-limits.sql',import.meta.url),'utf8'));
  let bound;
  const env={JWT_SECRET:'test-only',AUTH_BURST:{limit:async()=>({success:true})},DB:{prepare(query){return {bind(...params){bound=params;return {first:async()=>sql(query,params)};}};}}};
  const input={key:'reset:private-user',max:2,windowSec:3600};
  for(const expected of [true,true,false,false])assert.equal((await (await guard.fetch(request(input),env)).json()).ok,expected);
  assert.match(bound[0],/^[a-f0-9]{64}$/);
  sql('UPDATE auth_rate_limits SET window_start=0;');
  assert.equal((await (await guard.fetch(request(input),env)).json()).ok,true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('missing or failed service denies access, never uses KV',async()=>{
 assert.equal((await rateLimit({},'reset:x',5,3600)).ok,false);
 assert.equal((await rateLimit({AUTH_GUARD:{fetch:async()=>new Response(null,{status:503})}},'reset:x',5,3600)).ok,false);
});
test('sponsor refresh rejects missing or incorrect authentication',async()=>{
 const {onRequestPost}=await import('../functions/api/limitrss/sponsors-refresh.js');
 for(const headers of [{},{Authorization:'Bearer incorrect'}]) {
  const response=await onRequestPost({request:new Request('https://site/refresh',{method:'POST',headers}),env:{SPONSOR_REFRESH_SECRET:'test-only',RL:{get(){throw Error('must not access KV');}}}});
  assert.equal(response.status,403);
 }
});
