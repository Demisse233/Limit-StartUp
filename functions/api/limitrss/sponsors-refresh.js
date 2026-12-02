import {syncSponsors} from './sponsors.js';
// Private Cron authentication. Never accept credentials via URL or log headers.
export async function onRequestPost({request,env}) {
  const supplied=request.headers.get('Authorization')||'';
  if(!env.SPONSOR_REFRESH_SECRET || supplied.length>256)return new Response(null,{status:403});
  const bytes=new TextEncoder();
  const [a,b]=await Promise.all([supplied,'Bearer '+env.SPONSOR_REFRESH_SECRET].map(value=>crypto.subtle.digest('SHA-256',bytes.encode(value))));
  const x=new Uint8Array(a),y=new Uint8Array(b);let diff=0;for(let i=0;i<x.length;i++)diff|=x[i]^y[i];
  if(diff)return new Response(null,{status:403});
  const started=Date.now();
  try {await syncSponsors(env);return Response.json({ok:true},{headers:{'Cache-Control':'no-store'}});}
  catch {console.error(JSON.stringify({module:'sponsors',event:'refresh',result:'failed',durationMs:Date.now()-started}));return new Response(null,{status:503});}
}
