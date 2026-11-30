# OCRFlow

<img src="icon96.png" width="64" alt="OCRFlow 图标" />

**简体中文** · [English](README.en.md)

面向 **Zotero 10**的AI文档识别工作流插件。支持多个OCR工具，支持条目整理、识别勘校，文献总结翻译等功能。

本插件基于个人需求开发，感谢MinerU for Zotero、Paper Outline等Zotero插件提供的思路，为了避免多次配置相关服务，将其功能整合在内方便使用。

[下载安装](https://github.com/EEEEgoose/ocrflow/releases/latest) · [使用手册](README.zh-CN.md) · [页进度接口部署教程](docs/OCR-PROGRESS-DEPLOYMENT.zh-CN.md) · [更新记录](CHANGELOG.md)

## 可以做什么

| 操作 | 结果 |
| --- | --- |
| 一键整理 | 识别文档 → 建立条目 → 补全条目 → 翻译标题 → 总结文献 → 翻译文献 → 生成大纲 |
| 识别文档 | PDF / 图片 OCR 或文档转 Markdown；可同时生成原文布局或 Markdown 布局的 HTML |
| 建立条目 | 仅根据文件名创建初步书目条目 |
| 补全条目 | 从全文提取书目信息，非中文题名的中文译名写入短标题 |
| 总结文献 | 按文档类型生成总结笔记，注明实际使用的模型 |
| 翻译文献 | 按自然段翻译；双栏 HTML 每段对应，跨页未完正文先接回同一段 |
| 翻译标题 | 直接翻译父条目原标题，写入短标题；支持 AI、DeepL 与 DeepLX，无需全文 |
| 生成大纲 | 为关联 PDF 生成可导航的阅读器大纲 |

一键整理复用已有全文与父条目，补全缺失信息；非 PDF 跳过大纲。大纲或总结失败后继续后续工作，重试只补跑未完成步骤。各功能也可单独执行。

## 界面预览

**设置页**：按识别服务、AI 服务商、流程配置、勘校配置、输出保存、任务队列、Agent 接入和同步功能分类管理。

![OCRFlow 1.5.0 设置页：识别服务配置](docs/screenshots/settings.png)

**右侧栏**：选中文献后直接执行操作，在同一面板查看任务步骤与结果。已有识别全文或完整 HTML 译文时，主要按钮改为“打开HTML／打开全文”和“打开译文”；重新识别、重译全文放在“更多操作”。打开识别 HTML 或译文时，OCRFlow 侧栏跟随阅读标签页。下图使用示例文献展示标题翻译，无需先识别全文。

<img src="docs/screenshots/sidebar.png" width="360" alt="OCRFlow 右侧栏：文献操作、翻译标题及任务执行步骤" />

## 识别与校勘

- 支持 **MinerU 本地 / 云端、PaddleOCR 官方 / 自部署、Marker（自部署 / Datalab 在线）、MarkItDown、AI 视觉 OCR**。Marker 当前接收 PDF；EPUB、Office 等由 MarkItDown 转换。
- 保留原始响应、正文结构、脚注图注、物理页来源及已有坐标；跨页合并保留来源片段，并生成整理差异报告。
- 有页码依据的识别结果在 Markdown、普通 HTML 和原文布局 HTML 中，每页开头显示“原文第 N 页”。支持自部署 MinerU 4 的新版 `middle_json`；此前没有页码的 MinerU 全文，可在侧栏“更多操作 → 重建页码”中用已保存的原始数据补出页码，不重新识别。
- 可选双引擎独立识别，A 生成底稿、B 提供对照；相同引擎不能重复选择。可选 AI 结合原图校勘，明确建议自动另存新版本，底稿、依据与差异保留；不确定项保持原文。
- 最多保存 5 个 AI 服务商，每家两个模型；各项工作独立选择模型、提示词和请求参数，模型独立配置上下文、输出长度和并发。
- 侧栏展示执行步骤与真实进度，完整任务列表在设置中。支持终止、重试、翻译补段及查看结果；Marker 短暂断网后重连原任务，不重复上传；在提交阶段终止也能确认结果，不会卡在“取消未确认”。
- 配置统一加密保存，支持加密导入 / 导出，以及通过 Zotero 文件同步传输密文配置包；详见[同步功能](docs/CONFIGURATION-SYNC.zh-CN.md)。
- 不同文献的不同操作、服务和模型可并行调度；AI 请求共享模型并发上限，同一文献的冲突操作继续等待。服务端自身的排队限制仍然生效。

## 界面语言

同一安装包支持中文和英文界面，自动跟随 Zotero：中文环境使用中文，其他语言环境使用英文。更改 Zotero 界面语言后重启生效。界面语言不会更改文献内容、已保存的 Prompt 或总结 / 翻译目标语言。

## 安装与开始使用

1. 从 [最新 Release](https://github.com/EEEEgoose/ocrflow/releases/latest) 下载 `.xpi`。
2. Zotero → 工具 → 插件 → 从文件安装插件。首次安装后完整重启 Zotero。
3. 设置 → OCRFlow → 同步功能，先创建配置密码或导入加密配置，再配置识别服务及 AI 模型。
4. 选中一个文件或文献，在右侧 OCRFlow 面板执行操作；多份原文件时先选本次处理的附件。

已有任务运行时，先等待任务结束再更新插件，以保留当前会话的队列与任务 ID。当前任务队列和未完成译段缓存不会跨 Zotero 重启保留；服务端任务及已保存附件与客户端会话不同步清除。

旧 DocFlow / OCRFlow 可覆盖安装。仍使用其他自动识别插件时，请检查其自动处理设置，避免同一文档重复提交。Zotero 通过最新 Release 的 `updates.json` 检查更新；使用旧占位更新地址的版本需先手动覆盖安装一次。

## AI agent 接入

在 **设置 → OCRFlow → Agent 接入** 中开启后，Claude Code、Codex、Gemini CLI 以及 Cherry Studio、Cline、Cursor 等支持 MCP 的客户端（可搭配 DeepSeek、通义千问等模型）可以通过本机 MCP 接口操作 OCRFlow：执行一键整理、识别、补全、总结、翻译和大纲，查看和终止任务，读取识别全文、译文和总结。

接口只接受本机连接，默认关闭，需要访问令牌。设置页可按客户端复制接入配置。用法、工具说明和常见问题见[使用手册](README.zh-CN.md#4-agent-接入)。

## 服务端页进度部署

Marker 的任务接口与 MinerU 4.0.10 的页进度补丁，已整理到一份独立教程：

**[Marker 与 MinerU 本地页进度部署指南](docs/OCR-PROGRESS-DEPLOYMENT.zh-CN.md)**

教程包含前提、文件、部署命令、插件配置、进度字段、取消、恢复与排错。只升级插件不会自动修改服务端。

## 文档与发布

- [使用手册](README.zh-CN.md)：配置、日常操作、双引擎校勘、翻译、Agent 接入和排错。
- [更新记录](CHANGELOG.md)：各版本新增功能与修复问题。
- [开发指南](docs/DEVELOPMENT.md)：构建、测试与 Release 发布。
- [验证范围](VALIDATION.md)：自动化与独立 Zotero 测试，及真实服务验证范围。
- [来源与第三方组件](THIRD_PARTY.md)：继承代码、随包依赖、外部服务及许可证。

本地构建使用 Node.js 24+、Python 3.12+：

```sh
node --test tests/*.test.cjs
python3 build.py
```

产物位于 `dist/ocrflow-<版本>.xpi`、对应源码压缩包与 `updates.json`。发布补丁号按已有版本自动递增，GitHub Release 按版本范围列出新增功能和修复问题；详细规则见开发指南。

## 数据与许可

执行操作时，文件名、全文、原文件或页面图片按功能发送给用户选择的服务；仅查看和选中文献不触发任务。API Key 等配置保存在本地加密仓库中，不随源码分发。

本项目沿用 [MIT 许可证](LICENSE)，第三方声明与各组件许可继续保留。本插件借助 LLM 开发，模型输出与 OCR 结果需结合原文核对；已知能力和验证范围见使用手册及验证说明。



## 待办

- [ ] 接入更多OCR工具：Docling、olmOCR 2、dots.mocr、Kraken等。
- [ ] 优化双引擎勘校工作流程。

- [ ] 本插件致力于发展成为面向Zotero多语种文档的OCR工作流智能体。
