# Passport 第三方登录发布清单

2026-11-21。本文件是待批准的发布方案，不代表生产已上线。遵守 AGENTS.md：先本地测试，再经用户明确确认部署。

## 发布范围

既有登录页增加 Apple/Huawei 入口；既有 Plaza 账号设置增加登录方式、验证邮箱与密码设置；后端增加身份、OAuth、邮箱凭据和受保护的空账号合并。无独立 Passport 网站。客户端 Flutter/Harmony 代码在 LimitRSS 仓库，网站部署不会更新用户已安装的应用。

账号以原 UID 为准，不按邮箱自动合并。仅没有业务数据的外部新账号可在双方凭据验证及明确确认后合并。暂不提供有数据账号合并或身份解绑。

## 本地检查

```sh
npm run test:passport
npm run test:registration-verification
npm run build
```

测试中的 Resend 均模拟，无真实发信。`scripts/fixtures/passport-production-schema.sql` 是只含结构的生产快照，不含用户数据；`scripts/test-passport-d1-migration.mjs` 在临时本地 D1 完整演练迁移，绝不连接生产库。

## 经批准后依次执行

1. 读取当前 Cloudflare Pages 环境与 D1 绑定；再次只读导出 schema，确认与本地演练结构一致。出现新的 users 外键、触发器、列或索引必须重新生成迁移并回归，不能忽略保护检查。
2. 导出生产 D1 完整备份到仓库外的受保护目录（目录 700、文件 600）。记录备份位置和 Time Travel 时间点，不在日志或聊天输出账号数据；验证备份可读。发布前记录 users、各外键子表行数，发布后比较并检查 foreign_key_check。
3. 先执行以下增量迁移（已存在时先核查结构，不能盲目重放）：
   - `20261119-passport-identities.sql`
   - `20261120-passport-login-transactions.sql`
   - `20261120-passport-oauth.sql`
   - `20261120-passport-email-verifications.sql`
   - `20261120-passport-empty-merge.sql`
4. 最后把 `20261120-passport-optional-credentials.sql` 作为**单个原子 D1 迁移事务**执行；不能按语句分批远程调用。该迁移放宽邮箱和密码必填，备份／恢复所有递归外键子表，双向 EXCEPT 校验，保留 UID 触发器；schema 漂移或数据不一致即回滚。
5. 通过标准输入设置 Pages 生产 secrets，禁止命令参数或终端输出泄露真实值。复用现有 JWT、Resend 配置，不覆盖这些配置。新增项：
   - PASSPORT_ORIGIN
   - PASSPORT_OAUTH_APPLE_CLIENT_ID、PASSPORT_APPLE_CLIENTS
   - PASSPORT_APPLE_TEAM_ID、PASSPORT_APPLE_KEY_ID、PASSPORT_APPLE_PRIVATE_KEY
   - PASSPORT_OAUTH_HUAWEI_CLIENT_ID、PASSPORT_HUAWEI_CLIENTS、PASSPORT_OAUTH_HUAWEI_CLIENT_SECRET
6. `scripts/deploy.sh` 会先运行 sync:limitrss 再部署整个网站工作区。部署前审查该步骤的更新信息及当前所有工作区改动；不悄悄发布无关修改，不自动 commit/push、不升版本。
7. 线上检查配置接口、回调错误路径、原邮箱登录，随后在用户配合下分别进行真实 Apple/Huawei 登录：关联已有 UID、第三方新建、邮箱补绑／设置密码、跨端回到同一 UID、取消、重复绑定、空账号合并和会话撤销。真实用户授权不能由模拟签名测试代替。Resend 已验证，无需重复测试投递。
8. 完成客户端真实授权验收后，再按 LimitRSS 仓库发布规则打包交付；未经明确部署请求，不替换已安装应用。

## 回退

部署前记录前一 Pages deployment ID。出现问题先撤回新增供应商配置并回退 Worker，避免继续产生新外部账号。已产生无邮箱账号后，不直接恢复旧 users NOT NULL 约束。需要数据库恢复时先保护发布后数据、停写并评估 Time Travel/备份恢复的影响，取得明确确认后操作；不能用破坏性 down migration 删除新用户。

## 已执行记录（2026-11-21）

用户已明确批准。生产 schema 无漂移，受保护完整备份与 SQLite 数据演练通过；59 条迁移语句在单次 D1 import 中执行成功，迁移后导出再次复核原账号、密码、书签、归属、别名及会话保留，外键无错误。九项通行证 Secrets 已配置，原生产配置保留。隔离目录部署 `5753b503`，排除本地未完成的 0.8.0 日志草稿和无关首页改动，沿用现有 0.7.0 下载信息。正式站两种授权事务创建／取消检查通过，未创建测试用户。真实供应商授权及客户端联调尚未完成；没有自动 commit/push 或替换本机软件。

部署验收补充：登录页复用本地 Tilt Neon 字体，登录脚本不再等待装饰脚本，配置请求失败时最多自动重试一次；失败路径写入账号诊断记录。最终 Pages deployment `5753b503`。

配置发现的 GET 请求不发送无用的 JSON Content-Type，生产创建／取消授权事务与未登录保护检查已通过。

最终线上浏览器检查：正式域名返回 `20261121-logos-get`，两枚 Logo 登录按钮均已显示；弱网络首次配置请求超时后重试成功。真实账户授权未代为操作。


## 2026-11-26 账号绑定布局发布

已按用户确认部署网页端账号绑定 UI，Pages deployment `f8a0b905`。邮箱新增信封图标，Apple / 华为复用品牌 SVG；绑定状态、邮箱地址和操作分层显示，适配中英文、深浅色和窄屏。更改邮箱及供应商绑定弹窗、最后登录方式保护已在本地模拟状态下检查。

从上一生产发布目录隔离准备，仅替换此次前端 UI 与资源引用、对应更新日志描述；未更改数据库或 Secrets，下载接口仍为既有 0.7.0。生产域与 deployment 域的 HTML、CSS、模块、品牌 SVG 和更新接口共 16 项文件比对通过；Cloudflare 的 index.html 到目录路径重定向也已纳入验证。没有自动提交或推送，也未重新部署客户端。


## LimitRSS 账号统计

先在本地 D1 执行 `node --test scripts/test-limitrss-account-activity.mjs`。发布时先应用 `migrations/20261127-limitrss-account-activity.sql`，再部署账号 API，最后更新客户端。迁移只创建按 UID 关联的统计表。云端只接收具备有效会话的 LimitRSS 客户端请求。退出账号后，客户端不会把前一个账号的记录发给当前账号。

同步存储保留使用日期、经过哈希处理的文章和上传标识、每台设备每天的阅读累计，以及旧版本统计基数。重复同步按标识与日期去重。客户端从合并后的记录重新计算经验值、等级和今日配额。上传总数与订阅源被使用次数继续通过分享接口查询。单次未压缩快照上限约 4 MiB，超限时本地统计和云端已保存的快照都会保留，诊断中心记录失败原因。

本地测试覆盖并发、幂等、换设备恢复、跨账号隔离及通行证注销清理。生产 D1 迁移已执行，核对列及外键约束通过。后端于 2026-11-27 发布至 Cloudflare Pages 55d25245，上一生产版本 eff41e38。生产域和发布域均验证未登录 GET／POST 返回 401，线上 Apple／华为原生授权事务创建和取消通过。已登录统计的读写和恢复在本地 D1 验证，生产端未写入测试账号统计，客户端尚未更新安装。
