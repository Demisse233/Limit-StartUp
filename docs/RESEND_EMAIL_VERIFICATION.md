# Limit 注册邮箱验证 / Registration email verification

## 当前状态 / Status

Resend 账号已配置，发信域名 `auth.demisse.cn`（Tokyo / ap-northeast-1）已通过验证。生产环境的域名受限 Sending access 密钥已写入 Cloudflare Secret；发件地址为 `noreply@auth.demisse.cn`，每日应用预算为 90 次。生产数据库已迁移，仅新增验证码与发送额度两张表，正式代码已部署。尚未发送真实邮件。
The sending domain is verified and production secrets are configured. The two-table production migration and production deployment are complete. The real delivery test is still pending; no real email has been sent.

共享 Limit 账号的两个注册入口均要求邮箱验证码：StartUp 首页注册弹窗与 `/limitrss/login/?mode=register`。LimitRSS 各客户端继续复用现有网页注册入口，无须发布新的客户端安装包。已有账号继续登录，历史账号不会被标记为已验证。
Both registration surfaces require email verification. Existing accounts can still sign in; historical accounts are not automatically marked as verified.

## 首次配置 / First-time setup

1. 用户在 https://resend.com 注册并确认账号。
2. 在 Domains 中添加拥有 DNS 管理权的发信域名。建议独立子域，例如 `auth.demisse.cn`。本次已配置该子域。按 Resend 控制台给出的记录配置 SPF/DKIM 并等待 verified，不要覆盖主域已有收信 MX。
3. 创建仅有 Sending access、限定该域名的 API Key。不将密钥发送到聊天、提交到 Git 或放进客户端代码。
4. 在 Cloudflare Pages 的 Production 与所需 Preview 环境分别配置：
   - Secret `RESEND_API_KEY`：Resend API Key。
   - `wrangler.toml` 的 `[vars].RESEND_FROM`：已验证域名下的裸邮箱，本次为 `noreply@auth.demisse.cn`。显示名由服务器设为 Limit。普通变量必须在部署配置中维护，不能仅写入控制台。
   - `wrangler.toml` 的 `[vars].REGISTRATION_EMAIL_DAILY_LIMIT`：默认 `90`；整数范围 1–10000。仅在对应 Resend 套餐允许时调高。
   - 保留已有 `JWT_SECRET`、`TURNSTILE_SECRET`、DB/RL 绑定。切换 JWT_SECRET 会使待验证的验证码失效。

Alternatively, enter the key directly using the CLI prompt, never as a command-line argument:

```bash
npx wrangler pages secret put RESEND_API_KEY --project-name limit-startup
```

Resend 试用发件地址有收件人限制；对任意用户开放注册必须先验证自己的发信域名。
Resend's default testing sender is restricted. Verify your own sending domain before enabling public registration.

## 本地验证 / Local validation

```bash
npm run test:registration-verification
npm run test:auth-email
node --test scripts/test-passport-uid.mjs scripts/test-plaza-manager.mjs
npm run build
```

测试使用临时 D1 与模拟 Resend / CAPTCHA / DNS，不发送真实邮件。开发时复制 `.dev.vars.example` 为本地 `.dev.vars`，只在该忽略文件中配置本地密钥；不要覆盖已有配置。
Tests use temporary D1 and mocked external services. No real mail is sent.

## 经用户确认后上线 / Rollout after user approval

先配置发信域名及变量，然后先迁移，再部署；迁移仅新增验证码记录和发送额度两张表，为幂等增量建表，不改写用户、密码或会话。不另建邮箱验证状态表。
Configure the sender first, then apply the additive migration before deploying the new worker.

```bash
npx wrangler d1 execute limit-passport-db --remote --file migrations/20261119-registration-email.sql
bash scripts/deploy.sh
```

用户已批准并完成本次迁移及生产部署。后续可由用户提供测试收件邮箱再验证真实投递、收码注册与诊断导出；不能仅凭 Resend 接口返回成功承诺进入收件箱。
Production migration and deployment have been completed with user approval. Use a user-approved recipient for a real delivery smoke test.

## 行为与诊断 / Behavior and diagnostics

- 六位验证码，10 分钟有效，60 秒重发间隔，每次验证码最多 5 次校验；新码投递成功后旧码失效，投递失败恢复旧码状态。
- 发送与注册均需独立、有效的 Turnstile token。发送后刷新人机验证，避免复用已消费 token。
- D1 原子预算：同 IP 每小时 10 次、同邮箱每小时 5 次，应用默认每 UTC 日 90 次发送尝试。失败尝试同样计入预算，避免重试造成配额超发；不排队发送过期验证码。
- Resend 日/月额度用尽显示额度错误；瞬时限速、网络故障、超时与配置缺失显示服务暂不可用，均不跳过邮箱验证。
- Resend 接口及响应读取最多 8 秒。并发发送只允许一个有效发送任务；账号写入和验证码消费使用同一事务。
- 挑战与预算表仅存带密钥的摘要，不存明文邮箱或验证码。已注册用户邮箱仍存于原 users 表。过期记录每次成功发送最多清理各 100 条。
- Cloudflare 服务日志记录发送/校验结果、状态与耗时；浏览器诊断记录 `email_code_result` / `register_result`，最近 50 条通过现有注册入口和广场诊断导出。均不记录邮箱、验证码、密码、CAPTCHA token、API Key 或供应商原始响应。

Six-digit codes expire in 10 minutes, with a 60-second resend cooldown and at most five checks. Atomic D1 budgets and consumption prevent concurrent duplicate sends and code replay. Delivery errors never bypass verification. Diagnostics are bounded and exclude sensitive inputs.

## 官方资料 / References

- https://resend.com/docs/api-reference/emails/send-email
- https://resend.com/docs/dashboard/domains/introduction
- https://resend.com/docs/dashboard/api-keys/introduction
- https://resend.com/docs/dashboard/emails/idempotency-keys

## 本次验证记录 / Validation record (2026-11-19)

- 54 项自动测试通过：验证码流程、邮箱检查、UID 分配、广场账号、原生账号管理。
- `npm run build` 通过；`git diff --check` 通过。
- 浏览器本地模拟投递：独立注册页中文发送成功、英文倒计时与额度失败；StartUp 弹窗发送成功和额度失败；两入口诊断可记录成功/失败。320px、393px、桌面宽度均无横向溢出；旧登录页验证码控件隐藏且禁用。
- 更新日志 65 个版本序列不变，历史 article 内容不变；hero 徽章与顶部 V4.19.1 一致。
- 真实 DNS 发信认证：三条记录均已在 Resend 显示 Verified；发送区域为东京。Cloudflare 生产环境已配置加密密钥，保留原有 6 个变量。生产环境已部署，静态资源和接口拒绝路径验证通过；真实 Resend 投递及完整收码注册仍待验证。

## 两张表生产部署 / Two-table production deployment

- 仅创建 `registration_email_challenges`、`registration_email_budgets`，未创建 `account_email_verifications`。迁移前后已有用户数量一致。
- 54 项测试重新通过，Functions 构建通过。生产部署 ID：`7258a932-6a6a-4e95-aeff-877bb11adca2`，分支 `main`，状态 success。
- 官网共享控件与登录脚本内容匹配本地源码；发码接口无效邮箱返回 400，缺少 CAPTCHA 返回 403，注册接口缺少 CAPTCHA 返回 403。未发送真实邮件。
- 使用隔离副本部署，排除未完成的第三方登录接口和带占位日期的 0.8.0 客户端日志草稿；客户端发布信息保留已发布的 0.7.0。原工作区草稿未改动，无提交或推送。

## 发信配置修正 / Sending configuration fix

- 首次真实发码返回 503：生产部署只有加密密钥，缺少控制台预先设置的普通发件地址和预算变量；请求在配置检查阶段返回，Resend 未收到请求。
- 将 `RESEND_FROM` 与 `REGISTRATION_EMAIL_DAILY_LIMIT` 放入 `wrangler.toml` 的 `[vars]`，部署时随配置生效。新增配置缺失的脱敏诊断字段及 Wrangler 有效绑定回归测试。
- 55 项测试与构建通过。正式修正部署：`33e4f454-fb45-4989-9a32-47353ad1ffef`。已核对该生产部署实例包含正确发件地址、预算 90 和所需 Secret，官网接口可达。
- 真实收码仍需用户在完成人机验证后重试确认；没有绕过 CAPTCHA 或发送额外测试邮件。

## 注册密码实时检查 / Registration password checklist

- 新注册密码要求 8–16 位，包含 ASCII 字母和数字；前端长度上限与注册 API 同步。旧账号登录及改密策略保持兼容。
- 官网注册弹窗和独立注册页复用实时检查控件，显示当前字数、长度/字母/数字各自的完成状态，支持中文、英文和无障碍描述。输入内容不写入日志或存储。
- 58 项测试通过，浏览器检查中文/英文、移动与桌面布局、实时独立状态及输入上限。正式部署 `a91ffe47-4c29-4a99-9b68-60343a77f099` 的完整 ID 见本地部署校验记录；官网脚本/CSS 匹配源码，17 位密码在线上 API 返回 weak_password，邮件配置仍存在。

## Published templates

Registration now selects RESEND_VERIFY_TEMPLATE_ZH or RESEND_VERIFY_TEMPLATE_EN using the request language and passes CODE as a string. RESEND_RESET_TEMPLATE_ZH/EN reserve the published password reset templates; a forgotten-password email flow is not yet implemented. No real email is sent by the local tests.
