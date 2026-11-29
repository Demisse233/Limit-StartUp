-- Generated from schema; run as one D1 migration transaction after backup.
PRAGMA defer_foreign_keys=ON;
CREATE TABLE _passport_schema_guard(ok INTEGER CHECK(ok=1));
INSERT INTO _passport_schema_guard SELECT CASE WHEN COUNT(*)=0 THEN 1 ELSE 0 END FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type='table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_cf_%' AND f."table" IN ('users','account_app_memberships','account_id_aliases','app_sessions','passport_email_verifications','passport_identities','passport_identity_challenges','passport_oauth_transactions','user_bookmarks') AND m.name NOT IN ('users','account_app_memberships','account_id_aliases','app_sessions','passport_email_verifications','passport_identities','passport_identity_challenges','passport_oauth_transactions','user_bookmarks');
DROP TABLE _passport_schema_guard;
CREATE TABLE "_passport_backup_users" AS SELECT * FROM "users";
CREATE TABLE "_passport_backup_account_app_memberships" AS SELECT * FROM "account_app_memberships";
CREATE TABLE "_passport_backup_account_id_aliases" AS SELECT * FROM "account_id_aliases";
CREATE TABLE "_passport_backup_app_sessions" AS SELECT * FROM "app_sessions";
CREATE TABLE "_passport_backup_passport_email_verifications" AS SELECT * FROM "passport_email_verifications";
CREATE TABLE "_passport_backup_passport_identities" AS SELECT * FROM "passport_identities";
CREATE TABLE "_passport_backup_passport_identity_challenges" AS SELECT * FROM "passport_identity_challenges";
CREATE TABLE "_passport_backup_passport_oauth_transactions" AS SELECT * FROM "passport_oauth_transactions";
CREATE TABLE "_passport_backup_user_bookmarks" AS SELECT * FROM "user_bookmarks";
DROP TABLE users;
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE ,
  password_salt TEXT ,
  password_hash TEXT ,
  prefs_json TEXT NOT NULL DEFAULT '{}',
  avatar_b64 TEXT,            -- 256x256 压缩后的 jpeg/png/webp, base64 编码
  avatar_content_type TEXT,   -- 'image/jpeg' / 'image/png' / 'image/webp'
  avatar_size INTEGER,        -- 原始字节数 (前端压缩后通常 < 30KB)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
, token_version INTEGER NOT NULL DEFAULT 1, nickname TEXT);
INSERT INTO users SELECT * FROM "_passport_backup_users";
INSERT OR IGNORE INTO "account_app_memberships" SELECT * FROM "_passport_backup_account_app_memberships";
INSERT OR IGNORE INTO "account_id_aliases" SELECT * FROM "_passport_backup_account_id_aliases";
INSERT OR IGNORE INTO "app_sessions" SELECT * FROM "_passport_backup_app_sessions";
INSERT OR IGNORE INTO "passport_email_verifications" SELECT * FROM "_passport_backup_passport_email_verifications";
INSERT OR IGNORE INTO "passport_identities" SELECT * FROM "_passport_backup_passport_identities";
INSERT OR IGNORE INTO "passport_identity_challenges" SELECT * FROM "_passport_backup_passport_identity_challenges";
INSERT OR IGNORE INTO "passport_oauth_transactions" SELECT * FROM "_passport_backup_passport_oauth_transactions";
INSERT OR IGNORE INTO "user_bookmarks" SELECT * FROM "_passport_backup_user_bookmarks";
CREATE INDEX idx_users_email ON users(email);
CREATE TRIGGER passport_numeric_id_insert BEFORE INSERT ON users
WHEN NEW.id IS NULL OR NEW.id GLOB '*[^0-9]*' OR CAST(NEW.id AS INTEGER)<10001 OR CAST(NEW.id AS INTEGER)>9007199254740991 OR NEW.id!=CAST(CAST(NEW.id AS INTEGER) AS TEXT)
BEGIN
 SELECT RAISE(ABORT,'numeric_account_id_required');
END;
CREATE TRIGGER passport_id_immutable BEFORE UPDATE OF id ON users WHEN NEW.id IS NOT OLD.id
BEGIN
 SELECT RAISE(ABORT,'account_id_immutable');
END;
CREATE TABLE _passport_migration_guard(ok INTEGER CHECK(ok=1));
INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM "users" EXCEPT SELECT * FROM "_passport_backup_users") AND NOT EXISTS(SELECT * FROM "_passport_backup_users" EXCEPT SELECT * FROM "users") THEN 1 ELSE 0 END;
INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM "account_app_memberships" EXCEPT SELECT * FROM "_passport_backup_account_app_memberships") AND NOT EXISTS(SELECT * FROM "_passport_backup_account_app_memberships" EXCEPT SELECT * FROM "account_app_memberships") THEN 1 ELSE 0 END;
INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM "account_id_aliases" EXCEPT SELECT * FROM "_passport_backup_account_id_aliases") AND NOT EXISTS(SELECT * FROM "_passport_backup_account_id_aliases" EXCEPT SELECT * FROM "account_id_aliases") THEN 1 ELSE 0 END;
INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM "app_sessions" EXCEPT SELECT * FROM "_passport_backup_app_sessions") AND NOT EXISTS(SELECT * FROM "_passport_backup_app_sessions" EXCEPT SELECT * FROM "app_sessions") THEN 1 ELSE 0 END;
INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM "passport_email_verifications" EXCEPT SELECT * FROM "_passport_backup_passport_email_verifications") AND NOT EXISTS(SELECT * FROM "_passport_backup_passport_email_verifications" EXCEPT SELECT * FROM "passport_email_verifications") THEN 1 ELSE 0 END;
INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM "passport_identities" EXCEPT SELECT * FROM "_passport_backup_passport_identities") AND NOT EXISTS(SELECT * FROM "_passport_backup_passport_identities" EXCEPT SELECT * FROM "passport_identities") THEN 1 ELSE 0 END;
INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM "passport_identity_challenges" EXCEPT SELECT * FROM "_passport_backup_passport_identity_challenges") AND NOT EXISTS(SELECT * FROM "_passport_backup_passport_identity_challenges" EXCEPT SELECT * FROM "passport_identity_challenges") THEN 1 ELSE 0 END;
INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM "passport_oauth_transactions" EXCEPT SELECT * FROM "_passport_backup_passport_oauth_transactions") AND NOT EXISTS(SELECT * FROM "_passport_backup_passport_oauth_transactions" EXCEPT SELECT * FROM "passport_oauth_transactions") THEN 1 ELSE 0 END;
INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM "user_bookmarks" EXCEPT SELECT * FROM "_passport_backup_user_bookmarks") AND NOT EXISTS(SELECT * FROM "_passport_backup_user_bookmarks" EXCEPT SELECT * FROM "user_bookmarks") THEN 1 ELSE 0 END;
INSERT INTO _passport_migration_guard SELECT CASE WHEN COUNT(*)=0 THEN 1 ELSE 0 END FROM pragma_foreign_key_check;
DROP TABLE _passport_migration_guard;
DROP TABLE "_passport_backup_users";
DROP TABLE "_passport_backup_account_app_memberships";
DROP TABLE "_passport_backup_account_id_aliases";
DROP TABLE "_passport_backup_app_sessions";
DROP TABLE "_passport_backup_passport_email_verifications";
DROP TABLE "_passport_backup_passport_identities";
DROP TABLE "_passport_backup_passport_identity_challenges";
DROP TABLE "_passport_backup_passport_oauth_transactions";
DROP TABLE "_passport_backup_user_bookmarks";
PRAGMA defer_foreign_keys=OFF;
