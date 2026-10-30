-- Additive compatibility phase; reserve 10001 for the existing owner.
CREATE TABLE IF NOT EXISTS account_id_sequence (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 last_id INTEGER NOT NULL CHECK(last_id>=10000 AND last_id<9007199254740991)
);
INSERT OR IGNORE INTO account_id_sequence(singleton,last_id) VALUES(1,10001);
CREATE TABLE IF NOT EXISTS account_id_aliases (
 legacy_id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
UPDATE account_id_sequence SET last_id=MAX(last_id,10001,COALESCE((SELECT MAX(CAST(id AS INTEGER)) FROM users WHERE id NOT GLOB '*[^0-9]*'),10001)) WHERE singleton=1;
