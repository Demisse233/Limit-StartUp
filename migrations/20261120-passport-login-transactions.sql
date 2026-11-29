CREATE TABLE IF NOT EXISTS passport_login_transactions (
 id TEXT PRIMARY KEY,
 provider TEXT NOT NULL CHECK(provider IN ('apple','huawei')),
 client_id TEXT NOT NULL REFERENCES account_applications(id),
 nonce_hash TEXT NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS passport_login_transactions_expiry ON passport_login_transactions(expires_at);
