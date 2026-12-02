# KV write reduction / 降低 KV 写入

## Behavior / 行为
- Pages calls a private `limitrss-auth-guard` service. Native 20/min burst protection runs before strict D1 checks. OAuth provider configuration uses 180/min; app-session creation uses 20/min, replacing their previous longer windows. Native counts are approximate and local to each Cloudflare location.
- Other existing limits retain their thresholds, using atomic D1 fixed windows. Window-boundary bursts are possible. Rejected requests do not increment durable counters. Keys are HMAC hashes, never raw IPs or account identifiers. Missing service/secrets deny access; callers currently show their existing bilingual “too frequent” messages.
- Email verification already uses atomic D1 budgets, per-address cooldown and daily email budget; those protections remain in place.
- Downloads read the deployment snapshot only. `scripts/deploy.sh` already runs `sync-limitrss.mjs`, generating version/download files. Publish a new website snapshot after installer publication; visits no longer discover new releases automatically.
- Sponsor GET only reads KV. Hourly Cron calls an authenticated Pages refresh endpoint, which uses the existing Afdian secrets to refresh upstream; unchanged public lists perform no write. Failed refresh keeps last good data. `updatedAt` means last content change, not last successful poll. First refresh is needed before a new empty namespace can serve sponsors.
- No client endpoint/schema changes; Flutter/Harmony diagnostic collection continues using existing request logs. Worker structured events use Cloudflare observability; they do not automatically appear in the app diagnosis center. No new UI strings.

## Deployment order / 上线顺序（需另行授权）
1. Apply `migrations/20261202-auth-rate-limits.sql` to production D1. Do not modify/delete existing account tables.
2. Provision Worker secrets using Wrangler secret commands with `--config workers/auth-guard/wrangler.toml`: `JWT_SECRET` (independent random key used only for counter hashing; does not sign user sessions), `SPONSOR_REFRESH_SECRET` (shared only with Pages). Keep existing Afdian secrets in Pages; do not copy or rotate them. Never put values in source or command history.
3. Deploy Worker using that config. `workers_dev=false`, preview URLs disabled; no public route. Native ratelimit bindings belong to Worker, avoiding unsupported Pages ratelimit configuration.
4. Verify service bindings and Cron through Cloudflare, then deploy Pages with `bash scripts/deploy.sh`. Do not deploy Pages first: missing service denies account actions.
5. Verify native bursts, strict reset threshold, successful registration/code flow and failure diagnostics. Trigger an initial scheduled refresh via Cloudflare; check unchanged list does not write. Check app updates on supported platforms and compare account/Plaza functions in both languages. Real deployment and app verification are pending.
6. Monitor `rows_read`, `rows_written`, auth failures, Cron duration and KV writes. Cleanup deletes at most 1,000 expired counter rows/hour; D1 index maintenance/deletes also consume quota. WAF rules are optional additional defense, not configured by this change; protect every public hostname, including Pages aliases.

Rollback Pages first, then guard if necessary. Retain schema and snapshots; no destructive rollback is required.

## Local verification / 本地验证
```
node --test scripts/test-auth-guard.mjs scripts/test-downloads.mjs scripts/test-limitrss-update.mjs
node scripts/test-sponsors.mjs
npm run test:registration-verification
npm run build
npx wrangler deploy --dry-run --config workers/auth-guard/wrangler.toml
```

## 2026-12-02 deployment
- D1 migration applied; private Worker and hourly Cron deployed. Pages production deployment: `e6b9d54d`.
- Sponsor refresh endpoint requires the separate shared secret. Existing account JWT and upstream credentials were retained. Cron uses a browser-compatible User-Agent because the existing Cloudflare browser integrity check rejects default Python clients (1010).
- Deployment used a private staging copy; the local placeholder `Vx.x.x` draft was excluded without modifying the source draft. Static release snapshot is v0.9.0.
- Fixed deployment validation to compare Windows direct package URL with `directDownloadUrl`, while preserving the compatibility proxy used by old clients.

## Deployment incident — current state (2026-12-02)
The attempted Pages deployments e6b9d54d and 6ad269a5 failed live provider/cache verification. Production was rolled back to f8273214-f32c-43b1-8625-75e8c9c2b464; OAuth provider discovery again returns Apple and Huawei. The new Worker Cron was disabled through the API. The additive auth_rate_limits schema remains, without modifying account data. New optimization is NOT active in production.

Cause: the Pages project update sent redacted secret_text values (null) back in env_vars, clearing credentials used by subsequent deployments. An incremental patch did not recover them. Existing deployment credentials still work, but production project secrets must be restored from original private sources before any further Pages deployment. Do not redeploy until that recovery is complete. Never send API-returned null secret values back as configuration. Do not rotate the account JWT secret to guess at recovery; preserve the original to retain sessions. The API does not reveal original secret plaintext.

Private pre-change metadata and stage paths are in ~/.config/limitrss-kv (not committed). Metadata contains redacted secret values and cannot restore secrets on its own.

## Recovery and successful publication (2026-12-02)
Supersedes the incident's blocked state above. All original production configuration names were recovered with verified nonempty values. Existing JWT, Apple/Huawei, Afdian and Turnstile credentials were retained/restored; a new Resend Sending-only key scoped to auth.demisse.cn was created after user email verification. Original provider keys were not revoked. Private recovery material is in the protected ~/.config/limitrss-kv directory; no secret values are in this document or Git.

Preview 4f91f020 passed provider discovery, Apple/iOS and Huawei/OHOS native begin/cancel, authenticated sponsor refresh (twice, same snapshot timestamp), and static update/download checks. Production publication: b8d765fd. No email was sent as a deployment test. Actual user login and email delivery were not exercised.

Important: never copy API-redacted secret values into a PATCH body. Keep plain_text variables declared in wrangler.toml as plain_text to avoid duplicate binding names. The retired deploy.py recovery helper is intentionally disabled. Local Vx.x.x draft remains untouched; production staging excluded it.
