"""Run with Python's standard sqlite3; no production database is accessed."""
import sqlite3
from pathlib import Path
root = Path(__file__).resolve().parent.parent
connection = sqlite3.connect(':memory:')
connection.execute('PRAGMA foreign_keys=ON')
connection.executescript((root / 'schema.sql').read_text())
for uid in ['10001', '10002']:
    connection.execute('INSERT INTO users(id,email,password_salt,password_hash,created_at,updated_at) VALUES(?,?,?,?,1,1)', (uid, uid+'@example.com', 'salt', 'hash'))
connection.executescript((root / 'migrations/20261119-passport-identities.sql').read_text())
connection.execute("INSERT INTO passport_identities VALUES('apple','related','Case','10001',1)")
connection.execute("INSERT INTO passport_identities VALUES('apple','related','case','10001',1)")
connection.execute("INSERT INTO passport_identities VALUES('apple','related','Case','10002',2) ON CONFLICT(provider,namespace,subject) DO NOTHING")
assert connection.execute("SELECT user_id FROM passport_identities WHERE subject='Case'").fetchone() == ('10001',)
connection.execute("INSERT INTO passport_identity_challenges VALUES('once','10001','apple','digest',100)")
consume = 'DELETE FROM passport_identity_challenges WHERE id=? AND user_id=? AND expires_at>? RETURNING id'
assert connection.execute(consume, ('once', '10002', 1)).fetchone() is None
assert connection.execute(consume, ('once', '10001', 100)).fetchone() is None
assert connection.execute(consume, ('once', '10001', 99)).fetchone() == ('once',)
assert connection.execute(consume, ('once', '10001', 99)).fetchone() is None
assert connection.execute('SELECT COUNT(*) FROM users WHERE password_hash=?', ('hash',)).fetchone() == (2,)
assert not connection.execute('PRAGMA foreign_key_check').fetchall()
connection.execute("DELETE FROM users WHERE id='10001'")
assert connection.execute('SELECT COUNT(*) FROM passport_identities').fetchone() == (0,)
print('PASS: legacy credentials, case-sensitive ownership, conflict rejection, one-use challenges, expiry, user isolation, deletion cleanup')
