-- Fixed windows; denied requests do not update durable counters.
CREATE TABLE IF NOT EXISTS auth_rate_limits (
 scope_key TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 used INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expiry ON auth_rate_limits(expires_at);
