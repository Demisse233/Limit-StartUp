CREATE TABLE IF NOT EXISTS passport_email_verifications (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 email TEXT NOT NULL,
 verified_at INTEGER NOT NULL
);
