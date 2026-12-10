# ED Tools

English · [简体中文](README.zh-CN.md)

ED Tools is a desktop Chrome extension for reading web pages in English and Chinese. Click the orange **ET** button beside an article to put translations under the original paragraphs. You can choose a translation provider or connect your own AI model for translation, screenshot text, and article summaries.

![A page with English paragraphs and Chinese translations in ED Tools](docs/store-assets/01-bilingual.png)

## Install

1. Download and extract the ZIP from [GitHub Releases](https://github.com/EclairIce/ET/releases/latest).
2. Open the Extensions page in Chrome at chrome://extensions, turn on **Developer mode**, and select **Load unpacked**.
3. Choose the folder containing the manifest and refresh any open pages. Use the orange ET button on the page or pin ED Tools to the Chrome toolbar.

Requires desktop Chrome 138 or newer. The extension follows Chrome's display language for English and Simplified Chinese. Other languages use English. The interface language does not change the translation direction.

## What you can do

| To do this | Use this |
| --- | --- |
| Read a page in both languages | Click ET to turn translation on or off for the site. Reloading restores the last choice. When it resumes, ED Tools uses the provider you enabled for that site. Full-page custom text AI is started manually. |
| Translate selected text | Highlight text and use the context menu or your selection shortcut. If you have configured a text model, you can ask it to retranslate the selection. |
| Translate text in an image | Use **Screenshot translation** in the toolbar to select part of the page, or open it from the ET menu and paste an image. Preview the image and prompt before sending, or turn on immediate sending in Settings. |
| Summarize an article | Hover over ET and select **Summarize article**. Review the source text and prompt. The summary can link back to matching passages and be copied as Markdown. |
| Work with QR codes | Open the **QR code** tab in the toolbar to scan a pasted or captured image, or create a QR code and download it as PNG. |

## Translation providers

- **On device.** Chrome can translate supported language pairs after downloading the required language pack.
- **Without an API key.** Google legacy translation is the initial page default. Microsoft web translation and MyMemory are also available. Access and rate limits depend on the provider.
- **With your credentials.** ED Tools supports Microsoft Azure, Google Cloud, and Youdao. You can configure OpenAI, Gemini, DeepSeek, or a compatible endpoint for AI features. Select a model that supports image input to translate screenshots.

External requests send the text or image needed for the action directly to the chosen provider. ED Tools keeps API keys in the browser session by default. See the [privacy policy](PRIVACY.md) and [report bugs on GitHub](https://github.com/EclairIce/ET/issues).

## Build from source

\`\`\`sh
npm ci
npm run build
\`\`\`

Load the \`dist\` directory as an unpacked extension. Run \`npm run package:chrome\` to generate a ZIP and SHA-256 checksum for upload. Run \`npx playwright install chromium\` before the first \`npm test\`.

English and Simplified Chinese strings are in \`static/_locales\`. When you add a message or change its placeholders, update both catalogs. The [Chinese project documentation](docs/首版需求.md) covers product behavior and links to the implementation notes.

- [Technical implementation](docs/技术实现方案.md)
- [System architecture](docs/系统架构.md)
- [Changelog](CHANGELOG.md)
- [Release commands for maintainers](docs/版本发布.md)
- [Chrome Web Store submission](docs/Chrome应用商店上架.md)
