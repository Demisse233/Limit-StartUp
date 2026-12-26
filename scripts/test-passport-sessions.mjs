import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getPlatformProxy } from 'wrangler';
import { issueAppSession } from '../functions/_lib/app-session.js';
import { signJwt } from '../functions/_lib/crypto.js';
import { getAuthUser } from '../functions/_lib/db.js';
import { onRequestDelete as appLogout } from '../functions/api/auth/app-session.js';
import { onRequestPost as webLogout } from '../functions/api/auth/logout.js';

test('browser and native sign-outs revoke only their own session', async () => {
  const proxy = await getPlatformProxy({ configPath: 'scripts/fixture.toml', persist: false });
  const env = { DB: proxy.env.DB, JWT_SECRET: 'local-test-session-secret' };
  try {
    for (const schema of ['schema.sql', 'migrations/20261029-app-sessions.sql']) {
      const sql = await readFile(new URL('../' + schema, import.meta.url), 'utf8');
      for (const statement of sql.replace(/--[^\n]*/g, '').split(';').filter(s => s.trim())) {
        await env.DB.prepare(statement).run();
      }
    }
    const user = { id: "10001", email: 'reader@example.com' };
    await env.DB.prepare("INSERT INTO users(id,email,password_salt,password_hash,created_at,updated_at) VALUES(?,?,'fixture-salt','fixture-hash',0,0)")
      .bind(user.id, user.email).run();
    const request = (token, method = 'GET') => new Request('https://site.invalid/api/auth/me', {
      method, headers: { Authorization: 'Bearer ' + token },
    });
    const browserA = await signJwt({ sub: user.id, tv: 1 }, env.JWT_SECRET);
    const browserB = await signJwt({ sub: user.id, tv: 1 }, env.JWT_SECRET);
    const [mac, phone] = await Promise.all([issueAppSession(user, env), issueAppSession(user, env)]);
    assert.notEqual(mac, phone);
    const checkApp = token => getAuthUser(request(token), env, 'limitrss');
    assert.equal((await checkApp(mac)).id, user.id);
    assert.equal((await checkApp(phone)).id, user.id);

    assert.equal((await webLogout({ request: request(browserA, 'POST'), env })).status, 200);
    assert.equal(await getAuthUser(request(browserA), env), null);
    assert.equal((await getAuthUser(request(browserB), env)).id, user.id);
    assert.equal((await checkApp(mac)).id, user.id);
    assert.equal((await checkApp(phone)).id, user.id);

    assert.equal((await appLogout({ request: request(phone, 'DELETE'), env })).status, 200);
    assert.equal(await checkApp(phone), null);
    assert.equal((await checkApp(mac)).id, user.id);
    assert.equal((await getAuthUser(request(browserB), env)).id, user.id);

    await env.DB.prepare('UPDATE users SET token_version=token_version+1 WHERE id=?').bind(user.id).run();
    assert.equal(await checkApp(mac), null);
    assert.equal(await getAuthUser(request(browserB), env), null);
  } finally {
    await proxy.dispose();
  }
});
