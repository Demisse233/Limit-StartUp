-- Additive foundation only. Preserve all UIDs, passwords, profiles and sessions.
-- Namespace is server-configured: Apple related-app group / Huawei developer.
CREATE TABLE IF NOT EXISTS passport_identities (
 provider TEXT NOT NULL CHECK(provider IN ('apple','huawei')),
 namespace TEXT NOT NULL,
 subject TEXT NOT NULL COLLATE BINARY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(provider,namespace,subject)
);
CREATE INDEX IF NOT EXISTS passport_identities_user ON passport_identities(user_id);
CREATE TABLE IF NOT EXISTS passport_identity_challenges (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('apple','huawei')),
 nonce_hash TEXT NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS passport_identity_challenges_expiry ON passport_identity_challenges(expires_at);
