import {readFile} from 'node:fs/promises';
import guard from '../../workers/auth-guard/index.js';
// Real strict-limit SQL on the fixture's D1, with deterministic native decisions.
export async function attachAuthGuard(env) {
 const sql=await readFile(new URL('../../migrations/20261202-auth-rate-limits.sql',import.meta.url),'utf8');
 for(const statement of sql.replace(/--[^\n]*/g,'').split(';').filter(s=>s.trim()))await env.DB.prepare(statement).run();
 env.AUTH_GUARD={fetch:(url,options)=>guard.fetch(new Request(url,options),{
  ...env,AUTH_BURST:{limit:async()=>({success:true})},CONFIG_BURST:{limit:async()=>({success:true})},
 })};
}

// For isolated validation tests without a D1 database or a shared rate window.
export function fixedGuard(ok) {
 return {fetch:async()=>Response.json({ok})};
}
