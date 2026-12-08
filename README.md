<div align="center">

# AiMate · AI Video Study Mate

**让 AI 先把课看一遍，你听不懂的地方它随时讲清楚**

粘贴一个 B站 链接，AI 通读全片、整理出带时间戳的学习地图；你按老师的节奏看，卡住的地方随手问，它知道老师此刻在讲什么。

[![Node](https://img.shields.io/badge/node-%3E%3D18-3c873a?logo=node.js&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![No Build](https://img.shields.io/badge/build-none-brightgreen.svg)](#)
[![Local First](https://img.shields.io/badge/data-100%25%20local-orange.svg)](#)
[![Download](https://img.shields.io/badge/download-Windows%20installer-2f6f5e.svg)](../../releases/latest)

[功能](#功能) · [截图](#截图) · [快速开始](#快速开始) · [通用部署](#通用部署) · [工作原理](#工作原理) · [设计思路](#设计思路) · [踩过的坑](#踩过的坑)

</div>

---

## 这是什么

看网课最烦的两件事：**老师讲快了跟不上**，以及**回头找某句话找不到**。

市面上的 AI 总结工具大多是"看完视频给你一篇摘要"，但你真正需要的是**在看的过程中随时能问**——"刚才那个 SDIO_Init 的第二个参数什么意思"、"这里为什么先配时钟再配引脚"。

这个项目就是干这个的：

- 🎬 **本地 / 在线双播放**：本地 H.264 视频可精确 seek；在线用 B站官方播放器，一键切换
- 🗺️ **先备课再看**：AI 通读全片字幕，生成带时间戳的章节、要点、易错点
- 💬 **边看边问**：提问时自动带上"老师此刻在讲什么"，回答贴着当前进度
- 📝 **自动跟随的字幕**：当前句居中高亮、字号可调，点击跳转，永远知道自己在哪
- 🎨 **可视化**：让 AI 画流程图、结构图、对比表（内置 Mermaid）
- 🔒 **数据全在本机**：视频、字幕、笔记都是明文文件，不上传任何服务器
- 🔌 **模型随便换**：DeepSeek / 本地 Ollama / 任何 OpenAI 兼容接口，一键切换
- 📚 **手册库**：导入芯片参考手册 PDF，提问时自动检索相关页，回答带出处
- 🖼️ **截图 / 录音提问**：粘贴课程框图截图或拖入课堂录音，让多模态模型直接看图/听音回答
- 🔐 **B站扫码登录**：登录态只存本机，在线播放可一键下载 1080P 到本地
- 📁 **视频目录可配置**：把大文件指到任意硬盘，删除前二次确认，讲义和笔记始终保留

## 截图

**学习界面** —— 左边视频，右边讲义，下面字幕实时跟随

![学习界面](docs/screenshots/study.png)

**模型切换** —— 云端和本地一键切换，各自记住自己的配置

![模型切换](docs/screenshots/model-switch.png)

**首页**

![首页](docs/screenshots/home.png)

**手册库** —— 把参考手册喂给本地模型，回答自动标注页码

![手册库](docs/screenshots/manuals.png)

**删除已下载视频** —— 课程卡片显示占用空间，点击后二次确认，讲义和笔记保留

![删除视频](docs/screenshots/video-delete.png)

**截图提问** —— 粘贴课程框图，直接问老师画的结构是什么意思

![截图提问](docs/screenshots/attach-chat.png)

## 功能

| 能力 | 说明 |
|---|---|
| 备课流水线 | 解析视频 → 拿字幕 → 下载视频 → 分段生成学习地图，全程 SSE 推送进度 |
| 章节地图 | 15 章左右的层级结构，每章带起止时间、要点、易错点、思考题 |
| 当前进度讲解 | 提问时注入当前章节 + 前后字幕窗口，AI 不会答非所问 |
| 三种提问模式 | 讲解这段 / 举个例子 / 追根究底 |
| 字幕联动 | 视频播放时字幕自动滚动并高亮，点击任意句跳转 |
| 笔记与标记 | 随时记笔记，绑定到具体时间点，可导出整份讲义 |
| 布局可拖拽 | 三处拖拽手柄，视频/讲义/字幕区随你调，双击复位 |
| 视频空间管理 | 课程卡片显示已下载体积，二次确认后删除视频，讲义/字幕/笔记保留 |
| 下载容错 | 视频流保留续传，音频失败单独重试并合并；连续失败自动降到 720/480/360P；可勾选「忽略代理」 |
| 播放模式切换 | 本地 H.264 / B站在线播放器一键切换；在线有登录态续播和空白帧自动恢复 |
| B站扫码登录 | 二维码扫码，Cookie 只写本机；登录后提供「下载 1080P 到本地」 |
| 三种字幕来源 | B站 自带字幕 / 本地语音识别 / 手动粘贴文稿 |
| 字幕显示 | 当前句居中，A− / A+ 实时调整 12–30px；列表字号联动，设置本机保存 |
| 三种模型来源 | DeepSeek 云端 / 本地 Ollama / 自定义接口 |
| 本地模型一键切换 | 顶栏模型菜单展开「本地 Qwen」即可点选任意已装模型；设置弹窗自动拉取 Ollama 模型列表 |
| 本地手册库 | 导入 PDF → 分块 → bge-m3 向量 → 提问时检索相关页，回答带页码出处 |
| 图片 / 音频附件 | 粘贴截图或拖入录音：图片作为视觉输入，音频先转文字再注入问题；用 `gemma4:12b-4k` 效果最佳 |

## 快速开始

### 环境要求

- **Node.js ≥ 18**（用到原生 `fetch` 和 `AbortSignal.timeout`）
- **Python 3.10+**（可选，只有走本地语音识别时才需要）
- **yt-dlp**（可选，用于下载 B站 视频；不下载则只能在线播放）

### 安装

```bash
git clone https://github.com/ICricardo/ai_video_study_mate.git
cd ai_video_study_mate
npm install
npm start
```

打开 <http://localhost:5178>。

Windows 用户也可以直接双击 `start.bat`（会自动装依赖并打开浏览器）。

### 桌面客户端（Windows 10/11 x64，推荐）

1. 打开本仓库 [Releases](../../releases/latest)，下载 `AiMate-Setup-<版本>.exe`。
2. 双击安装，按提示选择安装目录（默认 `%LOCALAPPDATA%\Programs\AiMate`）。
3. 桌面和开始菜单会出现 **AiMate** 快捷方式，双击即可用。

客户端会自己拉起本地服务并打开内嵌窗口，不用先开命令行、不用管 5178 端口。课程、笔记、手册索引和设置放在 `%APPDATA%\AiMate\data\`，**升级或重装都不会丢**。关闭窗口后进系统托盘，右键托盘图标彻底退出。

> 安装包未做代码签名。首次运行 Windows 可能提示「未知发布者」，选择「更多信息 → 仍要运行」即可；源码完全公开，可自行构建核对。

从源码一键安装（适合想改代码或没有 Release 包的电脑）：

```bat
install.bat
```

它会自动 `npm install` → 打包 → 安装到 `%LOCALAPPDATA%\Programs\AiMate` → 建快捷方式并启动。或者手动执行：

```bash
npm install
npm run dist          # 打包 + 安装 + 快捷方式
npm run enable-startup  # 可选：开机自启
npm run disable-startup # 可选：关掉开机自启
```

只想打包成可分发安装包：`npm run build:installer`，产物在 `dist/AiMate-Setup-<版本>.exe`。只想生成目录版：`npm run build:dir`。

> 早期版本用过便携 `AiMate.exe`：每次启动都解压到 `%TEMP%\<随机>`，系统清理临时文件后会把 `public/` 删掉，出现「窗口还在但页面 404」。现在默认走固定目录安装，不建议再用便携版。

### 配置模型

点右上角的模型按钮，三选一：

| 来源 | 需要什么 | 适合谁 |
|---|---|---|
| **DeepSeek** | [platform.deepseek.com](https://platform.deepseek.com) 的 API Key | 默认推荐，中文讲解质量最好，一节课几分钱 |
| **本地 Qwen** | 装 [Ollama](https://ollama.com) 后 `ollama pull qwen2.5:7b-instruct` | 不想花钱、断网可用、数据不出本机 |
| **自定义** | 任何兼容 `/chat/completions` 的服务 | 通义、智谱、Kimi、vLLM、LM Studio 都行 |

每个来源的地址、Key、模型名**分别保存**，切换时互不覆盖。

### 导入第一节课

粘贴 B站 链接（支持 `?p=2` 分P），点「开始备课」。等待期间会依次显示：

```
解析视频信息 → 获取字幕 → 下载视频 → 生成学习地图
```

导入完成后点课程卡片进入学习界面。

## 通用部署

这套方案的目标：**别人拿到仓库或安装包，不需要知道你电脑上的任何路径，就能装好直接用。**

### 三种分发方式

| 方式 | 适合谁 | 操作 |
|---|---|---|
| **Release 安装包** | 绝大多数使用者 | 下载 `AiMate-Setup-<版本>.exe`，双击安装 |
| **源码一键安装** | 想改代码 / 离线构建 | Windows 上双击 `install.bat` |
| **源码运行** | 开发调试 | `npm install && npm start`，浏览器打开 <http://localhost:5178> |

### 新电脑最小清单

1. **Windows 10/11 x64**；安装 Release 包不需要 Node.js。
2. 右上角设置里选模型来源：
   - 云端：填 DeepSeek API Key（推荐，一节课几分钱）；
   - 本地：装 [Ollama](https://ollama.com)，执行 `ollama pull qwen2.5:7b-instruct`，然后在设置里把 Base URL 切成 `http://127.0.0.1:11434/v1`。设置会自动拉取本机模型列表。
3. 可选能力：
   - 想直接拿 B站字幕 / 1080P：设置里「登录 B站」扫码，或填 SESSDATA；
   - 想走本地语音识别：运行 `tools/setup-asr.bat`（Python 3.10–3.12）；
   - 想导入 PDF 手册：`ollama pull bge-m3`。
4. 粘贴 B站链接，点「开始备课」。

### 数据与隐私

| 内容 | 位置 |
|---|---|
| 程序 | `%LOCALAPPDATA%\Programs\AiMate\` |
| 课程 / 字幕 / 笔记 / 手册索引 / 设置 | `%APPDATA%\AiMate\data\` |
| 下载的视频 | 默认跟课程放在一起；也可在设置里改成任意目录 |
| 字幕字号 | 浏览器 `localStorage`，键名 `aimate.subtitleFontSize` |

所有 API Key、B站 Cookie 都只写在本机 `settings.json`；仓库的 `.gitignore` 已排除 `data/`，不会被提交。

### 维护者发版

1. 改完代码，确认 `package.json` 的 `version` 已更新。
2. `git tag v1.1.0 && git push origin v1.1.0`。
3. GitHub Actions 会自动执行 `npm ci` → `npm run build:installer` → 把 `dist/*.exe` 传到该 Tag 的 Release 页。
4. 用户刷新 [Releases](../../releases/latest) 就能下载到新安装包。

完整说明（含环境变量、排错、卸载）见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。

## 工作原理

```mermaid
flowchart TD
    A[粘贴 B站 链接] --> B[解析视频信息<br/>view / wbi player 接口]
    B --> C{字幕从哪来}
    C -->|SESSDATA| D[B站 CC / AI 字幕]
    C -->|本地| E[faster-whisper 转写]
    C -->|手动| F[粘贴文稿]
    D --> G[字幕清洗 + 时间轴对齐]
    E --> G
    F --> G
    G --> H[按语义断点分段]
    H --> I[分段喂给 LLM<br/>生成章节 / 要点 / 易错点]
    B --> J[下载视频<br/>强制 H.264]
    I --> K[合并为学习地图<br/>时间偏移 + 碎章合并]
    J --> L[本地 video 元素播放]
    K --> M[右侧讲义面板]
    L --> N{你提问}
    M --> N
    R[手册库 PDF<br/>bge-m3 本地检索] --> O
    N --> O[注入当前章节 + 字幕窗口 + 手册片段]
    O --> P[LLM 流式回答]
    P --> Q[Markdown + Mermaid 渲染]
```

**关键点：AI 在回答时，看到的不只是你的问题。** 每次提问都会拼装这样的上下文：

```
系统提示：你正在陪学生看一节 STM32 课程…
当前章节：第 3 章 SDIO 初始化函数内部剖析（15:00 - 22:07）
本章要点：…（讲义原文）
当前时刻字幕窗口：14:40 - 15:20 的 12 句原文
学生的问题：这里为什么先开时钟？
```

所以它能答"这里"，而不是泛泛而谈。

## 设计思路

几个不太显然的决定，以及为什么这么做。

### 1. 为什么是 Web 应用，而不是一个 Agent Skill

最初参考了 [video-watch-plus](https://github.com/xinhailaopo/video-watch-plus) 这类"给 agent 用的看视频能力"。但那类方案本质是**一次性运行**：agent 看完、总结完就结束了。

而真实的学习是**持续的交互**——你要看两小时，中间会问二十次。这需要一个常驻的界面、一个能记住上下文的会话、一个能精确 seek 的播放器。所以最终做成了一个本地 Web 应用：前端零构建（原生 HTML/CSS/JS），后端一个 Express。

### 2. 为什么下载视频，而不用 B站 iframe

`player.bilibili.com` 的 iframe 在无头环境和部分嵌入场景下会报「不支持 HTML5」，而且**无法精确 seek 到某一句话**——这正是"字幕点击跳转"和"AI 定位当前进度"的基础。

下载到本地后用原生 `<video>`，`currentTime` 想设哪就设哪，还能做逐句高亮、倍速、截帧。代价是要处理编码问题（见踩坑 ①）。

### 3. 为什么字幕有三条来源

字幕质量直接决定讲义质量。按可靠性排序：

1. **B站 自带字幕**（需要登录态 SESSDATA）—— 零安装、质量最好、覆盖 100%
2. **本地 faster-whisper** —— 不联网，但要装依赖、跑得慢
3. **手动粘贴文稿** —— 永远可用的兜底

代码里做了**覆盖率校验**：字幕覆盖时长低于视频的 50% 就判定不可信并弃用（见踩坑 ②）。宁可回退，也不拿错内容生成讲义。

### 4. 为什么讲义要分段生成再合并

一节课两小时，字幕 2600+ 句，塞不进任何模型的上下文窗口。所以按语义断点切成若干段，每段单独生成章节，再合并。

合并时有两个坑必须处理：

- **时间偏移**：每段返回的时间是相对于该段起点的，合并时要补上段起点偏移，否则所有章节都会塌到 0-1 秒
- **碎章合并**：模型偶尔把一小节切成三段，需要按最短时长阈值合并相邻碎章

### 5. 为什么对话上下文以讲义为准，而不是聊天记录

早期版本把整个聊天历史塞进上下文，结果出现"用户导入新课程，AI 还在回答上一节课的内容"——旧对话污染了新会话。

现在改成：**上下文主体永远是当前课程的讲义和字幕**，聊天历史只保留最近 6 轮且仅作语气参考。同时对话存储的 key 带上了讲义版本号，讲义一更新，旧对话自动失效。

### 6. 为什么竖着拖拽要联动视频宽高

布局是 CSS Grid：左栏宽度、字幕区高度都可以拖。但视频是 16:9 的——如果只把左栏拉宽、高度不变，视频上下就会出现黑边；如果只把字幕区拉高，视频会被压扁。

所以竖拖时按 `左栏宽度 ÷ 视频宽高比` **反算**字幕区高度，让视频区域始终保持比例。拖拽时还做了边界夹取，防止把面板拖没。

### 7. 为什么模型要分 profile 存

切换模型不应该丢掉上一个模型的配置。所以 `settings.json` 里是：

```json
{
  "provider": "deepseek",
  "profiles": {
    "deepseek": { "baseUrl": "...", "apiKey": "sk-...", "model": "deepseek-chat" },
    "ollama":   { "baseUrl": "http://127.0.0.1:11434/v1", "apiKey": "ollama", "model": "qwen2.5:7b-instruct" },
    "custom":   { "baseUrl": "", "apiKey": "", "model": "" }
  }
}
```

顶层的 `baseUrl/apiKey/model` 永远等于当前 provider 的档案，其它模块只读顶层，不用关心多来源的事。

另外做了一个自动降级：**切到本地模型时，生成讲义这类重活仍然走云端**（如果配了 DeepSeek Key）。因为 7B 模型写整章讲义又慢又容易跑偏，但回答单个问题是够用的。

### 8. 为什么手册用检索，而不是微调或直接塞进上下文

STM32 参考手册上千页，直接塞进 8192 的上下文窗口根本放不下；微调则是把知识"背"进权重，贵、慢，还会和老师讲义混在一起，审阅时无法追溯出处。

所以选了 RAG：

1. PDF 按页提取文字 → 切成约 900 字、重叠 120 字的片段
2. 用本地 `bge-m3` 生成 1024 维向量，存在 `data/manuals/`
3. 提问时把问题嵌入，余弦相似度取 Top 5，连同讲义一起注入系统提示
4. 回答里强制标注 `[手册名 p.页码]`，并规定**讲义优先于手册**

这样手册是"外挂"的：换手册只要删掉旧索引重新导入，不影响模型本身；模型说错时也能立刻翻到原页核对。

## 踩过的坑

这些 bug 每一个都让项目停滞过，记下来给后来人。

### ① 视频有声音但黑屏

`yt-dlp` 默认选码率最高的流，B站 720P 给的是 **HEVC/H.265**，而 Chromium 内核不解 HEVC——结果就是只有声音。

修法：format 串强制优先 H.264 `[vcodec^=avc]`，并加 `probeVideo()` 检测已下载视频的编码，非 H.264 自动重下。

### ② AI 总结的内容和视频完全无关

这个最诡异：字幕拿到了 267 句、覆盖 462 秒，但视频有 7621 秒。仔细看内容是**另一支视频的字幕**（校园采访）。

原因：旧的 `/x/player/v2` 接口在某些 cid 下会返回不属于当前视频的字幕数据。

修法：改用 **wbi 签名**的 `/x/player/wbi/v2`（新增 `server/wbi.js`，实现 TAB 置换表 + `md5(w_rid)`），并加覆盖率校验（< 50% 直接弃用）。修复后拿到正确的 2679 句、覆盖 100%。

### ③ 所有章节都塌在 0-1 秒

分段生成讲义后直接合并，忘了每段返回的时间是**相对该段起点**的。补上偏移后正常。

### ④ 提问总是回答上一节课的内容

`localStorage` 里的旧对话被当成了上下文。改成版本化 key（`chat:<courseId>:<outline.generatedAt>`）+ 打开课程时清理旧格式 key。

### ⑤ 字幕面板把整页顶出屏幕

典型的 flex 子项 `min-height: auto` 问题——内容一多就把父容器撑开。补 `min-height: 0` + `overflow: hidden` 解决。

### ⑥ 字幕自动滚动位置总是差一点

用 `offsetTop` 计算滚动位置，但它相对的是整个页面而不是滚动容器。改成 `getBoundingClientRect` 算相对位移。

### ⑦ 自动跟随只生效一次就失效

原本监听 `scroll` 事件 + 700ms 锁来判断"是不是用户手动滚动"，结果程序自己触发的滚动也被当成用户操作，锁死后再也不跟随。

改成只监听 `wheel` / `touchstart`（真正的人类操作信号），并去掉 `behavior: smooth`。

### ⑧ 顶部一行字幕被切掉一半

sticky 的标题栏压住了列表的顶部内边距。改成标题固定、只有列表区域滚动。

## 目录结构

```
ai_video_study_mate/
├── server/
│   ├── index.js        # HTTP 服务、SSE 流式回答、导出、设置接口
│   ├── pipeline.js     # 备课流水线、讲义生成、提问上下文拼装
│   ├── bili.js         # B站 解析、字幕获取、视频下载、编码探测
│   ├── bili-login.js   # B站 扫码登录与 Cookie 持久化
│   ├── wbi.js          # B站 wbi 签名（TAB 置换 + md5）
│   ├── llm.js          # OpenAI 兼容客户端（流式 / 非流式）
│   ├── store.js        # 配置与课程数据的读写、视频路径解析
│   ├── manuals.js      # 手册库：PDF 分块 / bge-m3 向量 / 检索
│   └── py.js           # Python / yt-dlp 环境探测（不写死用户名）
├── public/
│   ├── index.html      # 单页应用
│   ├── app.js          # 全部前端逻辑（零构建）
│   ├── style.css       # 含字幕居中与 --sub-font 字号变量
│   └── vendor/         # 本地 Mermaid，不走 CDN
├── electron/
│   ├── main.js         # 自启本地服务、托盘、目录选择、Cookie 注入
│   └── preload.js      # contextBridge 暴露桌面能力
├── tools/
│   ├── install-app.js  # 复制到固定安装目录 + 快捷方式
│   ├── set-startup.js  # 通用开机自启开关
│   ├── make-shortcut.ps1
│   ├── setup-asr.bat   # 可选 Python 依赖一键安装
│   └── Modelfile.*     # 常用本地模型别名
├── python/
│   └── asr.py          # faster-whisper 转写脚本
├── extension/          # Chrome 新标签页扩展（可选）
├── docs/
│   ├── DEPLOYMENT.md   # 通用部署方案
│   └── screenshots/
├── install.bat         # Windows 源码一键安装
├── start.bat           # 只启动本地服务
└── data/               # 运行时生成，已 gitignore
    ├── <courseId>/     # meta / transcript / outline / notes / video.mp4
    └── manuals/        # meta.json / <id>.json（文本片段 + 向量）
```

数据全部是**明文 JSON**，可以直接打开看、手动改、备份。

## 字幕从哪来

### ① B站 自带字幕（推荐）

浏览器登录 B站 → F12 → Application → Cookies → 复制 `SESSDATA` 的值 → 填到设置里。

零安装、质量最好、速度最快。

### ② 本地语音识别

Windows 上直接双击 `tools/setup-asr.bat`（会自动装 `yt-dlp` 和 `faster-whisper`，并设好国内镜像）；或者手动：

```bash
pip install yt-dlp faster-whisper
```

首次运行会自动下载模型（small 约 500MB）。脚本已默认 `HF_ENDPOINT=https://hf-mirror.com`。

> ⚠️ 已知问题：Python 3.13 上 `ctranslate2` 没有 Windows wheel，装不上。请用 Python 3.10–3.12。如果装了多个 Python，可用环境变量 `AIMATE_PYTHON` 明确指向其中一个，例如 `C:\Python312\python.exe`。

### ③ 手动粘贴

把任意文稿粘进去，按行首时间戳解析（支持 `00:12:34` 和 `12:34` 两种格式）。永远可用的兜底。

## Chrome 新标签页

`extension/` 下是一个 MV3 扩展，把 AiMate 做成新标签页——打开浏览器就是学习界面。

安装：`chrome://extensions` → 开启开发者模式 → 加载已解压的扩展程序 → 选 `extension/` 目录。

> Chrome 137+ 出于安全考虑禁止命令行加载扩展，必须手动装一次。

## 常见问题

**Q：一定要下载视频吗？**
不下载也能用讲义和提问，但没法精确 seek，字幕点击跳转和"当前进度"会失准。建议下载。

**Q：一节课要花多少钱？**
DeepSeek 大约几分钱（讲义生成占大头，提问很便宜）。用本地模型则完全免费。

**Q：本地模型答得比云端差？**
是的。7B 级别的中文长文本理解明显弱于 deepseek-chat。建议日常用云端，断网或想省钱时切本地。

**Q：需要多少显存？**
7B 的 Q4 量化约 5GB，8GB 显存的卡（如 RTX 3070 Ti）刚好够，速度 30~45 tok/s。

**Q：手册库怎么收费？**
不花钱。嵌入模型 `bge-m3` 跑在本地 Ollama，检索和向量都存在本机；生成回答时如果用 DeepSeek 则按正常提问计费，用本地 Qwen 则完全免费。

**Q：什么样的 PDF 能导入？**
文字版 PDF 可以直接导入；扫描版需要先 OCR。寄存器表格在 PDF 转文本时可能错位，回答里的页码是定位线索，关键参数仍建议对照原手册。

**Q：在线播放怎么只有 360P？**
B站第三方嵌入播放器把清晰度锁死了，`requestQuality(80)` 会返回 `Permission denied`。当前做法是：设置里扫码登录 B站，然后在在线信息栏点「下载 1080P 到本地」，之后用本地播放器看高清。

**Q：字幕太小 / 太大怎么办？**
字幕区标题栏有 `A− / 15 / A+`，点击即时生效，范围 12–30px。当前句和下方字幕列表会一起缩放，选择会保存在本机。

**Q：为什么有时问一次没回复，要发第二次？**  
旧版本用 `qwen3.5` 这类思考型本地模型时，思考内容会先占满 token 预算，正文可能是空的。现在本地问答默认关闭思考（`reasoning_effort=none`），回答快且不会空；历史上残留的空回复也会自动丢弃。

**Q：支持别的视频网站吗？**
目前只做了 B站。`yt-dlp` 本身支持很多站点，理论上改 `bili.js` 的解析部分就能扩展，但字幕获取需要各站单独适配。

## Roadmap

- [x] 本地手册库（PDF 分块 + bge-m3 检索 + 引用标注）
- [ ] 支持 YouTube（字幕走 yt-dlp，无需登录）
- [ ] 讲义支持导出 PDF
- [ ] 多课程知识串联（"上节课讲的那个概念"）
- [ ] 语音提问

## 更新记录

### 2026-12-06 · 通用部署版

- **播放器**：新增「本地 / 在线」切换；本地走 H.264，在线用 B站官方 iframe，失败的空白帧会自动重载两次并给出重试入口。
- **B站登录**：应用内扫码登录，Cookie 只存本机；登录后提供「下载 1080P 到本地」，绕开第三方嵌入播放器的清晰度锁定。
- **视频管理**：设置中可指定任意视频存放目录；删除视频改为二次确认，且只删视频、保留讲义与笔记。
- **字幕体验**：当前句居中显示；新增 `A− / A+` 字号控件，范围 12–30px，列表字号联动，选择本机保存。
- **播放健壮性**：`AUDIO_RENDERER_ERROR` 导致黑屏时自动静音恢复画面；`/media` 支持 Range 与失效路径自动修复。
- **冷启动**：设置弹窗自动拉取本机 Ollama 模型列表；顶栏可直接看到具体模型名。
- **通用分发**：移除所有写死的 `C:\Users\14200` 路径；新增 NSIS 安装包、GitHub Actions 自动发版、`install.bat` 与 `tools/setup-asr.bat`。

### 2026-12-06 · v1.1.1 下载容错

- 去掉 `--force-overwrites`，失败后保留已下好的 H.264 视频流，重跑可续传。
- 音频流失败时单独重试音频，再用 ffmpeg 合并，不再重下上百 MB 的画面。
- 连续失败自动按 1080 → 720 → 480 → 360P 降级。
- 备课选项新增「忽略代理」，勾选后清除 `HTTP(S)_PROXY` 等变量直连 CDN，选择会记住。

### 2026-12-08 · v1.1.3 讲义交互拆分

- 讲义章节的标题区只负责展开/收起，不再顺带跳转视频。
- 右侧时间戳改为独立按钮，只有点它才会把视频跳到对应时间点，并带悬停高亮。

### 2026-12-07 · v1.1.2 问答健壮性

- 本地 Ollama 思考型模型问答默认关闭思考，避免思考吃满 token 后正文为空（表现为「问一次没回复，再问一次才有」）。
- 模型确实没返回正文时明确报错，不再保存一条只有「参考手册」的空回复。
- 加载和发送历史时自动清理空回复，避免污染后续上下文。

## License

[MIT](LICENSE) © 2026 ICricardo

## 致谢

- [video-watch-plus](https://github.com/xinhailaopo/video-watch-plus) —— 最初的点子来源
- [yt-dlp](https://github.com/yt-dlp/yt-dlp)、[faster-whisper](https://github.com/SYSTRAN/faster-whisper)、[Mermaid](https://mermaid.js.org/)
