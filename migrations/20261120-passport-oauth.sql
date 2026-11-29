CREATE TABLE IF NOT EXISTS passport_oauth_transactions (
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
CREATE INDEX IF NOT EXISTS passport_oauth_expiry ON passport_oauth_transactions(expires_at);
