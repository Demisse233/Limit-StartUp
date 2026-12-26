import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {getPlatformProxy} from 'wrangler';
const split=s=>s.replace(/--[^\n]*/g,'').split(/;(?=\s*(?:CREATE\b|PRAGMA\b|INSERT\b|UPDATE\b|DELETE\b|DROP\b|$))/).filter(s=>s.trim());
const files=['scripts/fixtures/passport-production-schema.sql',...['20261119-passport-identities.sql','20261120-passport-login-transactions.sql','20261120-passport-oauth.sql','20261120-passport-email-verifications.sql','20261120-passport-empty-merge.sql','20261120-passport-optional-credentials.sql'].map(n=>'migrations/'+n)];
const groups=await Promise.all(files.map(async f=>split(await readFile(f,'utf8'))));
const proxy=await getPlatformProxy({configPath:'scripts/fixture.toml',persist:false});
try {
 const DB=proxy.env.DB;
 for(const group of groups.slice(0,-1))await DB.batch(group.map(s=>DB.prepare(s)));
 await DB.prepare("INSERT INTO users(id,email,password_salt,password_hash,nickname,created_at,updated_at) VALUES('10009','rehearsal@example.test','original-salt','original-hash','Original',1,1)").run();
 await DB.prepare("INSERT INTO user_bookmarks(user_id,data_json,updated_at) VALUES('10009','{\"saved\":[1]}',1)").run();
 await DB.prepare("INSERT INTO account_applications(id,name) VALUES('limitrss','LimitRSS')").run();
 await DB.prepare("INSERT INTO account_app_memberships(user_id,app_id,created_at) VALUES('10009','limitrss',1)").run();
 await DB.prepare("INSERT INTO passport_identities VALUES('apple','test','subject','10009',1)").run();
 await DB.batch(groups.at(-1).map(s=>DB.prepare(s)));
 assert.equal((await DB.prepare("SELECT password_hash FROM users WHERE id='10009'").first()).password_hash,'original-hash');
 assert.equal((await DB.prepare("SELECT data_json FROM user_bookmarks WHERE user_id='10009'").first()).data_json,'{"saved":[1]}');
 assert.equal((await DB.prepare("SELECT user_id FROM passport_identities").first()).user_id,'10009');
 await DB.prepare("INSERT INTO users(id,nickname,created_at,updated_at) VALUES('10010','External',1,1)").run();
 assert.equal((await DB.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 await assert.rejects(DB.prepare("UPDATE users SET id='99999' WHERE id='10009'").run(),/immutable/);
 console.log('PASS: production-schema D1 rehearsal, credentials/bookmarks/identities preserved, optional credentials and immutable UID verified');
} finally {await proxy.dispose();}
