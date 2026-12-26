import { getAuthUser, json, err } from '../../_lib/db.js';
import { accountOperation } from '../../_lib/account-operation.js';

export const onRequestPost = accountOperation('web_session_revoked', async ({ request, env }) => {
  const user = await getAuthUser(request, env);
  if (!user?.jti) return err('unauthorized', 'Sign in required', 401, env);

  // Revoke the current browser's token only. Password and login-method
  // changes retain their separate account-wide revocation policy.
  const expiresAt = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
  await (env.PASSPORT_DB ?? env.DB).prepare('INSERT OR IGNORE INTO jwt_revocations (jti, expires_at) VALUES (?, ?)')
    .bind(user.jti, expiresAt).run();
  return json({ ok: true }, 200, env);
});
