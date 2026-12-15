-- Additive, local-only until explicitly deployed. Never rewrite existing users.
CREATE TABLE IF NOT EXISTS limitrss_member_accounts (
 user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
 app_account_token TEXT PRIMARY KEY,
 created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS limitrss_member_purchases (
 provider TEXT NOT NULL DEFAULT 'apple',
 environment TEXT NOT NULL CHECK(environment IN ('Production','Sandbox')),
 original_id TEXT NOT NULL,
 user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
 transaction_id TEXT NOT NULL,
 product_id TEXT NOT NULL,
 plan TEXT NOT NULL CHECK(plan IN ('monthly','yearly','lifetime')),
 expires_at INTEGER,
 revoked INTEGER NOT NULL DEFAULT 0,
 checked_at INTEGER NOT NULL,
 PRIMARY KEY(provider, environment, original_id)
);
CREATE INDEX IF NOT EXISTS limitrss_member_owner ON limitrss_member_purchases(user_id,environment);
CREATE TABLE IF NOT EXISTS limitrss_member_budgets (
 scope TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 count INTEGER NOT NULL
);
