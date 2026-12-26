// GET / PUT /api/prefs
import { getAuthUser, readJson, json, err, sanitizePrefs } from '../../_lib/db.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });
  const user = await getAuthUser(request, env);
  if (!user) return err('unauthorized', '未登录', 401, env);

  const row = await (env.STARTUP_DB ?? env.DB).prepare('SELECT prefs_json, updated_at FROM user_preferences WHERE user_id = ?').bind(user.id).first();
  if (!row) return json({prefs:{},updatedAt:0},200,env);

  let prefs = {};
  try { prefs = JSON.parse(row.prefs_json); } catch (e) {}

  return json({ prefs, updatedAt: row.updated_at }, 200, env);
}

export async function onRequestPut(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });
  const user = await getAuthUser(request, env);
  if (!user) return err('unauthorized', '未登录', 401, env);

  const body = await readJson(request);
  if (!body || typeof body.prefs !== 'object') return err('invalid_body', '需要 prefs 对象', 400, env);
  const prefs = sanitizePrefs(body.prefs);
  const json2 = JSON.stringify(prefs);
  if (json2.length > 64 * 1024) return err('prefs_too_large', 'prefs 过大', 413, env);

  const now = Date.now();
  await (env.STARTUP_DB ?? env.DB).prepare('INSERT INTO user_preferences(prefs_json,updated_at,user_id) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET prefs_json=excluded.prefs_json,updated_at=excluded.updated_at').bind(json2, now, user.id).run();
  return json({ ok: true, updatedAt: now, count: Object.keys(prefs).length }, 200, env);
}

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  };
}
