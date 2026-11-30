# OCRFlow

<img src="icon96.png" width="64" alt="OCRFlow icon" />

[简体中文](README.md) · **English**

A document workflow plugin for **Zotero 10.0.***. Work with the selected document from the right sidebar or the context menu. Importing or selecting an item does not automatically submit it for recognition.

[Download](https://github.com/EEEEgoose/ocrflow/releases/latest) · [User guide (Chinese)](README.zh-CN.md) · [Page progress deployment (Chinese)](docs/OCR-PROGRESS-DEPLOYMENT.zh-CN.md) · [Changelog (Chinese)](CHANGELOG.md)

## Interface language

The same installer supports Chinese and English. OCRFlow follows Zotero's interface language: Chinese locales use Chinese; other locales use English. To use the English interface, switch Zotero to English and restart. This does not change document text, saved prompts, model names, or summary and translation target languages.

![OCRFlow settings in English](docs/screenshots/settings-en.png)

## Features

| Action | Result |
| --- | --- |
| Organize document | Recognize document → Create parent item → Complete item → Translate title → Summarize → Translate document → Generate outline |
| Recognize document | OCR PDFs and images, or convert documents to Markdown; optionally generate original-page or Markdown-layout HTML |
| Create parent item | Create preliminary bibliographic metadata from the filename alone |
| Complete item | Extract bibliographic metadata from the full text; store a Chinese translation of a non-Chinese title in Zotero’s Short Title field |
| Summarize document | Save a document-type-aware summary as a child note and credit the model used |
| Translate document | Translate by paragraph, with aligned original and translated text in two-column HTML; join unfinished paragraphs across page boundaries before translation |
| Translate title | Translate the parent item’s original Title into Short Title using AI, DeepL, or DeepLX; no OCR or Markdown required |
| Generate outline | Create a navigable reader outline for the associated PDF |

Organize document reuses existing full text and parent items, filling missing metadata. Title translation runs immediately after metadata completion using its separately configured service, language, and overwrite option. It skips outline generation for non-PDF files. An outline or summary failure does not prevent subsequent stages from running; retries process only unfinished stages. Each action can also run independently.

## Recognition and proofreading

- Supports **MinerU local / cloud, PaddleOCR official / self-hosted APIs, Marker (self-hosted or Datalab hosted API), MarkItDown, and vision models**. Marker currently accepts PDFs; EPUB uses MarkItDown. PDF, Office, HTML, and images have separate default services; MinerU cloud supports Office, HTML, and additional image formats.
- Preserves raw responses, document structure, footnotes, captions, physical page references, and available coordinates. Cross-page joins retain their source fragments, and a change report records document processing changes.
- Optional dual-engine recognition uses engine A as the base text and engine B for comparison. The same engine cannot occupy both slots. Optional AI proofreading uses the source images and automatically saves clear suggestions as a new edition, retaining the base text, evidence, and change history. Uncertain readings remain unchanged.
- Stores up to five AI provider configurations, each with two models. Assign models, prompts, and request parameters independently to each task; configure context windows, output limits, and concurrency per model.
- Shows execution steps and actual progress in the sidebar, with the complete queue in Settings. Supports cancellation, retries, translation recovery, and opening results. Marker reconnects to the existing job after a brief network interruption without uploading the document again. Cancelling a Marker job while it is being submitted no longer leaves it stuck as unconfirmed.
- When recognized text or a complete HTML translation exists, the sidebar opens that result directly. Recognize again and Retranslate full text are available under More actions and preserve older results. Recognized HTML and translations open in Zotero's built-in reader with the OCRFlow sidebar following the current tab. Translation lookup uses the exact source attachment, including saved metadata for older results.
- Also generate HTML offers original-page and Markdown layouts. Markdown layout renders recognized content as a flowing document without capturing source pages; original-page layout remains the default. Both retain companion Markdown. The default summary prompt adapts to research, fiction, archives and news, while existing custom prompts remain in effect. New or updated notes credit OCRFlow and the model captured for the task.
- Positioned text retains natural glyph proportions without fitting font sizes independently to rectangles. For PDFs with a text layer, original font sizes, font families and text baselines are read from the source, and OCR coordinates are converted to the PDF's actual page dimensions. Source runs retain individual baselines and sizes when their text matches the recognized content. Otherwise recognized text is preserved with matched line baselines or paragraph spacing. Matching system fonts substitute unavailable families. Complex paragraphs without line coordinates or the original fonts can still wrap or overlap; the tested Arabic book has not passed layout acceptance. Without font information, consistent defaults are used: 12pt body text, 18pt headings and 9pt footnotes, headers and page numbers.
- MinerU cloud processes up to five source documents at once. Long PDFs are split into parts of up to 200 pages and 200 MB; batches request at most 50 upload URLs. Completed parts are retained for retries during the current session.
- Encrypted PDFs that open without a password are prepared locally with Zotero's built-in PDF processor before page counting, splitting and uploading. The temporary copy retains text and images; the original attachment is unchanged. Password-required files receive an explicit error rather than being loaded with encryption ignored.
- OCR output shows one separator and page label per PDF page. Markdown and regular HTML use “原文第 N 页”; original-layout HTML shows the label above each page in the interface language (“Original page N” in English). The new `middle_json` format of self-hosted MinerU 4 is supported. For MinerU results saved without page labels, More Actions → Rebuild page numbers regenerates them from the stored raw data without running OCR again. Cross-page paragraphs remain single translation units; outlines verify chapter locations and can request recognition when page text is unavailable.
- Metadata completion renames originals as `surname等_year_title`, OCR files with `OCRFlow_`, and translations with `翻译OCRFlow_`. Web snapshots produce Markdown without an additional HTML copy.
- Original-layout HTML directly displays visible text using recognition coordinates, native HTML tables and MathML equations. Figures remain separate images, with folder or Base64 storage; no page screenshots or transparent text overlays are generated. Original PDF typography is used when available; otherwise consistent role-based sizes and matching fonts are used. Page proportions remain fixed, with horizontal scrolling in narrow windows and native text zoom. MinerU supplies line or block geometry; VLM paragraph boxes stored as a single lines entry are treated as paragraphs. PaddleOCR supplies block geometry. Hosted Marker requests Markdown and JSON together; self-hosted Marker requires updating `server/marker_jobs.py` and restarting the service to return layout from the same conversion. Pages without sufficient coordinates display readable content in reading order with a notice. Companion Markdown is retained. The sidebar’s More Actions can convert recognized text to original-page or Markdown-layout HTML without OCR, saving a new attachment named `OCRFlow_原文布局_…html` or `OCRFlow_MD布局_…html`. Existing attachments stay intact. Original-page conversion requires saved position data. Existing attachments are not converted automatically. Full-text translation and bilingual HTML remain unchanged.
- Encrypts configuration locally and supports encrypted import/export and transport through Zotero file syncing. Device names appear in backup filenames. Local backups and sync revisions each retain the latest ten per device by default; manual exports are not automatically deleted. See the [configuration and sync guide (Chinese)](docs/CONFIGURATION-SYNC.zh-CN.md).
- Schedules independent documents concurrently across operations, services, and models. AI requests share each configured model’s concurrency limit; conflicting operations on the same bibliographic item wait. Server-side queues and resource limits still apply.

## Installation and quick start

1. Download the `.xpi` from the [latest release](https://github.com/EEEEgoose/ocrflow/releases/latest).
2. In Zotero, open **Tools → Plugins → Install Plugin From File**. Fully restart Zotero after the initial installation.
3. Open **Settings → OCRFlow → Sync** (同步功能), create a configuration password or import an encrypted configuration, then configure your services and AI models.
4. Select a file or bibliographic item and use the OCRFlow panel on the right. If the item has multiple source files, first choose the attachment to process.

Wait for active tasks to finish before updating the plugin so that the current session’s queue and job IDs remain available. The client queue and unfinished translation cache do not survive a Zotero restart. Server jobs and saved attachments are stored separately from the client session.

You can install over an earlier DocFlow / OCRFlow version. If you also use other automatic recognition plugins, check their settings to avoid submitting the same document twice. Zotero checks `updates.json` in the latest release for updates. Versions with the old placeholder update URL require one manual installation first.

## MCP server

Turn it on under **Settings → OCRFlow → MCP server** (MCP 服务). MCP clients such as Claude Code, Codex, Gemini CLI, Cherry Studio, Cline and Cursor (including with models such as DeepSeek or Qwen) can then use OCRFlow through a local MCP endpoint. They can organize, recognize, complete, summarize, translate and outline items, check and cancel tasks, and read recognized text, translations and summaries.

The server accepts local connections only, is off by default and requires an access token. The settings page copies the setup for each client type and lists the clients that have connected. For setup steps, the tool list and troubleshooting, see the [user guide (Chinese)](README.zh-CN.md#4-mcp-服务).

## Server-side page progress

The Marker job API and the MinerU 4.0.10 page progress patch are documented together:

**[Marker and MinerU page progress deployment guide (Chinese)](docs/OCR-PROGRESS-DEPLOYMENT.zh-CN.md)**

The guide covers prerequisites, files, deployment commands, plugin settings, progress fields, cancellation, recovery, and troubleshooting. Updating the plugin does not automatically update the server.

## Documentation and releases

The following detailed documents are currently in Chinese:

- [User guide](README.zh-CN.md): configuration, everyday workflows, dual-engine proofreading, translation, the MCP server, and troubleshooting.
- [Changelog](CHANGELOG.md): features and fixes by version.
- [Development guide](docs/DEVELOPMENT.md): builds, tests, and release publishing.
- [Validation scope](VALIDATION.md): automated tests, isolated Zotero checks, and live service verification.
- [Sources and third-party components](THIRD_PARTY.md): inherited code, bundled dependencies, external services, and licenses.

Local builds require Node.js 24+ and Python 3.12+:

```sh
node --test tests/*.test.cjs
python3 build.py
```

Builds produce `dist/ocrflow-<version>.xpi`, a matching source archive, and `updates.json`. Release patch numbers increment automatically from existing versions. GitHub release notes list new features and fixes based on changes since the preceding published tag; see the development guide for details.

## Data and licensing

When you run an action, the relevant filename, full text, original file, or page images are sent to the service you selected. Viewing or selecting an item does not start a task. API keys and other settings are stored in a local encrypted vault and are not distributed with the source.

This project retains its [MIT license](LICENSE), along with third-party notices and component licenses. OCRFlow was developed with assistance from LLMs. Check OCR and model-generated results against the source document; the user guide and validation notes describe the supported behavior and verification scope.

Update notices appear in the sidebar. **Close** dismisses the current version permanently. **Do not remind me again** suppresses subsequent updates within the current major version (all 1.x.x releases, for example); a new major version is still announced.
