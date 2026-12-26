import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { issueAppSession } from '../functions/_lib/app-session.js';
import { onRequestGet, onRequestPost } from '../functions/api/auth/activity.js';

test('authenticated devices merge progress and a fresh install restores the account snapshot', async () => {
  const proxy = await getPlatformProxy({ configPath: 'scripts/fixture.toml', persist: false });
  try {
    const env = proxy.env;
    const statements = [
      "CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,token_version INTEGER NOT NULL)",
      "CREATE TABLE app_sessions(token_hash TEXT PRIMARY KEY,user_id TEXT,client_id TEXT,token_version INTEGER,created_at INTEGER)",
      "CREATE TABLE account_app_memberships(user_id TEXT,app_id TEXT,created_at INTEGER,PRIMARY KEY(user_id,app_id))",
      "INSERT INTO users VALUES('10001',NULL,1),('10002',NULL,1)",
      await readFile(new URL('../migrations/20261127-limitrss-account-activity.sql', import.meta.url), 'utf8'),
    ];
    for (const sql of statements) await env.DB.prepare(sql).run();
    const token = await issueAppSession({ id: '10001' }, env);
    const device2 = await issueAppSession({ id: '10001' }, env);
    const other = await issueAppSession({ id: '10002' }, env);
    const request = (auth, progress) => new Request('https://example.test/api/auth/activity', {
      method: progress === undefined ? 'GET' : 'POST',
      headers: auth ? { Authorization: 'Bearer ' + auth } : {},
      body: progress === undefined ? undefined : JSON.stringify({ progress, uid: '10002' }),
    });
    const date = '2026-11-27', old = '2026-11-26', hash = 'a'.repeat(64), second = 'b'.repeat(64);
    const a = {
      days: [date], legacySeen: [], legacyUploads: [], legacyDaily: {}, legacyPartial: {},
      legacySeconds: 0, legacyArticles: 0, legacyExperience: 0,
      reads: { [hash]: date }, uploads: {}, reading: { ['a'.repeat(32)]: { [date]: 60 } },
    };
    const b = {
      ...a, days: [old, date], reads: { [hash]: old, [second]: date },
      reading: { ['a'.repeat(32)]: { [date]: 61 }, ['b'.repeat(32)]: { [date]: 120 } },
    };
    assert.equal((await onRequestPost({ env, request: request(null, a) })).status, 401);
    const responses = await Promise.all([
      onRequestPost({ env, request: request(token, a) }),
      onRequestPost({ env, request: request(device2, b) }),
    ]);
    for (const response of responses) assert.equal(response.status, 200);
    const fresh = await issueAppSession({ id: '10001' }, env);
    const get = async auth => (await onRequestGet({ env, request: request(auth) })).json();
    const restored = (await get(fresh)).progress;
    assert.equal(restored.reads[hash], old);
    assert.equal(Object.keys(restored.reads).length, 2);
    assert.deepEqual(restored.reading, b.reading);
    assert.deepEqual(new Set(restored.days), new Set(b.days));
    await onRequestPost({ env, request: request(token, a) });
    assert.deepEqual((await get(fresh)).progress, restored);
    assert.equal((await get(other)).progress, null);
    await env.DB.prepare("DELETE FROM users WHERE id='10001'").run();
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM limitrss_account_activity').first()).n, 0);
  } finally {
    await proxy.dispose();
  }
});
