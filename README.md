# RLOF — Reinforcement Learning from Oshi Feedback

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](./LICENSE)
![LearnHarness v0.9.0+](https://img.shields.io/badge/LearnHarness-v0.9.0%2B-6366f1?style=flat-square)
![Engine: Mochi2D WebGL2](https://img.shields.io/badge/Engine-Mochi2D%20WebGL2-10b981?style=flat-square)
![Zero Live2D SDK](https://img.shields.io/badge/Live2D%20SDK-Zero%20Required-f59e0b?style=flat-square)
![i18n: 简体中文 | English](https://img.shields.io/badge/i18n-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87%20%7C%20English-ec4899?style=flat-square)

> **基于自推反馈的强化学习** · 把你喜欢的 Live2D 角色请进 **LearnHarness** 陪你一起学！装好即用，中英双语自动切换。
>
> Bring your favorite Live2D character into **LearnHarness** as your study buddy! Ready out of the box with auto Chinese/English UI.

**[简体中文](#简体中文)** · **[English](#english)**

---

## 🎬 效果预览 / Preview

### 眼神跟随鼠标 / Gaze Tracking

![Gaze Tracking / 眼神跟随鼠标](./gaze.gif)

### 界面与正文情绪插图 / UI & Inline Mood Cut-ins

![UI & Inline Mood Preview / 界面预览](./preview.png)

> **演示模型署名 / Demo Model Credits** *(本仓库**不包含**任何模型文件，仅作效果展示 / Model files are **NOT** included in this repository)*
> - **模型名称 / Model**: DeepSeek-chan（大肥鱼）
> - **原画及拆分 / Illustration & Parts**: 神宫凉子 (Bilibili: 神宫凉子)
> - **Live2D 建模 / Live2D Rigging**: 霓虹猫_NeonNeko
> - **模型来源 / Source**: 神宫凉子免费配布模型（请前往原作者主页获取，并遵循原作者《使用须知》 / Please obtain from the original creator and follow their Terms of Use）

---

<a id="简体中文"></a>

## 🇨🇳 简体中文

学着学着容易走神？那就让你的自推坐在屏幕旁边盯着你学！**RLOF** 是一个面向 LearnHarness（`v0.9.0+`）的轻量 Live2D 伴学插件，不需要另外找官方 SDK，装上就能直接导入自己的模型玩起来。

### ✨ 有哪些好玩的地方

- **随便导入你自己的 Live2D 模型**：在设置里点一下就能导入 ZIP，或者直接把模型丢进文件夹。常见的 Cubism 3 / 4 / 5 模型都能跑——就算你的皮套只有表情、没带动作文件，插件也会自动补上自然的歪头、点头小动作，不会变成木头人。
- **会跟着学习节奏动起来**：除了眼神追着鼠标转、说话时张嘴对口型、戳她会有小回应之外，你答对连击、踩坑翻车、学太久该休息、或者 AI 老师主动切换情绪时，她都会触发对应的表情和动作，还会冒出小气泡鼓励（或吐槽）你。所有情绪对应的动作/表情都能在设置里随便改。
- **正文里也能插入情绪立绘和重点卡片**：讲到关键转折、容易踩坑的地方或本课要点时，对话正文里会自动穿插一张角色对应表情的大立绘或小卡片，看课更有轻小说 / Galgame 那味儿（也可以自己放喜欢的头像图片替换）。
- **桌宠 / 侧边栏随时切换**：默认是右下角无边框透明挂件，透明区域可以直接点穿不挡操作，四角随便拉大拉小，还能一键切换全身 / 半身 / 胸像；嫌占地方就一键收进右侧面板或暂时隐藏。
- **换模型自动换性格**：每个模型可以单独写一套人设提示词和气泡话风（内置「默认 / 元气 / 严师 / 后训练玩梗风」4 套现成文案，也可以自己随便改），切换角色时语气跟着一起变。还顺手加了柔和护眼亮度和底部小阴影，深浅色主题下都不违和。

### 📦 怎么安装

#### 方式一：直接用打包好的 Release（最省事）
1. 在右侧 **Releases** 下载 `live2d-companion-v1.1.0.zip`。
2. 解压到 LearnHarness 插件目录，注意保留 `dist/` 这一层文件夹：
   ```text
   %APPDATA%\LearnHarness\data\plugins\live2d-companion\dist\
   ├── manifest.json
   ├── main.js
   ├── backend.cjs
   └── styles.css
   ```
3. 打开 LearnHarness → **设置 → 社区插件**，刷新并打开 **RLOF · Live2D Companion**。
4. 点进插件设置页，点击 **「导入模型 ZIP」** 或 **「打开模型文件夹」** 放入你自己的模型就能看到角色啦！（本仓库不含任何第三方角色模型）

#### 方式二：自己从源码打包
1. 把 LearnHarness 插件 SDK 类型放到项目根目录的 `.sdk/`（可从 LearnHarness 客户端「设置 → 社区插件」导出，或从安装目录的 `plugin-authoring/types` 复制）。
2. 运行：
   ```powershell
   npm install
   npm test
   npm run pack
   ```
   打包好的安装压缩包会生成在 `release/` 目录。

### 📄 开源协议与说明

- 本插件代码及内置的 Mochi2D 渲染引擎全部采用 **MIT License**（详见 [LICENSE](./LICENSE) 与 [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)）。
- 仓库里没有任何 Live2D 官方 SDK 文件，也不附带任何第三方版权模型；上方演示图中的角色版权归原作者（神宫凉子 / 霓虹猫_NeonNeko）所有。

---

<a id="english"></a>

## 🌐 English

Keep zoning out while studying? Invite your oshi to sit right next to your lessons and cheer you on! **RLOF** is a lightweight Live2D companion plugin for LearnHarness (`v0.9.0+`) — no external SDK downloads, just install and drop in your own model.

### ✨ Highlights

- **Bring Your Own Live2D Models**: Import a `.zip` right from Settings or drop folders into the models directory. Works with standard Cubism 3 / 4 / 5 models — and even if a VTube Studio model has expressions only and zero motion files, RLOF adds gentle nods, tilts, and reactions so they still feel alive.
- **Flexible Reactions & Triggers**: Your companion follows your cursor, animates mouth movement while the tutor responds, reacts when poked, and automatically triggers matching motions, expressions, and speech bubbles on streaks, overconfident misses, focus breaks, or AI mood cues. Every mood-to-motion/expression mapping is customizable in Settings.
- **Inline Mood Cut-ins & Highlight Cards**: At plot twists, tricky traps, or key takeaways, lessons can include an expressive character portrait or a compact takeaway card right inside the chat flow — giving study sessions a visual-novel rhythm (custom avatar overrides supported too).
- **Floating Pet or Docked Side Panel**: Keep your companion as a frameless click-through floating pet (resize from any corner, switch between full / half / bust framing), dock them neatly into the right side panel, or hide them anytime.
- **Per-Model Persona & Bubble Vibes**: Save a separate persona prompt and bubble tone for each model (comes with 4 ready-to-use presets, all editable), plus adjustable ambient brightness and a soft drop shadow for dark and light themes.

### 📦 Installation

#### Option 1: Prebuilt Release ZIP (Easiest)
1. Download `live2d-companion-v1.1.0.zip` from **Releases**.
2. Extract it into your LearnHarness plugins folder, keeping the `dist/` folder:
   ```text
   <LearnHarness data dir>/plugins/live2d-companion/dist/
   ├── manifest.json
   ├── main.js
   ├── backend.cjs
   └── styles.css
   ```
   *(On Windows, `<LearnHarness data dir>` is usually `%APPDATA%\LearnHarness\data`.)*
3. Open LearnHarness → **Settings → Community plugins**, refresh, and enable **RLOF · Live2D Companion**.
4. Open the plugin settings and click **Import Model ZIP** or **Open Models Folder** to add your own Live2D model (no models are bundled in this repo).

#### Option 2: Build from Source
1. Place LearnHarness plugin SDK types in `.sdk/` (exported from LearnHarness or copied from `plugin-authoring/types`).
2. Run:
   ```bash
   npm install
   npm test
   npm run pack
   ```

### 📄 License & Credits

- Original plugin code and the bundled Mochi2D renderer are both licensed under the **MIT License** (see [LICENSE](./LICENSE) and [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)).
- This repository contains **no Live2D Inc. SDK files** and **no third-party Live2D character models**. All rights to the demo character shown above belong to the original creators (神宫凉子 / 霓虹猫_NeonNeko).
