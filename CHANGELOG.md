# ED Tools 版本更新记录 · Changelog

## 未发布 · Unreleased

## 0.1.7 · 2026-12-29

- 修复在同一标签页打开子链接并返回后，部分页面不再自动翻译的问题。返回时仍会遵循本站翻译开关。
- 英译中时，中文占比达到 90% 的帖子或正文块会整块跳过，避免单独一行英文术语触发整帖翻译。汉字按字、英文按词统计。
- Fixed automatic translation after following a link and going back in the same tab. ET respects the site's translation setting on return.
- English-to-Chinese translation now skips posts and text blocks that are at least 90% Chinese, counting Han characters and English words. An English term on a separate line no longer triggers a duplicate translation of the whole post.

[GitHub Release v0.1.7](https://github.com/EclairIce/ET/releases/tag/v0.1.7)

## 0.1.6 · 2026-12-15

- 划词弹窗支持分别朗读原文和译文，再次点击即可停止。
- Web Speech 和 Chrome TTS 可分别试听、保存中英文音色。macOS 英文优先使用 Samantha 等常规音色。
- 支持 Google Gemini、OpenAI Realtime、千问和豆包云端朗读，可从列表选择模型、音色或手动填写。
- 朗读默认使用本地 Web Speech。新增的 `tts` 权限用于 Chrome TTS。使用云端朗读时只向所选服务发送点击的那段文字和合成设置，试听发送固定示例，可能产生费用。OpenAI Realtime 可能改写文字。
- Play the original text or its translation directly in the selection popup. Click again to stop.
- Preview and save separate English and Chinese voices for Web Speech and Chrome TTS. English now prioritizes standard voices such as Samantha on macOS.
- Choose cloud speech with Google Gemini, OpenAI Realtime, Qwen or Doubao. Select models and voices from menus, or enter custom IDs.
- Speech defaults to local Web Speech. The new `tts` permission enables the optional Chrome TTS engine. Cloud speech sends only the text you click to the provider you choose, along with synthesis settings. Previews use a fixed sample. Cloud calls may incur charges. OpenAI Realtime may change the wording.

[GitHub Release v0.1.6](https://github.com/EclairIce/ET/releases/tag/v0.1.6)

## 0.1.5 · 2026-12-11

- 修复 X 长文只翻译帖子导语的问题。点击 ET 后，文章标题、正文段落、列表和图注会随阅读进度显示译文。
- Fixed X Articles translating only the introductory post. ET now translates article titles, paragraphs, lists, and captions as you scroll.

[GitHub Release v0.1.5](https://github.com/EclairIce/ET/releases/tag/v0.1.5)

## 0.1.4 · 2026-12-10

- 修复开启网页翻译后刷新时误弹「没有找到正文」的问题。正文稍后载入时会继续翻译。
- 支持 X 新版网页的帖子正文，修复英文帖子可见时仍提示「没有找到正文」的问题。
- 修复在 X 主页和通知页之间来回切换时，网页翻译开关意外关闭的问题。
- Fixed page translation on reload when a site loads its article after the initial page render.
- Fixed translation of visible posts in the new X web layout.
- Fixed page translation turning off when switching between Home and Notifications on X.

[GitHub Release v0.1.4](https://github.com/EclairIce/ET/releases/tag/v0.1.4)

## 0.1.2 · 2026-12-10

- 在网站上开启网页翻译后，刷新或载入同站的新页面会自动翻译。点 ET 关闭后，后续打开同站页面会显示原文。整页自定义文本 AI 仍由用户手动开启。
- Page translation remembers your choice for each site. Reload or open another page on that site to resume translation. Turn it off to show the original on future visits. Full-page custom text AI still starts manually.

[GitHub Release v0.1.2](https://github.com/Eclair732/ET/releases/tag/v0.1.2)

## 0.1.1 · 2026-12-09

- 扩展更名为 ED Tools，界面支持简体中文和英文，随 Chrome 界面语言切换。
- 部分段落翻译失败时保留成功的译文，并可单独重试。划词可在原处使用 AI 翻译，截图支持从工具栏直接框选或从 ET 菜单粘贴。
- Renamed the extension to ED Tools and added English and Simplified Chinese interfaces. Successful passages stay visible when some translations fail. Added in-place AI selection translation and more ways to start screenshot translation.

[GitHub Release v0.1.1](https://github.com/Eclair732/ET/releases/tag/v0.1.1)

## 0.1.0 · 2026-12-09

- 首次公开发布。提供网页双语、划词翻译、文章总结、截图翻译、二维码识别与生成，以及经典和 Active Theory 两套主题。
- First public release with bilingual reading, selection translation, article summaries, screenshot translation, QR scanning and creation, and two themes.

[GitHub Release v0.1.0](https://github.com/Eclair732/ET/releases/tag/v0.1.0)
