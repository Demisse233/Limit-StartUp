-- Separate sandbox D1 only. Authentication uses the main account service.
CREATE TABLE IF NOT EXISTS limitrss_member_accounts (
 user_id TEXT UNIQUE,
 app_account_token TEXT PRIMARY KEY,
 created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS limitrss_member_purchases (
 provider TEXT NOT NULL DEFAULT 'apple',
 environment TEXT NOT NULL CHECK(environment = 'Sandbox'),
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
CREATE INDEX IF NOT EXISTS limitrss_member_owner ON limitrss_member_purchases(user_id,environment);
CREATE TABLE IF NOT EXISTS limitrss_member_budgets (
 scope TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 count INTEGER NOT NULL
);
