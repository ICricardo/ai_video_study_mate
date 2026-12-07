# AiMate 通用部署方案

> 让任何人拿到这个仓库（或 Release 安装包）后，都能在自己的 Windows 电脑上安装并直接使用。
> 本文同时是维护者的发版手册。

---

## 1. 设计目标

| 目标 | 做法 |
|---|---|
| 不依赖开发者的本机路径 | 所有路径来自环境变量 / 系统 API；仓库中不含任何 `C:\Users\<人名>` |
| 安装即用 | Release 提供 NSIS 安装包；源码提供 `install.bat` 一键构建安装 |
| 升级不丢数据 | 程序与数据分离：程序在 `%LOCALAPPDATA%`，数据在 `%APPDATA%` |
| 隐私可控 | API Key、B站 Cookie、课程、视频全部只存本机；`.gitignore` 排除 `data/` |
| 可离线 | 模型可选本地 Ollama；前端零构建，Mermaid 本地内置 |

---

## 2. 分发方式

### 2.1 使用者：下载安装包（推荐）

1. 打开 <https://github.com/ICricardo/ai_video_study_mate/releases/latest>
2. 下载 `AiMate-Setup-<版本>.exe`
3. 双击安装，可改安装目录；默认 `%LOCALAPPDATA%\Programs\AiMate`
4. 桌面 / 开始菜单出现 **AiMate**，双击启动

客户端自己拉起 Node 服务并打开内嵌窗口，用户不用装 Node.js（除非要本地语音识别）。

> 未签名提示：首次运行可能弹 SmartScreen「未知发布者」。选择「更多信息 → 仍要运行」。仓库源码公开，可自行构建核对。

### 2.2 使用者：源码一键安装

需要 Node.js 18+。在仓库根目录双击：

```bat
install.bat
```

流程：`npm install` → `npm run build:dir` → `npm run install:app` → 创建快捷方式 → 启动。

手动等价命令：

```bash
npm install
npm run dist
```

### 2.3 开发者：只跑服务

```bash
npm install
npm start
# 打开 http://localhost:5178
```

或双击 `start.bat`。

---

## 3. 新电脑首次配置清单

| 步骤 | 必选 | 说明 |
|---|---|---|
| 选模型来源 | ✅ | 云端填 DeepSeek Key；或装 Ollama 后 `ollama pull qwen2.5:7b-instruct` 并在设置里切 Base URL |
| 登录 B站 | 可选 | 设置 → 登录 B站 扫码。能拿官方字幕；在线页提供「下载 1080P 到本地」 |
| 视频目录 | 可选 | 设置 → 视频存放位置，指向大容量硬盘；只影响之后下载的视频 |
| 本地语音识别 | 可选 | 双击 `tools/setup-asr.bat`（Python 3.10–3.12）；也可手动填 SESSDATA 跳过 |
| 手册库 | 可选 | `ollama pull bge-m3`，然后在应用里导入文字版 PDF |
| 开机自启 | 可选 | `npm run enable-startup`；关闭用 `npm run disable-startup` |

---

## 4. 数据与路径

| 内容 | 位置 | 备注 |
|---|---|---|
| 程序文件 | `%LOCALAPPDATA%\Programs\AiMate\` | 安装器每次覆盖，勿放个人数据 |
| 课程数据 | `%APPDATA%\AiMate\data\<课程ID>\` | meta / transcript / outline / notes |
| 手册索引 | `%APPDATA%\AiMate\data\manuals\` | 文本片段 + 向量 |
| 设置 | `%APPDATA%\AiMate\data\settings.json` | 含 API Key / Cookie，**绝不提交仓库** |
| 视频 | 默认 `%APPDATA%\AiMate\data\<课程ID>\video.mp4`，可在设置里改 | 删除视频不会删讲义 |
| 字幕字号 | `localStorage['aimate.subtitleFontSize']` | 12–30px，默认 15 |

迁移 / 备份：复制整个 `%APPDATA%\AiMate\data\` 即可。

---

## 5. 环境变量

| 变量 | 用途 | 示例 |
|---|---|---|
| `AIMATE_DATA_DIR` | 把数据目录指到别处 | `D:\AiMateData` |
| `AIMATE_EXE` | 覆盖开机自启指向的 exe 路径 | `D:\Programs\AiMate\AiMate.exe` |
| `AIMATE_AUTOSTART` | 安装时设为 `1` 则自动启用开机自启 | `1` |
| `AIMATE_PYTHON` | 明确指定 Python 解释器 | `C:\Python312\python.exe` |
| `STUDYMATE_PYTHON` | 旧版兼容名 | 同上 |
| `STUDYMATE_PY_DIR` | 覆盖 `python/` 脚本目录 | 一般不用 |
| `PORT` / `AIMATE_PORT` | 本地服务端口 | 默认 `5178` |
| `ELECTRON_MIRROR` | 国内构建时加速下载 Electron | npmmirror |

所有变量都有默认值，**不设置也能装能用**。

---

## 6. 维护者发版流程

1. 本地确认改动：
   ```bash
   npm ci
   node --check public/app.js
   npm run build:installer
   ```
2. 更新 `package.json` 里的 `version`。
3. 打 tag 并推送：
   ```bash
   git tag v1.1.0
   git push origin v1.1.0
   ```
4. `.github/workflows/release.yml` 会自动：
   - `npm ci`
   - `npm run build:installer`（NSIS x64）
   - 把 `dist/*.exe` 上传到该 Tag 的 Release
5. 在 Release 页面补充中文更新说明，确认安装包可下载。

也可以手动触发：GitHub 仓库 → Actions → **Build Windows installer** → Run workflow。

---

## 7. 2026-12-06 改动归纳

- **播放器**：本地 / 在线一键切换；在线 iframe 加 nonce 与空白帧守卫，最多自动重载两次；音频渲染失败时自动静音恢复画面。
- **B站能力**：应用内扫码登录，Cookie 写本机并注入播放器域；在线页提供 1080P 本地下载（yt-dlp 用 `cookies.txt`）。
- **视频管理**：设置中可选视频根目录；删除视频二次确认，只删文件保留讲义 / 字幕 / 笔记；`/media` 支持 Range 与失效路径修复。
- **字幕**：当前句居中；`A− / A+` 调整 12–30px，列表字号联动，本机保存。
- **模型体验**：设置自动拉取 Ollama 模型列表，顶栏显示具体模型名。
- **通用化**：移除全部硬编码用户目录；Python 探测改为环境变量 + 系统目录；新增 NSIS 安装包、GitHub Actions、`install.bat`、`setup-asr.bat`、开机自启开关。
- **v1.1.1 下载容错**：保留已下好的视频流续传；音频失败单独重试并合并；连续失败自动降到 720/480/360P；新增「忽略代理」开关。

---

## 8. 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| 窗口在但页面 404 | 用了旧的便携版，`%TEMP%` 被清理 | 卸载后装 NSIS 版 |
| 在线播放器黑屏 | iframe 导航缓存 / 网络抖动 | 等待自动重载；或用播放模式切到本地 |
| 在线只有 360P | B站锁第三方嵌入清晰度 | 扫码登录后点「下载 1080P 到本地」 |
| 视频有声音没画面 | B站 720P 给的是 HEVC | 重新下载，流水线强制 H.264 |
| 下载报 `WinError 10061`（积极拒绝） | 代理端口错误 / CDN 临时拒绝 | 勾选备课选项里的「忽略代理」；仍失败会自动降画质 |
| 问一次没回复、再问才有 | 思考型本地模型把 token 预算耗在 reasoning，正文为空 | 升级到 v1.1.2+：本地问答自动关闭思考；或改用非思考模型 |
| 服务没起来 | Node 缺失或端口被占用 | 装 Node 18+；设 `PORT=5179` 后重启 |
| 语音识别不可用 | Python 3.13 无 `ctranslate2` wheel | 用 `tools/setup-asr.bat` + Python 3.10–3.12 |
| 手册检索为空 | 没拉 `bge-m3` 或 PDF 是扫描版 | `ollama pull bge-m3`；扫描版先 OCR |
| 升级后设置丢了 | 数据在 `%APPDATA%`，不在安装目录 | 检查是否误删了 `%APPDATA%\AiMate\data\` |

---

## 9. 卸载与升级

- **升级**：直接下载新安装包覆盖安装；数据目录不会动。
- **卸载**：Windows 设置 → 应用 → AiMate → 卸载，或安装包自带卸载器。
- **保留数据**：卸载器设置了 `deleteAppDataOnUninstall: false`；确认不再需要时手动删除 `%APPDATA%\AiMate\data\`。
