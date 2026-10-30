-- Additive passport/application metadata. No existing users are altered.
CREATE TABLE IF NOT EXISTS account_applications (
 id TEXT PRIMARY KEY, name TEXT NOT NULL
);
INSERT OR IGNORE INTO account_applications(id,name) VALUES('limitrss','LimitRSS'),('limit-startup','Limit StartUp');
CREATE TABLE IF NOT EXISTS account_app_memberships (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 app_id TEXT NOT NULL REFERENCES account_applications(id),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,app_id)
);
CREATE TABLE IF NOT EXISTS app_sessions (
 token_hash TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 client_id TEXT NOT NULL REFERENCES account_applications(id),
 token_version INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS app_sessions_user_client ON app_sessions(user_id,client_id);
