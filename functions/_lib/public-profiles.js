// Only public fields cross the account boundary. Keep each D1 query below 100 parameters.
export async function accountProfiles(env, ids) {
 const unique=[...new Set(ids.filter(id=>id && id!=='deleted'))];
 const profiles=new Map([['deleted',{nickname:'用户已注销'}]]);
 for(let i=0;i<unique.length;i+=90){
  const part=unique.slice(i,i+90);
  const {results}=await (env.PASSPORT_DB ?? env.DB).prepare(
   `SELECT id,nickname,(avatar_b64 IS NOT NULL) AS has_avatar FROM users WHERE id IN (${part.map(()=>'?').join(',')})`
  ).bind(...part).all();
  for(const row of results)profiles.set(row.id,row);
 }
 return profiles;
}
