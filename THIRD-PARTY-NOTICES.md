# Third-party notices

本项目源码、测试和测试素材按 Apache-2.0 授权，详见 `LICENSE`，但下列第三方代码、可选外部组件和角色素材有各自的许可。

## Three.js（MIT）

以下文件来自 Three.js r160，位于 `app/assets/`：

- `three.module.js`
- `jsm/loaders/GLTFLoader.js`
- `jsm/utils/BufferGeometryUtils.js`

Copyright 2010-2023 Three.js Authors

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## npm dependencies

本仓库不提交 `node_modules/`。运行 `npm install` 后，各 npm 包会随包保留自己的 LICENSE/NOTICE 文件。主要运行时依赖包括 Electron、React、pdfjs-dist、rapidocr-node、sherpa-onnx-node（Apache-2.0）及其 Windows 原生包、@napi-rs/canvas 等，具体版本见 `package-lock.json`。以各包自身的许可为准。

其中用于内置节日日历的 `lunar-javascript` 为 MIT：

Copyright (c) 2018 6tail

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## 可选外部组件（本仓库不包含）

以下组件用于本地 OCR、离线语音和本地语音识别，不在本仓库中分发，需要从上游获取并按各自许可使用：

- **RapidOCR / PP-OCRv6 tiny 模型**：Apache-2.0；来源和模型列表见 https://github.com/RapidAI/RapidOCR 与 https://rapidai.github.io/RapidOCRDocs/v3.10.0/model_list/ 。`npm` 依赖 `rapidocr-node` 也是 Apache-2.0。
- **Piper**：MIT，来源 https://github.com/rhasspy/piper 。Windows 发布包见 https://github.com/rhasspy/piper/releases 。
- **eSpeak NG**：GPL-3.0-or-later，来源 https://github.com/espeak-ng/espeak-ng 。Piper 的 Windows 发行包使用的 eSpeak NG 数据和组件遵循该许可。
- **中文语音模型 `zh_CN-huayan-medium`**：来自 https://huggingface.co/rhasspy/piper-voices ，上游标注为 MIT；训练数据权利未在本项目内进一步核实。
- **SenseVoiceSmall 语音识别模型（ONNX int8 转换版）**：来自 FunAudioLLM/SenseVoice（https://github.com/FunAudioLLM/SenseVoice ）的 SenseVoiceSmall 权重，由 sherpa-onnx 转换为 ONNX 格式。模型名称保留为 SenseVoiceSmall；模型权重按 FunASR Model Open Source License Agreement v1.1 使用，版权归阿里巴巴集团（Alibaba Group）等相关权利人所有，条款见 [docs/third-party/FUNASR-MODEL-LICENSE.txt](docs/third-party/FUNASR-MODEL-LICENSE.txt)。

## 角色素材

`skins/INTP/` 中的人物形象、动画、参考素材，`assets/` 中的项目图标，以及 `screenshots/` 中用于 README 展示的界面截图，是项目作者王久灵（GitHub: https://github.com/laugh-it-off）的美术资产。它们不属于 `LICENSE` 中的 Apache-2.0 授权范围，按 CC BY-NC-SA 4.0 授权；授权条件、可灵 AI 来源和平台条款说明见 [LICENSE-ASSETS.md](LICENSE-ASSETS.md)。
