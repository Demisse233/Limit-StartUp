import {respond} from '../../../_lib/plaza.js';
export async function onRequestGet({env}) {
 const started=Date.now();
 try {
  const rss=env.LIMITRSS_DB ?? env.DB;
  const passport=env.PASSPORT_DB ?? env.DB;
  let contributors=0, cursor='';
  // Validate distinct contributors in pages without transferring account records.
  for(;;){
   const {results}=await rss.prepare('SELECT user_id FROM (SELECT user_id FROM plaza_contributions UNION SELECT user_id FROM plaza_usage_archive) WHERE user_id>? ORDER BY user_id LIMIT 1000').bind(cursor).all();
   if(!results.length)break;
   const valid=await passport.prepare('SELECT COUNT(*) AS count FROM users WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(results.map(r=>r.user_id))).first();
   contributors+=valid.count;
   if(results.length<1000)break;
   cursor=results.at(-1).user_id;
  }
  const feeds=await rss.prepare('SELECT COUNT(*) AS count FROM plaza_feeds f WHERE f.published=1 AND NOT EXISTS (SELECT 1 FROM plaza_feed_controls c WHERE c.feed_id=f.id AND (c.hidden=1 OR c.deleted_at IS NOT NULL))').first();
  const usage=await rss.prepare('SELECT COALESCE(SUM(copy_count+import_count),0) AS count FROM (SELECT copy_count,import_count FROM plaza_feed_stats UNION ALL SELECT copy_count,import_count FROM plaza_usage_archive)').first();
  console.log(JSON.stringify({module:'plaza',event:'community_stats_loaded',durationMs:Date.now()-started}));
  return respond({contributors,totalFeeds:feeds.count,totalUses:usage.count});
 }catch{console.log(JSON.stringify({module:'plaza',event:'community_stats_failed',durationMs:Date.now()-started}));return respond({error:'unavailable'},503);}
}
