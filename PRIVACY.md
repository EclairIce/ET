# ED Tools Privacy Policy

English · [简体中文](PRIVACY.zh-CN.md)

Effective December 15, 2026

ED Tools is a Chrome extension for bilingual reading, translation, summaries, and QR codes. The developer does not operate a proxy that receives the content processed by these features.

## What ED Tools processes

| Feature | How it uses data |
| --- | --- |
| Page and selection translation | Chrome's on-device translation processes text on your device. For external translation, ED Tools sends the text and language direction to your chosen provider. If you leave page translation on for a site, reloading or opening a page on that site can send its text to the provider you enabled. New paragraphs within the translation scope may also be sent as you scroll. Turn off page translation to stop automatic translation on future visits. |
| Read aloud | Web Speech API (default) and Chrome TTS use local voices only. With cloud speech enabled, clicking a speaker sends that line of original or translated text, speech settings and necessary synthesis instructions to your chosen provider (Google Gemini, OpenAI, Alibaba Cloud or Volcano Engine). Preview uses a fixed sample. Refreshing cloud model or voice lists does not send the selected text or translation. ED Tools handles audio in memory and keeps no recordings or playback history. |
| Article summaries | ED Tools shows the article or selection for review. Once you confirm, it sends that text, passage IDs, and the system prompt to your configured text model. |
| Screenshot translation | ED Tools crops the capture on your device or reads the image you actively paste or import. It sends the resulting image, translation direction, and system prompt to your selected vision provider. It asks for confirmation by default. If you enable immediate sending, completing a selection or importing an image sends it without a second step. |
| QR codes | ED Tools processes your input and images on your device. You choose whether to open detected links. |
| Provider configuration | ED Tools uses supplied API keys only to authenticate requests to that provider for translation, speech synthesis, summaries, model and voice lists, or connection tests. Connection tests use bundled sample content. |

The provider you choose (including a custom endpoint) determines its own retention, processing locations, and billing under its terms and privacy policy.

## Data stored on your device

Chrome stores extension settings, site preferences, and the theme. For sites with page translation enabled, ED Tools stores the site origin (scheme, host and port) and provider in the local Chrome profile. API keys are saved for the current browser session by default. If you choose **Remember the key on this device**, Chrome stores the key in its local profile. You can remove the credentials in Settings or remove the extension to clear its local configuration. Translation and task results are held temporarily in the page or result view.

ED Tools does not send translations, screenshots, API keys, or browsing history to a developer server. The developer does not sell user data or use it for advertising. ED Tools handles data in accordance with the [Chrome Web Store Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

For privacy and security questions, [contact the maintainer on GitHub](https://github.com/EclairIce/ET/issues). Keep API keys, private pages, and original screenshots out of public reports.
