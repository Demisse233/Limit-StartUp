# Limit 通行证：身份与应用边界

2026-10-29：迁移已执行、服务端已发布；真实账户软件内验证码及端到端流程等待人工完成。

现有 users.id 是所有软件共用、不透明的统一身份标识。邮箱用于登录、昵称用于展示，不能作为业务表主键。复用现有密码哈希，不复制密码或另建 LimitRSS 用户库。现阶段保留现有 D1 与数据，未来分业务库时继续通过统一用户 ID 和授权接口关联。

## 应用与会话

account_applications 注册应用（当前 LimitRSS、Limit StartUp）；account_app_memberships 记录应用关联；app_sessions 绑定用户、应用与 token version，仅保存随机凭据的 SHA-256 哈希。客户端安全存储按应用隔离。

认证默认拒绝跨应用使用会话。API 必须显式接受对应 client ID，LimitRSS 会话不能访问 StartUp 书签、偏好或管理接口。客户端不能通过自行填写 app ID 获得其他应用权限。网页旧 JWT 暂保持兼容。后续接入应用须补齐授权和数据清理适配，不能只注册一行就视为完成接入。

## 两种注销

用户先选择范围，再阅读影响提示并使用当前密码确认。服务端强制要求 scope 为 application 或 passport，未选择则拒绝删除。

- application：清理 LimitRSS 的会话、关联、Plaza 分享和使用统计中的用户关联；保留通行证、StartUp 书签及其他软件数据。分享源保留，署名匿名化且不可反查原用户 ID。重新登录不会恢复已注销的旧分享署名。
- passport：清理所有当前接入业务资料，删除统一身份和全部会话，公共分享源匿名保留。存在尚未接入清理器的应用时返回 409，不允许仅删除身份而遗漏业务数据。未来跨库时须使用可重试的注销编排，不能声称单库事务支持跨库原子删除。

## 迁移和验证

迁移只新增注册、关联、会话表和索引，不修改或搬迁现有 users。迁移版本化；上线前在临时 D1 验证，再明确记录目标数据库、文件与执行结果。代码部署和数据库迁移分别记录，不记录密码或原始会话。

本地 D1 已验证两种注销的保留与删除边界、公开源的已注销署名，以及跨应用令牌默认拒绝。正式账户不用于注销测试。

## 2026-10-29 登录交互调整

原生软件只提供邮箱密码登录，使用独立 app-login 接口直接签发 LimitRSS 应用会话，不返回可访问其他应用的网页 JWT。软件内没有注册表单或验证码组件；注册打开现有网页注册页。网页登录、注册的 Turnstile 验证保持启用。原生登录按 IP 与账号（哈希键）限流，未知账号与密码错误统一响应，并执行相同密码推导以减少账号枚举。公开原生接口不依赖可伪造的客户端标识或内置密钥区分真人。

## Canonical numeric ID / UID

The user ID and the displayed UID are the same canonical decimal string. New registration obtains it atomically from `account_id_sequence` starting at 10001. The existing owner `eric_demisse@163.com` is assigned 10001. JSON exposes both `id` and the compatibility/display alias `uid` with identical values; there is no independent UID column or a second identity system. IDs cannot be edited and the allocation high-water mark is retained after account deletion, preventing reuse.

Migration preserves native opaque sessions and web JWTs. `account_id_aliases` resolves old UUID subjects only for compatibility; it is not used for new account allocation or new business references. Its entries cascade away on passport deletion. Bookmarks, application memberships, native sessions, Plaza contributions, usage archives, sharing audit and admin audit are rekeyed together. Existing published feed IDs and data remain unchanged.

Deployment order after tests and approval:
1. Record a D1 recovery bookmark and audit the live schema and reference counts.
2. Apply `20261029-passport-id-preparation.sql` (additive); this reserves 10001 and permits compatible allocation without rekeying old accounts.
3. Deploy the compatible API, which accepts old JWT subjects and new numeric IDs.
4. Apply `20261029-passport-numeric-ids.sql` atomically. Missing owner or any foreign-key violation aborts the batch. Numeric-ID and ID-immutability triggers prevent stale workers from adding UUID accounts afterward.
5. Verify owner ID 10001, every current ID >= 10001, unchanged account/reference counts, no dangling references, old-session continuity and monotonically increasing allocation. Keep recovery metadata outside Git.

The native account page refreshes missing identity information only when opened. Concurrent refreshes are coalesced; the non-secret canonical ID is cached locally, and late responses after logout are ignored. UID itself grants no authorization.
