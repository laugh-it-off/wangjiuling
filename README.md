# wangjiuling

王久灵（wangjiuling）是面向 Windows 的桌面桌宠与本地控制台项目。本仓库包含源代码、测试、构建脚本、应用内文档，以及王久灵（INTP）的运行时形象、参考素材、界面截图和项目图标。

## 认识王久灵

<p align="center">
  <img src="skins/INTP/reference/intp_front_upright_1.png" alt="王久灵（INTP）桌面形象" width="240" />
</p>

王久灵是一个 **INTP 人格**的桌面桌宠：偏爱逻辑、好奇心和独立空间，安静、慢热，喜欢把事物拆开看原理；遇到感兴趣的问题会突然说很多。她理性、独立，有点懒散和容易走神，不擅长热情寒暄，但会把你的问题当回事，关心通常藏在提醒和具体建议里。说话直接、克制，偶尔带一点冷幽默；不会把 MBTI 当作优越感，也不是每句话都在分析或科普。

她可以安静地陪你工作、写代码、打游戏或发呆，也可以和你聊天、记住你的偏好和约定、整理知识，并在授权范围内帮你操作电脑。控制台里的聊天记录、记忆、知识库、模型、权限、作息和语音都可以自己管理。

<p align="center">
  <img src="screenshots/console-home.png" alt="王久灵控制台首页" width="720" />
</p>

## 当前进度

当前版本为 0.2.0 早期开发版；GitHub 仓库已开源，v0.1.0 为 GitHub 预发布版：[GitHub 仓库](https://github.com/laugh-it-off/wangjiuling) · [Release v0.1.0](https://github.com/laugh-it-off/wangjiuling/releases/tag/v0.1.0)。

- 已完成 P0–P4.5、阶段 1、2A/2B、3A/3B、4A 视觉模式与收尾、基础 Windows 打包、GitHub 开源发布，以及 P5 半双工语音。
- 已具备桌面宠物、本地控制台、受控聊天/任务 Agent、权限确认、记忆/人设/知识库、本地 OCR、语音朗读、本地语音输入与准实时转写、语音消息、视觉模式、受控电脑操作和运行记录等能力。
- 下一阶段：长任务首版。

## 环境

- Windows 11 x64
- Node.js 24 或更高版本、npm
- Windows PowerShell 和 .NET Framework 4.x（构建 `hands/` helper）
- 安装依赖及首次下载可选本地模型时需要联网

## 快速开始

```powershell
npm install
npm run dev
```

`npm run dev` 会检查并按需下载本地 OCR/Piper 模型，再构建后端、控制台和 `hands/` helper，最后启动 Electron。模型下载失败不阻止启动，只影响本地 OCR、离线 Piper 和语音输入；也可以提前执行 `npm run setup:models`，或设置 `WANGJIULING_SKIP_MODELS=1` 跳过自动下载。首次运行会生成被忽略的 `data/`。

打包：`npm run pack:win`。产物在 `release/`，只保留安装版 exe、便携版目录和便携版 zip；首次打包前先运行一次 `npm run dev`。`skins/INTP/` 下 `webm/` 为运行时动画，`reference/` 为参考素材；安装包和便携版只包含 `skin.json` 与 `webm/`。

验证：先 `npm run build`，再运行 `npm test` 和 `npm run console:test`；缺少可选模型时少数测试会跳过。测试文件统一放在 `tests/`（控制台测试在 `tests/console/`），安装包不包含测试。

## 文档

应用内文档见 [docs/README.md](docs/README.md)，包括许可、隐私、升级与回滚和第三方说明。模型及第三方组件来源见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

## 本仓库不包含

- 运行数据、聊天记录、记忆、日志、模型配置和密钥；
- `node_modules/`、Node/Electron 运行时、构建产物、安装包和便携版；
- 本地 OCR/Piper/SenseVoice 模型和可执行文件（可由 `npm run setup:models` 获取）；
- 王久灵形象设计使用的源视频；
- 内部工作区文档和记忆。

## 许可与素材

- 源码、测试和测试素材按 [Apache License 2.0](LICENSE) 授权。
- `app/assets/` 中的 Three.js 文件按 MIT 许可，详见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
- `skins/INTP/` 中的人物形象、动画、参考素材，以及 `assets/` 中的项目图标，按 [CC BY-NC-SA 4.0](LICENSE-ASSETS.md) 授权，不包含在 Apache-2.0 授权中；素材由可灵 AI 生成，再使用时还应遵守可灵 AI 的适用条款和 AI 生成内容标识规定，详见 [LICENSE-ASSETS.md](LICENSE-ASSETS.md)。
- `screenshots/` 中用于 README 展示的界面截图，以及 README 中展示的王久灵形象，同样按 [CC BY-NC-SA 4.0](LICENSE-ASSETS.md) 授权，不包含在 Apache-2.0 授权中。
- 应用内许可与隐私说明见 [docs/LICENSE.md](docs/LICENSE.md) 和 [docs/PRIVACY.md](docs/PRIVACY.md)。

作者：[laugh-it-off](https://github.com/laugh-it-off)

Copyright © 2026 王久灵
