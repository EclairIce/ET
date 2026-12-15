# ED Tools 上架 Chrome 应用商店

用户可直接[从 Chrome 应用商店安装 ED Tools](https://chromewebstore.google.com/detail/ed-tools/kgomoofaeoehbobmkijpkafnfhpgpndc)。分享安装地址时请使用此链接。

维护者更新现有商品时，按[版本发布流程](版本发布.md)上传已验证的 GitHub Release 安装包、提交审核，再手动发布。

## 1. 提交材料

| 后台字段 | 可使用的材料 |
| --- | --- |
| 扩展 ZIP | [GitHub Releases](https://github.com/EclairIce/ET/releases/latest) 中与送审版本一致、已通过校验的 ED Tools ZIP。ZIP 根目录包含 `manifest.json`。 |
| 商品名称 | ED Tools |
| 分类和语言 | 选择「效率 → 工具」，以英文为默认商店语言。扩展包还包含简体中文资源。 |
| 宣传短说明 | Read pages in Chinese and English, translate screenshots, summarize articles, and scan or create QR codes. |
| 商店图标 | [128 × 128 ET 图标](../static/et.png) |
| 商店截图 | [网页双语](store-assets/01-bilingual.png)、[服务设置](store-assets/02-settings.png)，均为 1280 × 800 的实际界面截图。 |
| 隐私政策 | [公开隐私说明](https://github.com/EclairIce/ET/blob/main/PRIVACY.md) |
| 项目主页和支持 | [项目主页](https://github.com/EclairIce/ET) · [问题反馈](https://github.com/EclairIce/ET/issues) |

[官方详情页材料要求](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)

### 英文商品详情

ED Tools helps you read web pages in Chinese and English. Click the orange ET button to show translations below the original paragraphs. Select text to translate it in place, or review an article before sending it to your configured text AI model for a summary.

Web translation uses Google's legacy translation service by default. Switch to Chrome's on-device translation or choose another supported provider in Settings. To translate a screenshot, select an area or paste an image. Images are shown for review before sending by default, and you can enable immediate sending in Settings. QR codes are scanned and generated on your device.

Use the speaker next to the original or translation to listen on your device. If you choose cloud speech, clicking a speaker sends that line to your selected speech service. Preview uses a fixed sample.

When you use an external service, ED Tools sends the text or image needed for the operation directly to your chosen provider. If you leave page translation on for a site, it can resume on your next visit and send the text to the provider you enabled for that site. Your API key, if required, authenticates that request. The interface is available in English and Simplified Chinese, with English as the fallback.

## 2. 开发者后台提交步骤

1. 使用发布者的 Google 帐号进入 [Chrome 应用商店开发者后台](https://chrome.google.com/webstore/devconsole)。
2. 打开已有的 ED Tools 商品，核对商品 ID 为 `kgomoofaeoehbobmkijpkafnfhpgpndc`。手动更新时，在「文件包」上传版本号更高的 ZIP。
3. 在「商品详情」核对图标、截图、介绍、项目及反馈链接，按本次改动更新。
4. 在「隐私权做法」填写用途、权限理由和数据说明，附上公开隐私政策。根据后台现行字段如实申报网页内容、截图，以及用户填写的凭据怎样在本机保存和发送给所选服务。
5. 在「分发」核对当前设置为「公开」和「所有地区」。提交审核时关闭自动发布，审核通过后再手动发布。

[注册开发者帐号](https://developer.chrome.com/docs/webstore/register/) · [官方上传与发布步骤](https://developer.chrome.com/docs/webstore/publish/) · [隐私字段](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) · [公开范围](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)

## 3. 权限说明草稿

| 权限 | 实际用途 |
| --- | --- |
| `storage` | 保存翻译、站点、外观设置，以及用户选择保存的服务配置。 |
| `tts` | 用户选择 Chrome TTS 后，查询本地音色、朗读用户点击的原文或译文并停止播放。 |
| `contextMenus` | 提供「识别图片中的二维码」和「翻译选中文字」入口。 |
| `sidePanel` | 展示原文、截图、系统提示词和 AI 结果。 |
| `activeTab`、`scripting` | 响应用户从当前标签页触发的工具，并在需要时注入扩展本地带的网页脚本。 |
| `<all_urls>` 主机权限 | 支持普通网站上的常驻悬浮球、网页翻译及其站点恢复、用户发起的可见区域截图，以及连接用户指定的翻译服务地址。 |

业务脚本和二维码依赖已随 ZIP 打包。外部服务器用于返回翻译、语音合成音频、模型与音色列表以及 AI 结果。

## 4. 送审前重点核对

- **单一用途。** 公开介绍以「阅读与理解网页内容」为主。审核可能将通用二维码生成判定为独立用途。若收到该项反馈，需要了解具体理由再决定商店版本是否拆分。
- **最小权限。** 当前全天候显示悬浮球的实现申请广泛主机权限。提交前应说明实际入口和使用时机；若审核要求改为按站点授权或调整截图入口，需要单独评审权限和交互。
- **数据披露。** 商品详情和隐私政策都应显著说明第三方接收的数据。官方要求用户在安装前了解数据用途并作出知情同意；摘要和截图的发送前确认用于具体操作。网页翻译、用户点选的云端朗读文字和固定试听示例、即时截图选项、API 密钥与模型服务的传输也应按实际行为核对。
- **可审核性。** 免密钥兼容接口可能出现地区限制、限流或变更。审核说明可给出本地语言包和免密钥服务的测试入口。X、Reddit、Stack Overflow 在隔离环境未完成实站验证；不建议把登录后的动态页面作为唯一审核样例。

[单一用途要求](https://developer.chrome.com/docs/webstore/program-policies/quality-guidelines) · [最小权限与隐私政策](https://developer.chrome.com/docs/webstore/program-policies/policies) · [数据披露要求](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements) · [审核流程](https://developer.chrome.com/docs/webstore/review-process)
