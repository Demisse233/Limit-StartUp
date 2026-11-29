-- Additive migration. Existing accounts remain usable; no existing user is
-- declared verified and no password/session/bookmark data is rewritten.
CREATE TABLE IF NOT EXISTS registration_email_challenges (
  email_key TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  next_send_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_registration_email_expiry ON registration_email_challenges(expires_at);
CREATE TABLE IF NOT EXISTS registration_email_budgets (
  scope_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  used INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_registration_email_budget_window ON registration_email_budgets(window_start);
