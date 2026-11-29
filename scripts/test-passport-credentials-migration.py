import importlib.util
import sqlite3
from pathlib import Path
root = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('migration', root / 'scripts/prepare-passport-credentials-migration.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
db = sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.executescript((root / 'schema.sql').read_text())
db.executescript((root / 'migrations/20261029-app-sessions.sql').read_text())
db.executescript((root / 'migrations/20261119-passport-identities.sql').read_text())
db.executescript("""
CREATE TRIGGER passport_id_immutable BEFORE UPDATE OF id ON users WHEN NEW.id IS NOT OLD.id BEGIN SELECT RAISE(ABORT,'immutable'); END;
INSERT INTO users(id,email,password_salt,password_hash,created_at,updated_at) VALUES('10001','legacy@example.com','salt','hash',1,1);
INSERT INTO user_bookmarks VALUES('10001','{"keep":true}',1);
INSERT INTO account_app_memberships VALUES('10001','limitrss',1);
INSERT INTO app_sessions VALUES('digest','10001','limitrss',1,1);
INSERT INTO passport_identities VALUES('apple','group','Subject','10001',1);
CREATE TABLE descendant(id TEXT PRIMARY KEY,parent TEXT REFERENCES app_sessions(token_hash) ON DELETE CASCADE);
INSERT INTO descendant VALUES('child','digest');
""")
before = {name: db.execute('SELECT * FROM "'+name+'"').fetchall() for name in ['users','user_bookmarks','app_sessions','account_app_memberships','passport_identities','descendant']}
sql = module.migration(db)
db.executescript('BEGIN;\n' + sql + '\nCOMMIT;')
for name, rows in before.items():
    assert db.execute('SELECT * FROM "'+name+'"').fetchall() == rows, name
# Real external-only accounts: no fabricated email or password.
db.execute("INSERT INTO users(id,nickname,created_at,updated_at) VALUES('10002','External',2,2)")
assert db.execute("SELECT email,password_hash FROM users WHERE id='10002'").fetchone() == (None,None)
try:
    db.execute("UPDATE users SET id='10003' WHERE id='10001'")
    raise AssertionError('immutable ID trigger lost')
except sqlite3.IntegrityError:
    pass
assert not db.execute('PRAGMA foreign_key_check').fetchall()
try:
    module.migration(db)
    raise AssertionError('repeat migration accepted')
except ValueError:
    pass
print('PASS: external-only accounts, legacy passwords/data, recursive cascade preservation, immutable UID trigger, FK integrity, repeat protection')
# A later schema change must abort before DROP users instead of cascading data
# from an unknown, unsnapshotted child table.
probe = sqlite3.connect(':memory:')
probe.execute('PRAGMA foreign_keys=ON')
probe.executescript((root / 'schema.sql').read_text())
planned = module.migration(probe)
probe.execute('CREATE TABLE new_child(id TEXT REFERENCES users(id) ON DELETE CASCADE)')
try:
    probe.executescript('BEGIN;\n' + planned + '\nCOMMIT;')
    raise AssertionError('schema drift accepted')
except sqlite3.IntegrityError:
    probe.rollback()
assert probe.execute("SELECT name FROM sqlite_master WHERE name='users'").fetchone()
print('PASS: schema drift rejected before touching users')
