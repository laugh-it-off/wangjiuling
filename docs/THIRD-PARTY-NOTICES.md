# 第三方组件、模型与素材许可

本文件列出当前安装包/便携包随附的第三方组件、模型和素材。各内容的权利归原作者或权利人所有，本文件不替代各自的许可文本。

项目自有源代码和测试按 Apache-2.0 授权；自有角色形象与图标按 CC BY-NC-SA 4.0 授权，详见 `LICENSE.md`。

## 应用框架和 npm 依赖

以下主要依赖随安装包分发；每个 npm 包自带的 LICENSE/NOTICE 文件保留在打包后的 `node_modules` 中。传递依赖同样保留各自许可文件。

| 组件 | 版本 | 许可 | 来源 |
|---|---:|---|---|
| Electron | 45.6.1 | MIT | https://github.com/electron/electron |
| @joplin/turndown-plugin-gfm | 1.0.71 | MIT | https://github.com/joplin/turndown-plugin-gfm |
| @napi-rs/canvas | 1.2.1 | MIT | https://github.com/Brooooooklyn/canvas |
| adm-zip | 0.6.1 | MIT | https://github.com/cthackers/adm-zip |
| exceljs | 4.4.0 | MIT | https://github.com/exceljs/exceljs |
| mammoth | 1.13.1 | BSD-2-Clause | https://github.com/mwilliamson/mammoth.js |
| msedge-tts | 2.1.1 | MIT | https://github.com/rany2/edge-tts |
| pdfjs-dist | 6.5.438 | Apache-2.0 | https://github.com/mozilla/pdf.js |
| rapidocr-node | 0.3.4 | Apache-2.0 | https://github.com/OSpoon/RapidOCRNode |
| react / react-dom | 18.3.1 | MIT | https://github.com/facebook/react |
| sherpa-onnx-node / sherpa-onnx-win-x64 | 2.0.4 | Apache-2.0 | https://github.com/k2-fsa/sherpa-onnx |
| turndown | 7.2.5 | MIT | https://github.com/mixmark-io/turndown |
| yaml | 2.9.1 | ISC | https://github.com/eemeli/yaml |
| onnxruntime-node / onnxruntime-common | 1.30.0 | MIT | https://github.com/microsoft/onnxruntime |
| lunar-javascript | 1.8.3 | MIT | https://github.com/6tail/lunar-javascript |

Electron 发行版自带 Chromium、Node.js 及其他第三方组件的许可文件；安装包中的 Electron 资源目录会保留这些文件。

## 本地 OCR

- `rapidocr-node` 0.3.4，Apache-2.0，来源 https://github.com/OSpoon/RapidOCRNode ；
- 随包分发的 PP-OCRv6 tiny 检测/识别模型和识别字典来自 RapidOCR v3.10.0 的 ModelScope 资源，按 Apache-2.0 分发；模型权利归原始权利人及 PaddleOCR 相关权利方所有；
- `hands/ocr-models/` 中保留了 `MODEL-LICENSES.md` 与 `NOTICE.md`，说明了模型、字典和测试资源的来源及权利归属。

## 本地语音

- **sherpa-onnx / sherpa-onnx-node 2.0.4（Windows x64 原生包）**：Apache-2.0，来源 https://github.com/k2-fsa/sherpa-onnx 。许可文本见 `third-party/APACHE-2.0.txt`。
- **SenseVoiceSmall 语音识别模型（ONNX int8 转换版）**：来自 FunAudioLLM/SenseVoice（https://github.com/FunAudioLLM/SenseVoice ）的 SenseVoiceSmall 权重，由 sherpa-onnx 项目转换为 ONNX 格式（https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17 ）。模型名称保留为 SenseVoiceSmall；模型权重按 FunASR Model Open Source License Agreement v1.1 使用，版权归阿里巴巴集团（Alibaba Group）等相关权利人所有，具体条款见 `third-party/FUNASR-MODEL-LICENSE.txt`。模型在本机运行；语音输入时原始音频不上传。
- **Piper 1.2.0**：来自 https://github.com/rhasspy/piper ，MIT 许可，Copyright (c) 2022 Michael Hansen。许可文本见 `third-party/PIPER-LICENSE.txt`。
- **eSpeak NG**：Piper 的语音合成运行时使用 eSpeak NG 数据及其随包组件；eSpeak NG 以 GPL-3.0-or-later 发布，来源 https://github.com/espeak-ng/espeak-ng 。许可文本见 `third-party/GPL-3.0.txt`。本安装包附带的 eSpeak NG 仅作为 Piper 运行所需的本地组件随附。
- **中文语音模型 `zh_CN-huayan-medium`**：来自 https://huggingface.co/rhasspy/piper-voices ，上游仓库标注的许可为 MIT；该语音的训练数据来源为 HuaYan TTS（https://github.com/PlayVoice/HuaYan_TTS），训练数据的授权情况未在本项目内进一步核实。用于商业发布前应向语音权利方确认。

## 角色形象与视觉素材

### 当前安装包/便携包随附：王久灵（INTP 形象）

- `skins/INTP/` 中的形象、表情动画由本项目作者使用可灵（Kling AI）自行设计制作，版权归王久灵（GitHub: https://github.com/laugh-it-off）所有，按 CC BY-NC-SA 4.0 授权；当前安装包/便携包仅随附这一套形象，显示名为“王久灵”。
- `assets/` 中的应用图标和项目图标基于同一 INTP（王久灵）形象设计制作，同样按 CC BY-NC-SA 4.0 授权。
- CC BY-NC-SA 4.0 允许非商业性的使用、复制、改编和再分发；再分发或改编时须保留署名、注明是否修改，并以相同方式共享；商业使用需另行取得作者许可。许可摘要见 https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans ，法律文本见 https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode 。
- 这些素材使用可灵 AI 生成；可灵用户协议和适用法规还涉及 Kling AI 来源标识、AI 生成内容标识、平台保留使用许可及限制将输出用于训练其他 AI 等内容。再使用时应自行遵守可灵 AI 当前条款及适用的 AI 生成内容标识规定，不得删除、篡改依法添加的标识。

## 许可文本

- 项目自有源码和测试：Apache-2.0，完整文本见源代码仓库根目录的 `LICENSE` 文件或发布包的 `docs/third-party/APACHE-2.0.txt`。
- 王久灵（INTP）角色素材和项目图标：CC BY-NC-SA 4.0，详见上面的说明和 https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode 。
- `third-party/PIPER-LICENSE.txt`：Piper 的 MIT 许可文本。
- `third-party/DSH-PET-LICENSE.txt`：dsh-pet 的 MIT 许可文本。
- `third-party/GPL-3.0.txt`：GNU GPL v3 文本（eSpeak NG 使用 GPL-3.0-or-later）。
- `third-party/APACHE-2.0.txt`：Apache License 2.0 文本（RapidOCR 及其相关依赖）。
- `third-party/FUNASR-MODEL-LICENSE.txt`：FunASR Model Open Source License Agreement v1.1（SenseVoiceSmall 模型权重）。
- `third-party/LUNAR-JAVASCRIPT-LICENSE.txt`：lunar-javascript 的 MIT 许可文本（内置农历节日日期计算）。

CC BY-NC-SA 4.0 全文见 https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode.zh-hans ，许可摘要见 https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans 。
