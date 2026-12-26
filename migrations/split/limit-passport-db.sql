CREATE TABLE jwt_revocations (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE TABLE account_applications (
 id TEXT PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE account_app_memberships (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 app_id TEXT NOT NULL REFERENCES account_applications(id),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,app_id)
);
CREATE TABLE app_sessions (
 token_hash TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 client_id TEXT NOT NULL REFERENCES account_applications(id),
 token_version INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TABLE account_id_sequence (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 last_id INTEGER NOT NULL CHECK(last_id>=10000 AND last_id<9007199254740991)
);
CREATE TABLE account_id_aliases (
 legacy_id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE registration_email_challenges (
  email_key TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  next_send_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE registration_email_budgets (
  scope_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  used INTEGER NOT NULL
);
CREATE TABLE passport_identities (
 provider TEXT NOT NULL CHECK(provider IN ('apple','huawei')),
 namespace TEXT NOT NULL,
 subject TEXT NOT NULL COLLATE BINARY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(provider,namespace,subject)
);
CREATE TABLE passport_identity_challenges (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('apple','huawei')),
 nonce_hash TEXT NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE TABLE passport_login_transactions (
 id TEXT PRIMARY KEY,
 provider TEXT NOT NULL CHECK(provider IN ('apple','huawei')),
 client_id TEXT NOT NULL REFERENCES account_applications(id),
 nonce_hash TEXT NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE TABLE passport_oauth_transactions (
 id TEXT PRIMARY KEY,
 state_hash TEXT NOT NULL UNIQUE,
 exchange_hash TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('apple','huawei')),
 client_id TEXT NOT NULL CHECK(client_id IN ('limitrss','limit-startup')),
 audience TEXT NOT NULL,
 nonce_hash TEXT NOT NULL,
 user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
 token_version INTEGER,
 identity_json TEXT,
 error_code TEXT,
 expires_at INTEGER NOT NULL,
 callback_claimed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE passport_email_verifications (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 email TEXT NOT NULL,
 verified_at INTEGER NOT NULL
);
CREATE TABLE passport_merge_guards (
 id TEXT PRIMARY KEY,
 allowed INTEGER NOT NULL CHECK(allowed=1)
);
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE ,
  password_salt TEXT ,
  password_hash TEXT ,

  avatar_b64 TEXT,            -- 256x256 压缩后的 jpeg/png/webp, base64 编码
  avatar_content_type TEXT,   -- 'image/jpeg' / 'image/png' / 'image/webp'
  avatar_size INTEGER,        -- 原始字节数 (前端压缩后通常 < 30KB)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
, token_version INTEGER NOT NULL DEFAULT 1, nickname TEXT);
CREATE TABLE auth_rate_limits (
 scope_key TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 used INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE TABLE deletion_jobs(user_id TEXT PRIMARY KEY,scope TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE INDEX idx_jwt_revocations_expires ON jwt_revocations(expires_at);
CREATE INDEX app_sessions_user_client ON app_sessions(user_id,client_id);
CREATE INDEX idx_registration_email_expiry ON registration_email_challenges(expires_at);
CREATE INDEX idx_registration_email_budget_window ON registration_email_budgets(window_start);
CREATE INDEX passport_identities_user ON passport_identities(user_id);
CREATE INDEX passport_identity_challenges_expiry ON passport_identity_challenges(expires_at);
CREATE INDEX passport_login_transactions_expiry ON passport_login_transactions(expires_at);
CREATE INDEX passport_oauth_expiry ON passport_oauth_transactions(expires_at);
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_auth_rate_limits_expiry ON auth_rate_limits(expires_at);
CREATE TRIGGER passport_id_sequence_monotonic BEFORE UPDATE OF last_id ON account_id_sequence WHEN NEW.last_id<OLD.last_id
BEGIN
 SELECT RAISE(ABORT,'account_id_counter_cannot_decrease');
END;
CREATE TRIGGER passport_numeric_id_insert BEFORE INSERT ON users
WHEN NEW.id IS NULL OR NEW.id GLOB '*[^0-9]*' OR CAST(NEW.id AS INTEGER)<10001 OR CAST(NEW.id AS INTEGER)>9007199254740991 OR NEW.id!=CAST(CAST(NEW.id AS INTEGER) AS TEXT)
BEGIN
 SELECT RAISE(ABORT,'numeric_account_id_required');
END;
CREATE TRIGGER passport_id_immutable BEFORE UPDATE OF id ON users WHEN NEW.id IS NOT OLD.id
BEGIN
 SELECT RAISE(ABORT,'account_id_immutable');
END;
-- Bootstrap for a fresh installation only. A migration copies the existing counter.
INSERT OR IGNORE INTO account_id_sequence(singleton,last_id) VALUES(1,10000);
INSERT OR IGNORE INTO account_applications(id,name) VALUES('limitrss','LimitRSS'),('limit-startup','Limit StartUp');
