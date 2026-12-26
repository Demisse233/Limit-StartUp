// Legacy test fixture only. Production schemas live under migrations/split/.

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  nickname TEXT,              -- 用户昵称, 问候语用 (1-24 位任意字符)
  prefs_json TEXT NOT NULL DEFAULT '{}',
  avatar_b64 TEXT,
  avatar_content_type TEXT,
  avatar_size INTEGER,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS account_id_sequence (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 last_id INTEGER NOT NULL CHECK(last_id>=10000 AND last_id<9007199254740991)
);
INSERT OR IGNORE INTO account_id_sequence(singleton,last_id) VALUES(1,10000);
CREATE TABLE IF NOT EXISTS account_id_aliases (
 legacy_id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);


-- 旧版本迁移:
-- V4.0.3: ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
-- V4.0.7: ALTER TABLE users ADD COLUMN nickname TEXT;
--         UPDATE users SET nickname = SUBSTR(email, 1, INSTR(email, '@') - 1) WHERE nickname IS NULL;

CREATE TABLE IF NOT EXISTS jwt_revocations (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jwt_revocations_expires ON jwt_revocations(expires_at);

CREATE TABLE IF NOT EXISTS user_bookmarks (
  user_id TEXT PRIMARY KEY,
  data_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
-- Additive migration. Existing accounts remain usable; no existing user is
-- declared verified and no password/session/bookmark data is rewritten.
CREATE TABLE IF NOT EXISTS registration_email_challenges (
  email_key TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  next_send_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_registration_email_expiry ON registration_email_challenges(expires_at);
CREATE TABLE IF NOT EXISTS registration_email_budgets (
  scope_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  used INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_registration_email_budget_window ON registration_email_budgets(window_start);

`;

// 同步获取 JWT payload (从 request)
export async function getAuthUser(request, env, acceptedClient = null) {
  const auth = request.headers.get('authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7);
  if(token.startsWith('lr_app_')) {
    const {appSessionUser}=await import('./app-session.js');
    const user = await appSessionUser(token,env);
    return user && acceptedClient === user.clientId ? user : null;
  }
  const { verifyJwt } = await import('./crypto.js');
  const payload = await verifyJwt(token, env.JWT_SECRET);
  if (!payload) return null;
  // 检查 jti 黑名单
  if (payload.jti) {
    const bl = await (env.PASSPORT_DB ?? env.DB).prepare('SELECT 1 FROM jwt_revocations WHERE jti = ?').bind(payload.jti).first();
    if (bl) return null;
  }
  // Resolve legacy JWT subjects only during numeric-ID migration compatibility.
  const row=await (env.PASSPORT_DB ?? env.DB).prepare('SELECT id,email,token_version FROM users WHERE id=? OR id=(SELECT user_id FROM account_id_aliases WHERE legacy_id=?)').bind(payload.sub,payload.sub).first();
  if(!row || row.token_version !== (payload.tv ?? 1))return null;
  return { id: row.id, email: row.email, jti: payload.jti, authenticatedAt: Number(payload.iat)*1000 };
}

// 解析 JSON body
export async function readJson(request) {
  try {
    return await request.json();
  } catch (e) {
    return null;
  }
}

// CORS 头
export function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400'
  };
}

// 统一 JSON 响应
export function json(data, status = 200, env = null) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (env) Object.assign(headers, corsHeaders(env));
  return new Response(JSON.stringify(data), { status, headers });
}

// 错误响应
export function err(code, message, status = 400, env = null) {
  return json({ error: code, message }, status, env);
}

// 允许同步的偏好字段白名单
export const ALLOWED_PREF_KEYS = new Set([
  'defaultSearchEngine',
  'cfg_timeShow',
  'cfg_time24h',
  'cfg_timeShowSeconds',
  'cfg_timeBlinkColon',
  'cfg_timeFontSize',
  'cfg_timeFontWeight',
  'cfg_dateShow',
  'cfg_dateShowYear',
  'cfg_dateFormat',
  'cfg_dateShowWeekday',
  'cfg_dateWeekdayLang',
  'cfg_autofocusSearch',
  'cfg_homeTextTone',
  'cfg_customSearchEngines',
  'cfg_searchEngineOrder',
  'footer_icp_show'
]);

export function sanitizePrefs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  for (const k of Object.keys(input)) {
    if (ALLOWED_PREF_KEYS.has(k)) {
      const v = input[k];
      const maxLength = (k === 'cfg_customSearchEngines' || k === 'cfg_searchEngineOrder') ? 8192 : 1024;
      if (typeof v === 'string' && v.length > maxLength) continue;
      out[k] = v;
    }
  }
  return out;
}
