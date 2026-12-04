<div align="center">

# AiMate · AI Video Study Mate

**让 AI 先把课看一遍，你听不懂的地方它随时讲清楚**

粘贴一个 B站 链接，AI 通读全片、整理出带时间戳的学习地图；你按老师的节奏看，卡住的地方随手问，它知道老师此刻在讲什么。

[![Node](https://img.shields.io/badge/node-%3E%3D18-3c873a?logo=node.js&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![No Build](https://img.shields.io/badge/build-none-brightgreen.svg)](#)
[![Local First](https://img.shields.io/badge/data-100%25%20local-orange.svg)](#)

[功能](#功能) · [截图](#截图) · [快速开始](#快速开始) · [工作原理](#工作原理) · [设计思路](#设计思路) · [踩过的坑](#踩过的坑)

</div>

---

## 这是什么

看网课最烦的两件事：**老师讲快了跟不上**，以及**回头找某句话找不到**。

市面上的 AI 总结工具大多是"看完视频给你一篇摘要"，但你真正需要的是**在看的过程中随时能问**——"刚才那个 SDIO_Init 的第二个参数什么意思"、"这里为什么先配时钟再配引脚"。

这个项目就是干这个的：

- 🎬 **本地播放**，进度条精确到秒，不依赖 B站 播放器
- 🗺️ **先备课再看**：AI 通读全片字幕，生成带时间戳的章节、要点、易错点
- 💬 **边看边问**：提问时自动带上"老师此刻在讲什么"，回答贴着当前进度
- 📝 **自动跟随的字幕**：当前句高亮，点击跳转，永远知道自己在哪
- 🎨 **可视化**：让 AI 画流程图、结构图、对比表（内置 Mermaid）
- 🔒 **数据全在本机**：视频、字幕、笔记都是明文文件，不上传任何服务器
- 🔌 **模型随便换**：DeepSeek / 本地 Ollama / 任何 OpenAI 兼容接口，一键切换
- 📚 **手册库**：导入芯片参考手册 PDF，提问时自动检索相关页，回答带出处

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
| 视频空间管理 | 课程卡片显示已下载体积，一键删除视频并保留讲义/字幕/笔记 |
| 三种字幕来源 | B站 自带字幕 / 本地语音识别 / 手动粘贴文稿 |
| 三种模型来源 | DeepSeek 云端 / 本地 Ollama / 自定义接口 |
| 本地手册库 | 导入 PDF → 分块 → bge-m3 向量 → 提问时检索相关页，回答带页码出处 |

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

### 桌面客户端（Windows）

发布页提供单文件 `AiMate.exe`，双击即用：它会自己拉起本地服务并打开内嵌窗口，不用先开命令行、不用管 5178 端口。课程、笔记、手册索引和设置放在 `%APPDATA%\AiMate\data\`，升级 exe 不会丢。

自己打包：

```bash
npm install
npm run dist
```

产物在 `dist/AiMate.exe`。关闭窗口后进系统托盘，右键托盘图标可以彻底退出。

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
│   ├── index.js        # HTTP 服务、SSE 流式回答、导出
│   ├── pipeline.js     # 备课流水线、讲义生成、提问上下文拼装
│   ├── bili.js         # B站 解析、字幕获取、视频下载、编码探测
│   ├── wbi.js          # B站 wbi 签名（TAB 置换 + md5）
│   ├── llm.js          # OpenAI 兼容客户端（流式 / 非流式）
│   ├── store.js        # 配置与课程数据的读写
│   ├── manuals.js      # 手册库：PDF 分块 / bge-m3 向量 / 检索
│   └── py.js           # Python / yt-dlp 环境探测
├── public/
│   ├── index.html      # 单页应用
│   ├── app.js          # 全部前端逻辑（零构建）
│   ├── style.css
│   └── vendor/         # 本地 Mermaid，不走 CDN
├── python/
│   └── asr.py          # faster-whisper 转写脚本
├── extension/          # Chrome 新标签页扩展（可选）
├── docs/screenshots/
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

```bash
pip install faster-whisper
```

首次运行会自动下载模型（small 约 500MB）。国内建议加环境变量 `HF_ENDPOINT=https://hf-mirror.com`。

> ⚠️ 已知问题：Python 3.13 上 `ctranslate2` 没有 Windows wheel，装不上。请用 Python 3.10-3.12。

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

**Q：支持别的视频网站吗？**
目前只做了 B站。`yt-dlp` 本身支持很多站点，理论上改 `bili.js` 的解析部分就能扩展，但字幕获取需要各站单独适配。

## Roadmap

- [x] 本地手册库（PDF 分块 + bge-m3 检索 + 引用标注）
- [ ] 支持 YouTube（字幕走 yt-dlp，无需登录）
- [ ] 讲义支持导出 PDF
- [ ] 多课程知识串联（"上节课讲的那个概念"）
- [ ] 语音提问

## License

[MIT](LICENSE) © 2026 ICricardo

## 致谢

- [video-watch-plus](https://github.com/xinhailaopo/video-watch-plus) —— 最初的点子来源
- [yt-dlp](https://github.com/yt-dlp/yt-dlp)、[faster-whisper](https://github.com/SYSTRAN/faster-whisper)、[Mermaid](https://mermaid.js.org/)
