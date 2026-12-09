# Eclair Tools 上架 Chrome 应用商店

## 1. 提交材料

| 后台字段 | 可使用的材料 |
| --- | --- |
| 扩展 ZIP | [GitHub Releases](https://github.com/Eclair732/ET/releases/latest) 的 `Eclair-Tools-0.1.0.zip`。ZIP 根目录包含 `manifest.json`。 |
| 商品名称 | Eclair Tools |
| 分类和语言 | 建议选择「生产力」及简体中文。后台以实际显示的分类为准。 |
| 宣传短说明 | 网页中英双语阅读、截图翻译和 AI 摘要，支持自选翻译服务。 |
| 商店图标 | [128 × 128 ET 图标](../static/et.png) |
| 商店截图 | [网页双语](store-assets/01-bilingual.png)、[服务设置](store-assets/02-settings.png)，均为 1280 × 800 的实际界面截图。 |
| 隐私政策 | [公开隐私说明](https://github.com/Eclair732/ET/blob/main/PRIVACY.md) |
| 项目主页和支持 | [项目主页](https://github.com/Eclair732/ET) · [问题反馈](https://github.com/Eclair732/ET/issues) |

[官方详情页材料要求](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)

### 可粘贴的详细介绍

Eclair Tools 帮你读外文网页。点页面右侧的 ET，把需要看的内容切成原文与译文对照。可以选择 Chrome 本地翻译、免密钥翻译服务，或者用自己配置的 AI 模型。

只想看重点时，可以把文章正文或选中的文字打开到侧栏，检查内容和提示词，再发给你设置的 AI 生成摘要。图片里的文字可以框选或粘贴到 ET 侧栏翻译。默认先预览，也可在设置中开启即时发送。工具栏另提供本机二维码识别和生成。

使用外部翻译或 AI 服务时，翻译所需的网页文字、选中文字、框选截图或用户主动导入的图片会直接发送给你选择的服务，相关的凭据用于该服务的身份验证。Chrome 本地翻译与二维码功能在设备上处理内容。

## 2. 开发者后台提交步骤

1. 用用于发布的 Google 帐号进入 [Chrome 应用商店开发者后台](https://chrome.google.com/webstore/devconsole)。首次发布需要注册开发者帐号并缴纳一次性注册费；根据后台完成帐号验证。
2. 点击「添加新商品」，上传 Release 中的 ZIP。
3. 在「商品详情」上传图标、截图和介绍，填写项目及反馈链接。
4. 在「隐私权做法」填写用途、权限理由和数据说明，附上公开隐私政策。根据后台现行字段如实申报网页内容、截图，以及用户填写的凭据怎样在本机保存和发送给所选服务。
5. 在「分发」设置公开、非公开列出或私人分发，再提交审核。可以选择审核通过后手动发布。

[注册开发者帐号](https://developer.chrome.com/docs/webstore/register/) · [官方上传与发布步骤](https://developer.chrome.com/docs/webstore/publish/) · [隐私字段](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) · [公开范围](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)

## 3. 权限说明草稿

| 权限 | 实际用途 |
| --- | --- |
| `storage` | 保存翻译、站点、外观设置，以及用户选择保存的服务配置。 |
| `contextMenus` | 提供「识别图片中的二维码」和「翻译选中文字」入口。 |
| `sidePanel` | 展示原文、截图、系统提示词和 AI 结果。 |
| `activeTab`、`scripting` | 响应用户从当前标签页触发的工具，并在需要时注入扩展本地带的网页脚本。 |
| `<all_urls>` 主机权限 | 支持普通网站上的常驻悬浮球、用户发起的网页翻译与可见区域截图，以及连接用户指定的翻译服务地址。 |

业务脚本和二维码依赖已随 ZIP 打包。外部服务器用于返回翻译、模型列表和 AI 结果。

## 4. 送审前重点核对

- **单一用途。** 公开介绍以「阅读与理解网页内容」为主。审核可能将通用二维码生成判定为独立用途。若收到该项反馈，需要了解具体理由再决定商店版本是否拆分。
- **最小权限。** 当前全天候显示悬浮球的实现申请广泛主机权限。提交前应说明实际入口和使用时机；若审核要求改为按站点授权或调整截图入口，需要单独评审权限和交互。
- **数据披露。** 商品详情和隐私政策都应显著说明第三方接收的数据。官方要求用户在安装前了解数据用途并作出知情同意；摘要和截图的发送前确认用于具体操作。网页翻译、即时截图选项、API 密钥与模型服务的传输也应按实际行为核对。
- **可审核性。** 免密钥兼容接口可能出现地区限制、限流或变更。审核说明可给出本地语言包和免密钥服务的测试入口。X、Reddit、Stack Overflow 在隔离环境未完成实站验证；不建议把登录后的动态页面作为唯一审核样例。

[单一用途要求](https://developer.chrome.com/docs/webstore/program-policies/quality-guidelines) · [最小权限与隐私政策](https://developer.chrome.com/docs/webstore/program-policies/policies) · [数据披露要求](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements) · [审核流程](https://developer.chrome.com/docs/webstore/review-process)
