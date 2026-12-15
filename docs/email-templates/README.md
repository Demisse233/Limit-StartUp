# Limit 邮箱验证码模板 / Email verification template

- `Limit-Verification-zh.html`：中文，可直接上传 Resend。
- `Limit-Verification-en.html`：英文，可直接上传 Resend。
- `preview-zh.html` / `preview-en.html`：本地预览，样例码仅供展示，不用于真实发送。

## Resend 设置

名称：`Limit 注册验证码` / `Limit verification code`

From：`Limit <noreply@auth.demisse.cn>`

Subject：`你的 Limit 账号验证码` / `Your Limit account verification code`

变量：创建 `CODE`，类型 **String**，不设置默认值；发送时必须传入服务器生成的六位数字字符串，以保留开头的 0。HTML 使用 Resend 的 `{{{CODE}}}` 语法。预览时可填 `038291`。

预览文字已内嵌在 HTML 中，不包含验证码：
- 中文：完成邮箱验证，开始使用 Limit。验证码在 10 分钟内有效。
- English: Verify your email to get started with Limit. Your code expires in 10 minutes.

## 发送对接

模板上传、发布后，发送接口需使用 `template: { id: '模板 ID 或 alias', variables: { CODE: code } }`，不与 `html` 同时传入。注册发信接口已接入已发布的中英文 Resend 模板，按页面语言选择并传入 CODE；密码重置模板已配置，忘记密码的邮箱找回流程尚未接入。

## 版式与验证

采用 480px 流式表格、内联样式、本机字体和 Outlook 条件容器，无 JavaScript、远程字体或外部图片。核心信息即使不加载图片也能显示。手机宽度使用媒体查询缩小边距和验证码字号，红黑配色，上方使用红黑细线，下方使用浅灰分隔线。验证码四角使用贴近数字的 3px 小方块修饰，右下角红色，其余黑色。验证码使用 2px 字间距，采用 09 号 Arial 字体，并回退至 Helvetica / sans-serif；不加载远程字体。设备未安装 Arial 时会使用备用字体。版式保留品牌名、操作说明、验证码及必要提醒。

浏览器预览不等于真实邮件客户端验证；发布后可用指定测试邮箱确认 QQ 邮箱、163、Apple Mail、Gmail 和 Outlook 中的实际呈现。

官方变量说明：https://github.com/resend/resend-skills/blob/main/skills/resend/references/templates.md

## 密码重置模板

`Limit-Password-Reset-zh.html` / `Limit-Password-Reset-en.html` 为密码重置邮件版式，使用同一个 CODE 字符串变量。标题分别将“重置”和“Reset”标红。此处仅准备模板，密码重置验证码的后端流程尚未在本次修改中接入。
