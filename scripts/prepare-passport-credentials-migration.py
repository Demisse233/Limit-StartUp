"""Generate a reviewed D1 migration from an offline SQLite schema snapshot.
Does not contact production or mutate the input database. Preserves cascading
children, indexes and triggers when allowing external-only passport accounts.
"""
import sqlite3
import sys
from pathlib import Path

def quote(name):
    return '"' + name.replace('"', '""') + '"'

def migration(db):
    import re
    rows = db.execute("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()
    tables = dict(rows)
    if 'users' not in tables:
        raise ValueError('users table required')
    if any(name.startswith('_passport_backup_') for name in tables):
        raise ValueError('backup name collision')
    columns = db.execute('PRAGMA table_xinfo(users)').fetchall()
    if any(row[6] for row in columns):
        raise ValueError('generated columns require explicit migration review')
    sql = tables['users']
    for field in ['email', 'password_salt', 'password_hash']:
        sql, count = re.subn(r'\b' + field + r'\s+TEXT\s+(UNIQUE\s+)?NOT\s+NULL', lambda m: field + ' TEXT ' + (m.group(1) or ''), sql, flags=re.I)
        if count != 1:
            raise ValueError('unexpected existing constraint for ' + field)
    # Snapshot all descendants, including non-cascading children: deferred FK
    # validation alone does not suppress ON DELETE CASCADE actions.
    affected = {'users'}
    while True:
        added = {name for name in tables if any(row[2] in affected for row in db.execute('PRAGMA foreign_key_list(' + quote(name) + ')'))}
        if added <= affected:
            break
        affected |= added
    if len(affected) > 100:
        raise ValueError('migration exceeds bounded table limit')
    triggers = db.execute("SELECT tbl_name,sql FROM sqlite_master WHERE type='trigger' AND sql IS NOT NULL").fetchall()
    for name, body in triggers:
        if name in affected and re.search(r'\bDELETE\b', body, re.I):
            raise ValueError('DELETE triggers require explicit migration review')
    indexes = [body for (body,) in db.execute("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='users' AND sql IS NOT NULL")]
    user_triggers = [body for name, body in triggers if name == 'users']
    names = ['users'] + sorted(affected - {'users'})
    out = ['-- Generated from schema; run as one D1 migration transaction after backup.',
           'PRAGMA defer_foreign_keys=ON;']
    # Abort before any drop if the live schema gained a child table after the
    # metadata snapshot. Never silently cascade data from an unbacked table.
    allowed = ','.join("'" + name.replace("'", "''") + "'" for name in names)
    out += ['CREATE TABLE _passport_schema_guard(ok INTEGER CHECK(ok=1));',
            f'INSERT INTO _passport_schema_guard SELECT CASE WHEN COUNT(*)=0 THEN 1 ELSE 0 END FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type=\'table\' AND m.name NOT LIKE \'sqlite_%\' AND m.name NOT LIKE \'_cf_%\' AND f.\"table\" IN ({allowed}) AND m.name NOT IN ({allowed});',
            'DROP TABLE _passport_schema_guard;']
    for name in names:
        out.append('CREATE TABLE ' + quote('_passport_backup_' + name) + ' AS SELECT * FROM ' + quote(name) + ';')
    out += ['DROP TABLE users;', sql + ';',
            'INSERT INTO users SELECT * FROM "_passport_backup_users";']
    # INSERT OR IGNORE preserves unaffected rows; symmetric EXCEPT below fails
    # the whole transaction for any mismatch, including trigger side effects.
    for name in names[1:]:
        out.append('INSERT OR IGNORE INTO ' + quote(name) + ' SELECT * FROM ' + quote('_passport_backup_' + name) + ';')
    out.extend(body + ';' for body in indexes + user_triggers)
    out.append('CREATE TABLE _passport_migration_guard(ok INTEGER CHECK(ok=1));')
    for name in names:
        a, b = quote(name), quote('_passport_backup_' + name)
        out.append(f'INSERT INTO _passport_migration_guard SELECT CASE WHEN NOT EXISTS(SELECT * FROM {a} EXCEPT SELECT * FROM {b}) AND NOT EXISTS(SELECT * FROM {b} EXCEPT SELECT * FROM {a}) THEN 1 ELSE 0 END;')
    out.append('INSERT INTO _passport_migration_guard SELECT CASE WHEN COUNT(*)=0 THEN 1 ELSE 0 END FROM pragma_foreign_key_check;')
    out.append('DROP TABLE _passport_migration_guard;')
    out.extend('DROP TABLE ' + quote('_passport_backup_' + name) + ';' for name in names)
    out.append('PRAGMA defer_foreign_keys=OFF;')
    return '\n'.join(out) + '\n'

if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: prepare-passport-credentials-migration.py snapshot.sqlite output.sql')
    source, output = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    if output.exists():
        raise SystemExit('Refusing to overwrite output')
    with sqlite3.connect(source.as_uri() + '?mode=ro', uri=True) as db:
        sql = migration(db)
    output.write_text(sql)
    print('Created migration SQL; input database unchanged. Not deployed.')
