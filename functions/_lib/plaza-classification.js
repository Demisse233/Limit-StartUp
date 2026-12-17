// Versioned, bounded rules: publisher identity beats incidental article keywords.
export const classificationVersion = 3;
const hosts = {
 'new-media': ['ithome.com','ifanr.com','huxiu.com','sspai.com','appinn.com','ghxi.com','iplaysoft.com','macrumors.com'],
 'programming': ['ruanyifeng.com','thenewstack.io','decohack.com'],
 'game': ['yystv.cn','mihoyo.com','hoyoverse.com'],
 'traditional-media': ['bbc.com','bbc.co.uk','reuters.com'],
};
const routes = {hypergryph:'game',github:'programming',sspai:'new-media',ithome:'new-media',ifanr:'new-media',huxiu:'new-media',appinn:'new-media',yystv:'game',mihoyo:'game',hoyoverse:'game',arknights:'game',bbc:'traditional-media',reuters:'traditional-media'};
const patterns = {
 design: /设计|\bdesign\b/i,
 finance: /财经|金融|证券|\b(finance|economics|markets)\b/i,
 bbs: /论坛|\bforum\b/i,
 'social-media': /微博|社交媒体|\bsocial media\b/i,
 live: /直播|\blivestream\b/i,
 multimedia: /电影|音乐|视频|播客|\b(movies?|music|podcasts?)\b/i,
 picture: /摄影|图片|\bphotography\b/i,
 anime: /动漫|动画|漫画|\b(anime|manga)\b/i,
 'program-update': /软件更新|版本发布|\brelease notes\b/i,
 university: /大学|高校|\buniversity\b/i,
 forecast: /天气预报|\bweather forecast\b/i,
 travel: /旅行|旅游|\btravel\b/i,
 shopping: /购物|限免|折扣|\bshopping\b/i,
 government: /政府|政务|\bgovernment\b/i,
 study: /学习|科普|\blearning\b/i,
 journal: /学术期刊|\bjournal\b/i,
 sport: /体育|足球|篮球|\bsports?\b/i,
 'game': /游戏|原神|崩坏|明日方舟|绝区零|游研社|\b(?:games?|gaming|steam)\b/i,
 'programming': /开发|编程|程序员|代码|\b(?:github|javascript|python|coding|developers?|development|programming)\b/i,
 'new-media': /科技|数码|人工智能|软件|\b(?:apple|technology|tech|android|macrumors|ai|software)\b/i,
 'traditional-media': /时事|国际新闻|社会新闻|\b(?:bbc|reuters|politics|world news)\b/i,
 'reading': /文化|书评|阅读|\b(?:books?|culture|literature)\b/i,
 'blog': /生活|美食|随笔|\b(?:food|life|lifestyle)\b/i,
};
const plain = value => String(value ?? '').slice(0,4000).replace(/<[^>]*>/g,' ').replace(/https?:\/\/\S+/g,' ');
export function classifyEvidence(title, description='', url='', entries=[]) {
 try {
  const address=new URL(url), host=address.hostname.toLowerCase().replace(/\.$/,'');
  if(address.protocol==='rsshub:' && routes[host]) return {category:routes[host],source:'route'};
  // A shared API host carries several games; match its feed path, never all hosts indiscriminately.
  if(host==='news-api.amarea.cn' && /^\/news\/feed\/(?:genshin|zzz|hkrpg)\./.test(address.pathname))return {category:'game',source:'route'};
  for(const [category,domains] of Object.entries(hosts))if(domains.some(domain=>host===domain || host.endsWith('.'+domain)))return {category,source:'publisher'};
 } catch { /* Missing URL is supported by older callers. */ }
 const scores=Object.fromEntries(Object.keys(patterns).map(category=>[category,0]));
 for(const [category,pattern] of Object.entries(patterns)) {
  if(pattern.test(plain(title)))scores[category]+=4;
  if(pattern.test(plain(description)))scores[category]+=4;
  const recent=entries.slice(0,8).map(plain);
  const hits=recent.filter(entry=>pattern.test(entry)).length;
  // A single incidental article never decides a mixed personal feed's category.
  if(hits>=3 && hits/recent.length>=0.6)scores[category]+=3;
 }
 const ranked=Object.entries(scores).sort((a,b)=>b[1]-a[1]);
 const [category,score]=ranked[0];
 return score>=3 && score-ranked[1][1]>=2 ? {category,source:'content'} : {category:'other',source:'uncertain'};
}
export function classify(title,description='',url='',entries=[]) {return classifyEvidence(title,description,url,entries).category;}
