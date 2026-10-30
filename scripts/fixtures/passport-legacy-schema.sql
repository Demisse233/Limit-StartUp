-- Legacy account schema fixture. Contains no user records.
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
