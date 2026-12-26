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
CREATE TABLE limitrss_account_activity (
  user_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  progress_gzip BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE limitrss_member_accounts (
 user_id TEXT UNIQUE,
 app_account_token TEXT PRIMARY KEY,
 created_at INTEGER NOT NULL
);
CREATE TABLE limitrss_member_purchases (
 provider TEXT NOT NULL DEFAULT 'apple',
 environment TEXT NOT NULL CHECK(environment IN ('Production','Sandbox')),
 original_id TEXT NOT NULL,
 user_id TEXT,
 transaction_id TEXT NOT NULL,
 product_id TEXT NOT NULL,
 plan TEXT NOT NULL CHECK(plan IN ('monthly','yearly','lifetime')),
 expires_at INTEGER,
 revoked INTEGER NOT NULL DEFAULT 0,
 checked_at INTEGER NOT NULL,
 PRIMARY KEY(provider, environment, original_id)
);
CREATE TABLE limitrss_member_budgets (
 scope TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 count INTEGER NOT NULL
);
CREATE TABLE plaza_classification (
 feed_id TEXT PRIMARY KEY,
 override_category TEXT CHECK(override_category IN ('popular','social-media','new-media','traditional-media','bbs','blog','programming','design','live','multimedia','picture','anime','program-update','university','forecast','travel','shopping','game','reading','government','study','journal','finance','sport','other')),
 version INTEGER NOT NULL DEFAULT 0,
 source TEXT,
 updated_at INTEGER
);
CREATE INDEX plaza_due ON plaza_feeds(next_check);
CREATE INDEX plaza_public ON plaza_feeds(published,category,status);
CREATE INDEX plaza_audit_time ON plaza_admin_audit(created_at);
CREATE INDEX plaza_usage_archive_user ON plaza_usage_archive(user_id);
CREATE INDEX plaza_share_audit_time ON plaza_share_audit(created_at);
CREATE INDEX plaza_contributor ON plaza_contributions(user_id);
CREATE INDEX limitrss_member_owner ON limitrss_member_purchases(user_id,environment);
