-- Run after the additive preparation and compatible API deployment.
-- All rekeys and references commit atomically; legacy JWTs resolve through aliases.
PRAGMA defer_foreign_keys=ON;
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

CREATE TABLE _numeric_id_migration_guard(ok INTEGER CHECK(ok=1));
INSERT INTO _numeric_id_migration_guard(ok)
SELECT CASE WHEN COUNT(*)=1 THEN 1 ELSE 0 END FROM users WHERE lower(email)='eric_demisse@163.com';
INSERT OR IGNORE INTO account_id_aliases(legacy_id,user_id)
SELECT id,'10001' FROM users WHERE lower(email)='eric_demisse@163.com' AND id!='10001';
INSERT OR IGNORE INTO account_id_aliases(legacy_id,user_id)
SELECT id,CAST((SELECT last_id FROM account_id_sequence WHERE singleton=1)+ROW_NUMBER() OVER(ORDER BY created_at,id) AS TEXT)
FROM users WHERE lower(email)!='eric_demisse@163.com' AND (id GLOB '*[^0-9]*' OR CAST(id AS INTEGER)<10001);
UPDATE user_bookmarks SET user_id=(SELECT user_id FROM account_id_aliases WHERE legacy_id=user_bookmarks.user_id) WHERE user_id IN (SELECT legacy_id FROM account_id_aliases);
UPDATE account_app_memberships SET user_id=(SELECT user_id FROM account_id_aliases WHERE legacy_id=account_app_memberships.user_id) WHERE user_id IN (SELECT legacy_id FROM account_id_aliases);
UPDATE app_sessions SET user_id=(SELECT user_id FROM account_id_aliases WHERE legacy_id=app_sessions.user_id) WHERE user_id IN (SELECT legacy_id FROM account_id_aliases);
UPDATE plaza_contributions SET user_id=(SELECT user_id FROM account_id_aliases WHERE legacy_id=plaza_contributions.user_id) WHERE user_id IN (SELECT legacy_id FROM account_id_aliases);
UPDATE plaza_usage_archive SET user_id=(SELECT user_id FROM account_id_aliases WHERE legacy_id=plaza_usage_archive.user_id) WHERE user_id IN (SELECT legacy_id FROM account_id_aliases);
UPDATE plaza_share_audit SET actor_id=(SELECT user_id FROM account_id_aliases WHERE legacy_id=plaza_share_audit.actor_id) WHERE actor_id IN (SELECT legacy_id FROM account_id_aliases);
UPDATE plaza_admin_audit SET actor_id=(SELECT user_id FROM account_id_aliases WHERE legacy_id=plaza_admin_audit.actor_id) WHERE actor_id IN (SELECT legacy_id FROM account_id_aliases);
UPDATE users SET id=(SELECT user_id FROM account_id_aliases WHERE legacy_id=users.id) WHERE id IN (SELECT legacy_id FROM account_id_aliases);
UPDATE account_id_sequence SET last_id=MAX(last_id,COALESCE((SELECT MAX(CAST(id AS INTEGER)) FROM users),10001)) WHERE singleton=1;
INSERT INTO _numeric_id_migration_guard(ok)
SELECT CASE WHEN id='10001' THEN 1 ELSE 0 END FROM users WHERE lower(email)='eric_demisse@163.com';
INSERT INTO _numeric_id_migration_guard(ok)
SELECT CASE WHEN COUNT(*)=0 THEN 1 ELSE 0 END FROM pragma_foreign_key_check;
DROP TABLE _numeric_id_migration_guard;
CREATE TRIGGER IF NOT EXISTS passport_numeric_id_insert BEFORE INSERT ON users
WHEN NEW.id IS NULL OR NEW.id GLOB '*[^0-9]*' OR CAST(NEW.id AS INTEGER)<10001 OR CAST(NEW.id AS INTEGER)>9007199254740991 OR NEW.id!=CAST(CAST(NEW.id AS INTEGER) AS TEXT)
BEGIN
 SELECT RAISE(ABORT,'numeric_account_id_required');
END;
CREATE TRIGGER IF NOT EXISTS passport_id_immutable BEFORE UPDATE OF id ON users WHEN NEW.id IS NOT OLD.id
BEGIN
 SELECT RAISE(ABORT,'account_id_immutable');
END;
CREATE TRIGGER IF NOT EXISTS passport_id_sequence_monotonic BEFORE UPDATE OF last_id ON account_id_sequence WHEN NEW.last_id<OLD.last_id
BEGIN
 SELECT RAISE(ABORT,'account_id_counter_cannot_decrease');
END;
PRAGMA defer_foreign_keys=OFF;
