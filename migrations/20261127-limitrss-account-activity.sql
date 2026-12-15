CREATE TABLE IF NOT EXISTS limitrss_account_activity (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  progress_gzip BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);
