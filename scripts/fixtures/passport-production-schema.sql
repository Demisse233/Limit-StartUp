PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  prefs_json TEXT NOT NULL DEFAULT '{}',
  avatar_b64 TEXT,            -- 256x256 压缩后的 jpeg/png/webp, base64 编码
  avatar_content_type TEXT,   -- 'image/jpeg' / 'image/png' / 'image/webp'
  avatar_size INTEGER,        -- 原始字节数 (前端压缩后通常 < 30KB)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
, token_version INTEGER NOT NULL DEFAULT 1, nickname TEXT);
CREATE TABLE jwt_revocations (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE TABLE plaza_feeds (
 id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, icon TEXT,
 category TEXT NOT NULL DEFAULT 'other', status TEXT NOT NULL DEFAULT 'pending',
 published INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
 checked_at INTEGER, next_check INTEGER NOT NULL DEFAULT 0,
 failures INTEGER NOT NULL DEFAULT 0, reason TEXT, latency INTEGER,
 reports INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE plaza_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE plaza_feed_stats (
 feed_id TEXT PRIMARY KEY,
 language TEXT,
 copy_count INTEGER NOT NULL DEFAULT 0 CHECK(copy_count >= 0),
 import_count INTEGER NOT NULL DEFAULT 0 CHECK(import_count >= 0)
);
CREATE TABLE plaza_classification (
 feed_id TEXT PRIMARY KEY,
 override_category TEXT CHECK(override_category IN ('technology','development','news','gaming','culture','life','other')),
 version INTEGER NOT NULL DEFAULT 0,
 source TEXT,
 updated_at INTEGER
);
CREATE TABLE plaza_feed_controls (
 feed_id TEXT PRIMARY KEY,
 hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1)),
 deleted_at INTEGER,
 language_locked INTEGER NOT NULL DEFAULT 0 CHECK(language_locked IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 0,
 last_operation TEXT,
 updated_at INTEGER
);
CREATE TABLE plaza_admin_audit (
 id TEXT PRIMARY KEY, feed_id TEXT NOT NULL, actor_id TEXT NOT NULL,
 action TEXT NOT NULL, before_json TEXT NOT NULL, after_json TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TABLE user_bookmarks (
      user_id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
CREATE TABLE plaza_usage_archive (
 feed_id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
 copy_count INTEGER NOT NULL DEFAULT 0 CHECK(copy_count >= 0),
 import_count INTEGER NOT NULL DEFAULT 0 CHECK(import_count >= 0), deleted_at INTEGER NOT NULL
);
CREATE TABLE plaza_share_audit (
 id TEXT PRIMARY KEY, feed_id TEXT NOT NULL, actor_id TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE plaza_contributions (
 feed_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL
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
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_jwt_revocations_expires ON jwt_revocations(expires_at);
CREATE INDEX plaza_due ON plaza_feeds(next_check);
CREATE INDEX plaza_public ON plaza_feeds(published,category,status);
CREATE INDEX plaza_audit_time ON plaza_admin_audit(created_at);
CREATE INDEX plaza_usage_archive_user ON plaza_usage_archive(user_id);
CREATE INDEX plaza_share_audit_time ON plaza_share_audit(created_at);
CREATE INDEX plaza_contributor ON plaza_contributions(user_id);
CREATE INDEX app_sessions_user_client ON app_sessions(user_id,client_id);
CREATE INDEX idx_registration_email_expiry ON registration_email_challenges(expires_at);
CREATE INDEX idx_registration_email_budget_window ON registration_email_budgets(window_start);
CREATE TRIGGER passport_numeric_id_insert BEFORE INSERT ON users
WHEN NEW.id IS NULL OR NEW.id GLOB '*[^0-9]*' OR CAST(NEW.id AS INTEGER)<10001 OR CAST(NEW.id AS INTEGER)>9007199254740991 OR NEW.id!=CAST(CAST(NEW.id AS INTEGER) AS TEXT)
BEGIN
 SELECT RAISE(ABORT,'numeric_account_id_required');
END;
CREATE TRIGGER passport_id_immutable BEFORE UPDATE OF id ON users WHEN NEW.id IS NOT OLD.id
BEGIN
 SELECT RAISE(ABORT,'account_id_immutable');
END;
CREATE TRIGGER passport_id_sequence_monotonic BEFORE UPDATE OF last_id ON account_id_sequence WHEN NEW.last_id<OLD.last_id
BEGIN
 SELECT RAISE(ABORT,'account_id_counter_cannot_decrease');
END;
