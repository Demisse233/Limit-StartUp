import { getAuthUser, json, err } from '../../_lib/db.js';
import { tokenHash } from '../../_lib/app-session.js';
import { accountOperation } from '../../_lib/account-operation.js';

const wireLimit = 4 * 1024 * 1024 - 1024;
const storedLimit = 1800 * 1024;
const numberKeys = ['legacySeconds', 'legacyArticles', 'legacyExperience'];
const dailyLimits = [60, 120, 15];
const hash = /^[a-f0-9]{64}$/;
const device = /^[a-f0-9]{32}$/;
const date = /^\d{4}-\d{2}-\d{2}$/;
const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value, limit = 2 ** 50) => Number.isSafeInteger(value) && value >= 0 && value <= limit;
const day = value => typeof value === 'string' && date.test(value);

async function boundedBytes(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new RangeError('activity_too_large');
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function validMap(value, predicate) {
  return isMap(value) && Object.entries(value).every(([key, item]) => predicate(key, item));
}

function validate(progress) {
  return isMap(progress) &&
    numberKeys.every(key => count(progress[key])) &&
    Array.isArray(progress.days) && progress.days.every(day) &&
    ['legacySeen', 'legacyUploads'].every(key =>
      Array.isArray(progress[key]) && progress[key].every(value => typeof value === 'string' && hash.test(value))) &&
    validMap(progress.legacyPartial ?? {}, (key, value) => day(key) && count(value, 59)) &&
    validMap(progress.legacyDaily, (key, value) =>
      day(key) && Array.isArray(value) && value.length === 3 &&
      value.every((item, i) => count(item, dailyLimits[i]))) &&
    ['reads', 'uploads'].every(key => validMap(progress[key], (id, value) => hash.test(id) && day(value))) &&
    validMap(progress.reading, (id, value) => device.test(id) && validMap(value, (key, secs) => day(key) && count(secs, 86400)));
}

export function mergeActivity(a, b) {
  const maxMap = (left, right) => {
    const result = { ...left };
    for (const [key, value] of Object.entries(right ?? {})) {
      result[key] = Math.max(result[key] ?? 0, value);
    }
    return result;
  };
  const result = {};
  for (const key of numberKeys) result[key] = Math.max(a[key] ?? 0, b[key]);
  for (const key of ['days', 'legacySeen', 'legacyUploads']) {
    result[key] = [...new Set([...(a[key] ?? []), ...b[key]])];
  }
  result.legacyPartial = maxMap(a.legacyPartial, b.legacyPartial);
  result.legacyDaily = { ...a.legacyDaily };
  for (const [key, value] of Object.entries(b.legacyDaily)) {
    result.legacyDaily[key] = value.map((item, i) => Math.max(item, result.legacyDaily[key]?.[i] ?? 0));
  }
  for (const key of ['reads', 'uploads']) {
    result[key] = { ...a[key] };
    for (const [id, day] of Object.entries(b[key])) {
      if (!result[key][id] || day < result[key][id]) result[key][id] = day;
    }
  }
  result.reading = { ...a.reading };
  for (const [id, days] of Object.entries(b.reading)) {
    result.reading[id] = maxMap(result.reading[id], days);
  }
  return result;
}

async function storedRow(env, uid) {
  return (env.LIMITRSS_DB ?? env.DB).prepare('SELECT revision,progress_gzip FROM limitrss_account_activity WHERE user_id=?').bind(uid).first();
}

async function decodeRow(row) {
  if (!row) return null;
  const stream = new Blob([Uint8Array.from(row.progress_gzip)]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(new TextDecoder().decode(await boundedBytes(stream, wireLimit)));
}

async function sync({ request, env }) {
  const user = await getAuthUser(request, env, 'limitrss');
  if (!user?.appSession) return err('unauthorized', 'Sign in required', 401, env);
  if (request.method === 'GET') {
    return json({ progress: await decodeRow(await storedRow(env, user.id)) }, 200, env);
  }
  let incoming;
  try {
    if (!request.body) return err('invalid_body', 'Invalid reading activity', 400, env);
    const payload = await boundedBytes(request.body, wireLimit);
    incoming = JSON.parse(new TextDecoder().decode(payload)).progress;
    if (!validate(incoming)) return err('invalid_body', 'Invalid reading activity', 400, env);
  } catch (error) {
    return error instanceof RangeError
      ? err('activity_too_large', 'Reading activity exceeds the sync limit', 413, env)
      : err('invalid_body', 'Invalid reading activity', 400, env);
  }
  const sessionHash = await tokenHash(request.headers.get('authorization').slice(7));
  const activeSession = 'SELECT 1 FROM app_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.user_id=? AND s.token_version=u.token_version';
  // Compare and swap so a concurrent device cannot overwrite newer activity.
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await storedRow(env, user.id);
    const current = await decodeRow(row);
    const progress = mergeActivity(current ?? {}, incoming);
    const encoded = JSON.stringify(progress);
    if (current && encoded === JSON.stringify(current)) return json({ progress }, 200, env);
    const bytes = new TextEncoder().encode(encoded);
    if (bytes.byteLength > wireLimit) return err('activity_too_large', 'Reading activity exceeds the sync limit', 413, env);
    let compressed;
    try {
      compressed = await boundedBytes(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')), storedLimit);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return err('activity_too_large', 'Reading activity exceeds the sync limit', 413, env);
    }
    const updatedAt = Date.now();
    if (!await (env.PASSPORT_DB ?? env.DB).prepare(activeSession).bind(sessionHash,user.id).first())
      return err('unauthorized','Sign in required',401,env);
    const write = row
      ? (env.LIMITRSS_DB ?? env.DB).prepare(`UPDATE limitrss_account_activity SET revision=revision+1, progress_gzip=?, updated_at=? WHERE user_id=? AND revision=?`).bind(compressed, updatedAt, user.id, row.revision)
      : (env.LIMITRSS_DB ?? env.DB).prepare(`INSERT INTO limitrss_account_activity(user_id,revision,progress_gzip,updated_at) SELECT ?,1,?,? WHERE 1 ON CONFLICT(user_id) DO NOTHING`).bind(user.id, compressed, updatedAt);
    if ((await write.run()).meta.changes === 1) return json({ progress }, 200, env);
  }
  return err('activity_sync_busy', 'Reading activity changed on another device', 409, env);
}

export const onRequestGet = accountOperation('limitrss_activity_restore', sync);
export const onRequestPost = accountOperation('limitrss_activity_merge', sync);
