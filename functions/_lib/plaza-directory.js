import {accountProfiles} from './public-profiles.js';
import {publicPremiumUsers} from './limitrss-membership.js';
import {respond,publicFeed,categories} from './plaza.js';
import {normalizeFeedLanguage,feedLanguageCodes} from '../../limitrss/plaza/feed-languages.js';
const statuses=['pending','healthy','degraded','failed','unknown'];
const rawLanguage="lower(replace(language,'_','-'))";
const baseLanguage=`CASE WHEN instr(${rawLanguage},'-')>0 THEN substr(${rawLanguage},1,instr(${rawLanguage},'-')-1) ELSE ${rawLanguage} END`;
// Apply the same language families to historical rows without rewriting data.
const canonicalLanguage=`CASE
 WHEN language IS NULL OR language='' THEN NULL
 WHEN ${rawLanguage}='zh' OR ${rawLanguage} LIKE 'zh-%' THEN CASE
  WHEN '-'||${rawLanguage}||'-' LIKE '%-hant-%' THEN 'zh-hant'
  WHEN '-'||${rawLanguage}||'-' LIKE '%-hans-%' THEN 'zh-hans'
  WHEN '-'||${rawLanguage}||'-' LIKE '%-tw-%' OR '-'||${rawLanguage}||'-' LIKE '%-hk-%' OR '-'||${rawLanguage}||'-' LIKE '%-mo-%' THEN 'zh-hant'
  ELSE 'zh-hans' END
 WHEN (${baseLanguage}) IN (${feedLanguageCodes.filter(code=>!code.startsWith('zh-')).map(code=>`'${code}'`).join(',')}) THEN (${baseLanguage})
 ELSE 'und' END`;

export async function listPlazaFeeds({request,env}) {
 const started=Date.now();
 try {
  const query=new URL(request.url).searchParams;
  const q=(query.get('q')??'').trim().slice(0,100),category=query.get('category'),status=query.get('status'),language=query.get('language');
  const pageSize=[10,20,30,50].includes(Number(query.get('pageSize')))?Number(query.get('pageSize')):30;
  let page=Math.max(1,Math.min(10000,parseInt(query.get('page'))||1));
  const where=['published=1',"NOT EXISTS (SELECT 1 FROM plaza_feed_controls c WHERE c.feed_id=id AND (c.hidden=1 OR c.deleted_at IS NOT NULL))"],args=[];
  const visibility=where.join(' AND ');
  const sharer=query.get('sharer');
  if(sharer==='anonymous')where.push('sharer_id IS NULL');
  else if(sharer==='deleted')where.push("sharer_id='deleted'");
  else if(sharer){
   // Use a public feed as the selection key. Never expose account IDs.
   where.push(`sharer_id=(SELECT sharer_id FROM directory WHERE id=? AND ${visibility})`);
   args.push(sharer);
  }
  if(q){where.push('(title LIKE ? ESCAPE \'\\\' OR url LIKE ? ESCAPE \'\\\')');const term=`%${q.replace(/[\\%_]/g,'\\$&')}%`;args.push(term,term);}
  if(categories.includes(category)){where.push('category=?');args.push(category);}
  if(statuses.includes(status)){where.push("(CASE WHEN lower(url) LIKE 'rsshub://%' THEN 'unknown' ELSE status END)=?");args.push(status);}
  if(language==='unknown')where.push('(language IS NULL OR language=\'\')');
  else if(language && /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i.test(language)){
   where.push(`(${canonicalLanguage})=?`);args.push(normalizeFeedLanguage(language));
  }
  const source=`(SELECT f.*,CASE WHEN p.user_id='' THEN 'deleted' ELSE p.user_id END AS sharer_id,s.language,COALESCE(s.copy_count,0) AS copy_count,COALESCE(s.import_count,0) AS import_count FROM plaza_feeds f LEFT JOIN plaza_feed_stats s ON s.feed_id=f.id LEFT JOIN plaza_contributions p ON p.feed_id=f.id)`;
  const clause=where.join(' AND ');
  const prefix=sharer && !['anonymous','deleted'].includes(sharer) ? `WITH directory AS ${source} ` : '';
  const sorts={popularity:'(copy_count+import_count) DESC,created_at DESC,id ASC',newest:'created_at DESC,id ASC',name:'title COLLATE NOCASE ASC,created_at DESC,id ASC'};
  const sort=Object.hasOwn(sorts,query.get('sort'))?query.get('sort'):'popularity';
  const total=await (env.LIMITRSS_DB ?? env.DB).prepare(`${prefix}SELECT COUNT(*) AS total FROM ${source} WHERE ${clause}`).bind(...args).first();
  page=Math.min(page,Math.max(1,Math.ceil(total.total/pageSize)));
  const rows=await (env.LIMITRSS_DB ?? env.DB).prepare(`${prefix}SELECT * FROM ${source} WHERE ${clause} ORDER BY ${sorts[sort]} LIMIT ? OFFSET ?`).bind(...args,pageSize,(page-1)*pageSize).all();
  const [sharers, premiumUsers, languages] = await Promise.all([
    query.get('includeSharers')==='1' ? (env.LIMITRSS_DB ?? env.DB).prepare(`
     SELECT CASE WHEN sharer_id IS NULL THEN 'anonymous' WHEN sharer_id='deleted' THEN 'deleted' ELSE MIN(id) END AS value,
            sharer_id
     FROM ${source} WHERE ${visibility} GROUP BY sharer_id ORDER BY value LIMIT 500`).all() : null,
    publicPremiumUsers(env, rows.results.map(row => row.sharer_id)),
    (env.LIMITRSS_DB ?? env.DB).prepare('SELECT DISTINCT lower(s.language) AS language FROM plaza_feeds f JOIN plaza_feed_stats s ON s.feed_id=f.id WHERE f.published=1 AND NOT EXISTS (SELECT 1 FROM plaza_feed_controls c WHERE c.feed_id=f.id AND (c.hidden=1 OR c.deleted_at IS NOT NULL)) AND s.language IS NOT NULL ORDER BY language').all(),
  ]);
  const profiles=await accountProfiles(env,[...rows.results,...(sharers?.results??[])].map(r=>r.sharer_id));
  for(const row of rows.results){
   const profile=profiles.get(row.sharer_id);
   row.sharer_nickname=profile?.nickname;
   row.sharer_avatar=profile?.has_avatar;
  }
  const filters=sharers?.results.map(({value,sharer_id})=>({value,nickname:profiles.get(sharer_id)?.nickname??null}))
   .sort((a,b)=>(a.nickname??'').localeCompare(b.nickname??''));
  console.log(JSON.stringify({module:'plaza',event:'directory_loaded',page,count:rows.results.length,durationMs:Date.now()-started}));
  return respond({schemaVersion:1,total:total.total,page,pageSize,sort,filters:{categories,statuses,sharers:filters,languages:[...new Set(languages.results.map(row=>normalizeFeedLanguage(row.language)).filter(Boolean))]},feeds:rows.results.map(row => publicFeed({...row, sharer_premium: premiumUsers.has(String(row.sharer_id))}))});
 }catch(error){
  console.log(JSON.stringify({module:'plaza',event:'directory_failed',errorType:error?.name,durationMs:Date.now()-started}));
  return respond({error:'unavailable'},503);
 }
}
