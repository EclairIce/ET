# ED Tools

[English](README.md) · 简体中文

ED Tools 是一个桌面 Chrome 扩展，用来读外文网页、理解截图文字和快速总结文章。点击网页右侧的 **ET** 圆球就能切换原文和双语。网页翻译服务可以自由选择，摘要和截图翻译可以使用你自己配置的 AI 模型。

## 安装

**[从 Chrome 应用商店安装 ED Tools](https://chromewebstore.google.com/detail/ed-tools/kgomoofaeoehbobmkijpkafnfhpgpndc)** · 适用于桌面版 Chrome 138 及以上版本。

在商店页面点击「添加至 Chrome」并确认安装。打开或刷新一篇文章，点击页面右侧的橙色 **ET** 圆球即可开启双语。Chrome 内部页面和应用商店页面不会显示圆球。

扩展界面跟随 Chrome 的显示语言，支持英文和简体中文，其他语言默认显示英文。翻译方向可单独设置。

![在网页上打开中英双语](docs/store-assets/01-bilingual.png)

### 从 GitHub 手动安装

1. 到 [GitHub Releases](https://github.com/EclairIce/ET/releases/latest) 下载 ED Tools 的 ZIP 安装包并解压。
2. 打开 `chrome://extensions`，开启「开发者模式」，点击「加载已解压的扩展程序」。
3. 选择包含 `manifest.json` 的目录，然后刷新已打开的文章页面。

## 怎么用

| 要做什么 | 操作 |
| --- | --- |
| 一键双语 | 单击网页右侧 ET，开启或关闭本站的网页翻译。刷新后会记住上次的开关，开启时继续使用当时选定的服务。用自定义文本 AI 翻译整页时需手动开启。 |
| 划词翻译 | 选中文字后用右键菜单，或用「阅读设置」显示的快捷键。点原文或译文旁的喇叭朗读，再点停止。在「设置 → 划词朗读」选择 Web Speech 本地语音（默认）、Chrome TTS 本地语音或单独配置 Google Gemini、OpenAI Realtime、千问、豆包。本地中英文音色可以分别试听和保存。云端模型与音色支持下拉选择或手动输入。云端朗读和试听可能计费，Realtime 可能改写文字。 |
| 截图翻译 | 点击工具栏的「截图翻译」直接框选。从网页 ET 气泡进入时，可直接按 ⌘V 或 Ctrl+V 粘贴，也可选「手动截图」。按 Esc 可取消框选。默认预览后发送，开启即时翻译后，两种图片都会自动发送。 |
| 文章总结 | 悬停 ET，选择「总结全文」。先检查待发送的正文或选中文字，再发送。摘要支持跳回可核对的原文，并复制成 Markdown。 |
| 识别或生成二维码 | 在工具栏切到「二维码」，可以粘贴图片、框选识码或生成二维码。支持复制结果、复制图片和下载 PNG。 |

网页翻译默认使用 Google 旧版、英译中。可在设置里调整默认服务、翻译方向和范围，也可在工具栏为本页选服务。X 等动态页面的译文会随正文进入阅读区域逐步添加。

## 翻译服务和 AI

- **Chrome 本地翻译**用于支持对应语言包的浏览器，首次可能需要下载。
- **免密钥选项**包括 Google 旧版翻译、微软网页翻译和 MyMemory。可用性、地区和额度以服务方为准；前两项使用浏览器兼容接口。
- **有凭据的服务**包括微软 Azure、Google Cloud 和有道智云。配置后可以测试连接，再设为网页默认。
- **文本和视觉 AI**可分别选择 OpenAI、Gemini、DeepSeek 或自定义兼容服务。填入 API 密钥并获取模型列表，选择符合用途的模型。网页也可以用已配置的文本 AI 翻译。外部服务可能按其规则计费。

经典和 Active Theory 两种皮肤可在「设置 → 外观」切换。

## 数据去向和已知边界

本地翻译和二维码处理在本机进行。使用外部翻译或 AI 服务时，扩展把本次操作所需的文字、裁剪图像或你主动粘贴的图片直接发送给你选择的服务。密钥默认只保存于当前浏览器会话。详见[隐私说明](PRIVACY.zh-CN.md)。

长页快速滚动时可能需要等待译文。页面链接的文字、嵌入内容、动态布局和地区限制会影响翻译覆盖。手动截图只处理用户框选的区域，视觉模型的实际可用性取决于所选服务。

## 从源码构建

```sh
npm ci
npm run check
npm run build
```

构建后，在扩展管理页面加载 `dist`。运行 `npm run package:chrome` 可生成适用于 Chrome 应用商店上传的 ZIP 和 SHA-256 校验文件。

提交前运行 `npm test`。第一次运行先执行 `npx playwright install chromium`；本仓库可用 `npm run hooks:install` 开启提交钩子。测试范围及接手规则见 [AGENTS.md](AGENTS.md)。

- [产品需求](docs/首版需求.md) · [技术实现方案](docs/技术实现方案.md) · [系统架构](docs/系统架构.md)
- [版本更新记录](CHANGELOG.md) · [版本发布命令](docs/版本发布.md)
- [Chrome 应用商店发布指南](docs/Chrome应用商店上架.md)
- [反馈问题](https://github.com/EclairIce/ET/issues)
