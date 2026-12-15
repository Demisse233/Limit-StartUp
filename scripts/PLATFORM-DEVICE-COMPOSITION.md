# 多设备展示图维护

设备位置合成在 `limitrss/assets/platforms/device-composition.png` 中，官网加载对应宽度的 WebP 并等比缩放。

## 可编辑版本

- 分层 HTML / CSS 源文件：`scripts/platform-device-composition.html`
- iPhone duo（当前展示）：`limitrss/assets/platforms/framed-iphone-duo.png`
- iPhone（保留的原始素材）：`limitrss/assets/platforms/framed-iphone.png`
- Android 手机：`limitrss/assets/platforms/framed-android.png`
- 华为三折叠：`limitrss/assets/platforms/framed-fold.png`
- iPad：`limitrss/assets/platforms/framed-ipad.png`
- MacBook：`limitrss/assets/platforms/framed-macbook.png`
- Windows：`limitrss/assets/platforms/screen-windows.png`，通过 `.monitor-screen` 保持截图的原始宽高比和完整画面，外框两侧收窄至与顶部接近的厚度。

这些独立素材和分层源文件必须保留，不可因官网使用合成图而删除。

## 预览和替换

在仓库根目录启动本地 HTTP 服务后，访问 `/scripts/platform-device-composition.html`。例如现有预览地址：

`http://localhost:8788/scripts/platform-device-composition.html`

源文件采用固定 1308 × 988 画布（含四边 64 px 留白），设备组合为 1180 × 860。每台设备都有独立 HTML 元素及 CSS 位置、比例和层级，可单独调整。

替换某台设备时，只更新对应的独立图片。若图片画布尺寸和透明留白与旧图完全相同，可以直接替换；若不同，需要同步更新该设备 `.framed-art` 的宽高比、图片内联 `width/left/top` 以及设备容器的宽高比，避免裁切或变形。图片定位应以机身可见边界为准，保留透明底，不能把网页上的负上边距重复加入源文件。

## 导出

1. 在固定 1308 × 988 浏览器视口打开源文件，等待所有图片解码完成。
2. 使用 3× 像素密度，设置页面和浏览器截图背景为透明，截取完整画布。
3. 输出 3924 × 2964 RGBA PNG，覆盖 `limitrss/assets/platforms/device-composition.png`。
4. 检查透明背景、各设备图片、层级和比例，并在官网预览宽屏与窄屏效果。
5. 如输出尺寸变化，同步官网图片元素的 `width` / `height` 属性。

官网 CSS 中 `.device-composition` 的负上边距只用于压缩合成图片顶部留白，不改变图内设备位置。源文件为开发维护素材，不需要在官网上添加编辑入口。

## iPhone duo（2026-10-29）

当前素材为用户提供的透明底 PNG（4256 × 3047），原文件直接保留。机身可见边界为 `(6, 4)` 至 `(4251, 3042)`，展示宽高比为 4245:3038；仅通过图片定位隐藏透明留白，无额外圆角裁切。Duo 高度为场景的 23.85%，低于 Android 与华为三折叠的 31.8%（约为两者高度的 75%）；三者底边对齐。Duo 左侧定位约 18.0623%，与 Android 保留约 19.46 px 间隔，与 Android 到华为三折叠的间隔一致（1180 × 860 场景）。

## Android 手机（2026-10-29）

当前素材为用户提供的 Samsung Galaxy S24 Ultra 透明 PNG，原始尺寸 1245 × 2359，机身可见边界为 `(109, 131)` 至 `(1136, 2228)`，展示宽高比 1027:2097。源文件仅通过图片定位隐藏透明留白，保留原图内容；高度仍为场景的 31.8%，左侧定位 44%，底边与其他前排设备对齐。

## MacBook（2026-10-29）

使用用户提供的 3944 × 2564 透明图，可见边界为 `(70, 245)` 至 `(3873, 2541)`。保持原设备容器位置、尺寸和层级，按机身自然比例等比容纳并居中、底边对齐，不拉伸或裁切新机身。

## 华为三折叠（2026-10-29）

使用用户提供的 2020 × 2020 透明 PNG，机身实体边界为 `(199, 431)` 至 `(1821, 1589)`（排除外围淡阴影），展示宽高比 1622:1158。仅隐藏透明留白，保留原图内容；高度仍为场景的 31.8%，左侧定位 57%，底边与其他前排设备对齐，和 Android 的间距不变。

## 网页分辨率与传输格式（2026-10-31）

PNG 原图和各设备原素材仍保留用于维护。网页改用 800、1600、2400、3924 px 宽的 WebP，使用无损编码；3924 px 版本与 PNG 解码后的 RGBA 像素逐字节相同。较小版本按原比例重采样，浏览器根据显示宽度及设备像素密度选择，禁止只替换为低分辨率单图。源合成图更新后应同步重新导出全部 WebP，使用 sharp 的 `resize({width,withoutEnlargement:true}).webp({lossless:true,effort:6})`，并验证完整尺寸像素一致。
