import {publicPremiumUsers} from '../../_lib/limitrss-membership.js';
import {isPlazaAdmin} from '../../_lib/plaza-access.js';
// GET /api/auth/me
import { getAuthUser, json, err } from '../../_lib/db.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });
  const user = await getAuthUser(request, env, 'limitrss');
  if (!user) return err('unauthorized', '未登录', 401, env);

  const row = await (env.PASSPORT_DB ?? env.DB).prepare('SELECT id, email, nickname, (password_hash IS NOT NULL) AS has_password, (avatar_b64 IS NOT NULL) AS has_avatar, created_at, last_login_at, id AS uid FROM users WHERE id = ?').bind(user.id).first();
  if (!row) return err('user_not_found', '用户不存在', 404, env);

  const [contribution, premiumUsers, preferences] = await Promise.all([
    (env.LIMITRSS_DB ?? env.DB).prepare('SELECT 1 AS found FROM plaza_contributions WHERE user_id=? UNION ALL SELECT 1 AS found FROM plaza_usage_archive WHERE user_id=? LIMIT 1').bind(user.id,user.id).first(),
    publicPremiumUsers(env, [user.id]),
    !user.appSession && env.STARTUP_DB ? env.STARTUP_DB.prepare('SELECT prefs_json FROM user_preferences WHERE user_id=?').bind(user.id).first() : null,
  ]);
  let prefs = {};
  try { prefs = JSON.parse(preferences?.prefs_json ?? '{}'); } catch (e) {}

  const response=json({
    user: {
      id: row.id,
      uid: String(row.uid),
      email: row.email,
      hasPassword: !!row.has_password,
      nickname: row.nickname,
      premium: premiumUsers.has(String(user.id)),
      plazaContributor: !!contribution,
      plazaAdmin: isPlazaAdmin(row.email,env),
      avatarUrl: row.has_avatar ? '/api/avatar' : null,
      ...(user.appSession ? {} : {prefs}),
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at
    }
  }, 200, env);
  response.headers.set('Cache-Control','no-store');
  return response;
}

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  };
}
