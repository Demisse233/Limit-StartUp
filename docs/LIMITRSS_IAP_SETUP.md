# LimitRSS iOS IAP 配置清单

> 当前购买方案仅保留 ¥30 永久买断，Apple 商品类型为非消耗型。只创建 `com.demisse.limitrss.member.lifetime`。下文涉及月度、年度或三商品的内容属于旧方案。

状态：Cloudflare 已部署，独立沙盒已启用，正式销售仍关闭，待 TestFlight 购买验收。客户端说明：`/Users/demisse/LimitRSS/docs/IOS_MEMBERSHIP.md`。

## App Store Connect

LimitRSS iOS 已获批商品如下。

| Product ID | 类型 | 周期 | 建议中国大陆价 |
|---|---|---|---|
| `com.demisse.limitrss.member.lifetime` | 非消耗型 | 永久 | ¥30 |

永久商品在「App 内购买项目」创建，不需要订阅组。不启用 Family Sharing（本期不支持）。不创建已承诺未交付的权益，不把 iCloud 存储售卖成官方容量。建议暂不启用扣款宽限期，直到沙盒验收通过；代码已处理 Apple 确认的 gracePeriodExpiresDate。

完成付费应用协议、税务和银行资料；为商品填写中英文名称/说明、审核截图及说明。价格必须选择 App Store Connect 当前可用价格点，客户端使用本地化 displayPrice。

核验 Bundle ID 当前为 `com.demisse.limitrss.limitrssFlutter`，以实际 App Store Connect 应用为准，不从域名推断。

创建 App Store Server API In-App Purchase key，记录 Key ID、Issuer ID；`.p8` 仅保存在仓库外受保护目录，生产使用 Cloudflare Secret。不要复用网页登录的 Sign in with Apple 私钥，不向聊天或仓库粘贴私钥。

## 后端配置

参考 `config/limitrss-membership.env.example`，只包含变量名称及公开占位值。服务默认关闭，客户端默认也关闭，两者同时启用且永久商品配置齐备才可购买。

| 变量 | 用途 |
|---|---|
| `LIMITRSS_IAP_ENABLED` | 后端开关，默认 false |
| `APPLE_IAP_MONTHLY_ID` / `APPLE_IAP_YEARLY_ID` / `APPLE_IAP_LIFETIME_ID` | 永久商品 ID。月度、年度变量仅供旧交易兼容 |
| `APPLE_IAP_BUNDLE_ID` | App Store Connect 的真实 Bundle ID |
| `APPLE_IAP_KEY_ID` / `APPLE_IAP_ISSUER_ID` | Server API 密钥标识 |
| `APPLE_IAP_PRIVATE_KEY` | 完整 PKCS#8 .p8 PEM，Secret，不提交 |
| `APPLE_IAP_ENVIRONMENT` | 当前权益命名空间：Production 或 Sandbox，默认 Production |
| `APPLE_IAP_ALLOW_SANDBOX` | 是否允许请求 Apple Sandbox，生产默认 false |

同一域名兼容 TestFlight 和 App Store 时，主服务保持 APPLE_IAP_ENVIRONMENT=Production、APPLE_IAP_ALLOW_SANDBOX=false。主库应用 migrations/20261203-limitrss-membership.sql。另建独立 D1，绑定 LIMITRSS_IAP_SANDBOX_DB，只在此库执行 config/limitrss-sandbox.sql。两库不得指向同一数据库。测试库仅存储购买关联、订单和限流信息，使用主库认证的内部用户 ID，不复制登录凭据。测试库无跨库外键，清理测试账号时需单独清理其关联。远程迁移、部署前需另行确认。

设置 LIMITRSS_IAP_SANDBOX_ENABLED=true 开启独立测试入口，复用 Apple 签名配置和产品 ID。LIMITRSS_IAP_ENABLED 单独控制正式销售。测试端先读取有效正式权益，再回退至测试库。正式接口、Plaza 和其他服务端授权只认正式库。客户端选择路径不作为正式授权凭证。

App Store Connect 服务器通知选择 V2，分别配置以下地址。

- Production  `https://<域名>/api/limitrss/membership/apple/notifications`
- Sandbox  `https://<域名>/api/limitrss/membership/sandbox/apple/notifications`

当前通知作为对账触发器，由固定 Apple Server API 再确认状态，不直接应用未验签通知中的状态。支持已关联订单的通知；首次交易客户端核验失败时由 unfinished 重试完成关联。Apple TEST 通知无交易数据时返回 received:true。

接口限流按账号和全局通知窗口，单次 Apple 请求 10 秒，响应体有界。账号读取触发超过 15 分钟的对账；Apple 故障不延长旧授权时间。生产前评估规模，必要时新增队列、分布式合并和定时对账，不在主线程等待后台任务。

## 客户端开关

只有确认沙盒/服务都可用时，才使用：

```sh
flutter build ios --dart-define=LIMITRSS_MEMBERSHIP_ENABLED=true
```

默认无此参数，不会出现会员入口。Android/Windows/macOS/鸿蒙不开放付款入口；未来可用同一开关领取账号权益，但对应功能发布、支付渠道接入仍需分别验收。

购买入口位于 iOS 设置页右上角，当前要求登录 Limit 账号以稳定关联购买。读取 catalog 后向 StoreKit 查询商品价格。仅销售永久商品。永久会员禁止重复购买。购买、恢复与兑换均要求登录 Limit 账号。

## 必须完成的真实验收

- 永久商品真实沙盒支付，成功/取消/pending 与 Ask to Buy。
- 扣款后断网或强杀，重启并打开会员页恢复 unfinished，仅服务端持久化后 finish。
- 同笔交易重复提交、恢复多次：不重复发货、不换归属。
- 月转年、关闭续费、到期、扣款失败/宽限、退款/撤销、乱序通知和漏通知后的对账。
- 同一 App Store 账号换 Limit UID：显示已绑定其他账号，原 UID 恢复后正常。
- 为非消耗型永久商品创建 Apple Sandbox Offer Code，分别验证 iOS 内兑换后直接绑定、App Store 兑换后主动恢复、换号冲突及退款后的 Plaza 徽标。
- 换设备/重装/退出重登，以及 Apple 服务故障、离线重启策略。
- iOS 购后 macOS/其他端用同 UID 查询相同权益；这不等于 CloudKit 数据可跨 Android 同步。
- 永久徽标无日期；订阅显示真实 expiresAt，月度不硬算 30 天，年度不硬算 365 天。
- 已登录账号注销前取消订阅提示、订单保留与支持恢复流程；注销不代替 Apple 取消续费。
- 诊断成功/失败日志可以查看和导出，且不含交易 JWS、token、私钥或付款资料。
- 中英文、窄屏、动态文字、VoiceOver 以及未发布功能不进入销售承诺。

当前本地单元/布局测试不能替代以上真实支付验收。未经独立批准，不运行生产迁移、部署或开启真实收费。

## 离线会员凭证 v1

账号服务使用独立的 Ed25519 签名密钥。仅通过 Cloudflare Pages 的 Secret 单独配置 `LIMITRSS_GRANT_SIGNING_KEY_V1`，值为 PKCS#8 DER 的标准 Base64。不得复用 Apple 内购密钥。私钥不得进入构建目录、普通变量、日志或仓库。发布前核对公钥与应用内置公钥匹配。

登录后查询权益及交易确认成功时，服务端为有效权益签发 `offlineGrant`。内容由无填充 Base64URL 编码的 JSON 和签名组成，中间用点号分开，签名覆盖编码后的正文。正式权益优先。沙盒凭证仅在客户端确认测试环境后使用。服务端永远不接受离线凭证作为账号登录、购买或其他接口的授权依据。

永久会员每次在线确认后最长可离线 72 小时。订阅受实际到期时间和最近核验后 24 小时双重限制。未配置密钥时保留原在线流程，客户端不会将未签名结果用于下次启动。离线时无法即时获知退款，下次成功同步或凭证到期时停止使用。换钥时先发布支持新公钥的客户端，再切换签名端，并保留旧公钥至既有凭证过期。
