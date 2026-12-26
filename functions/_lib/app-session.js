export async function tokenHash(token){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function appSessionUser(token,env){
 if(!/^lr_app_[a-f0-9]{64}$/.test(token))return null;
 const row=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT u.id,u.email,s.client_id,s.created_at FROM app_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.token_version=u.token_version').bind(await tokenHash(token)).first();
 return row?{id:row.id,email:row.email,clientId:row.client_id,appSession:true,authenticatedAt:row.created_at}:null;
}
export async function issueAppSession(user,env){
 const row=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT token_version FROM users WHERE id=?').bind(user.id).first();
 if(!row)throw Error('unauthorized');
 const token='lr_app_'+Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
 await (env.PASSPORT_DB ?? env.DB).batch([
 (env.PASSPORT_DB ?? env.DB).prepare('INSERT OR IGNORE INTO account_app_memberships(user_id,app_id,created_at) VALUES(?,?,?)').bind(user.id,'limitrss',Date.now()),
 (env.PASSPORT_DB ?? env.DB).prepare('INSERT INTO app_sessions(token_hash,user_id,client_id,token_version,created_at) VALUES(?,?,?,?,?)').bind(await tokenHash(token),user.id,'limitrss',row.token_version,Date.now())]);
 return token;
}
