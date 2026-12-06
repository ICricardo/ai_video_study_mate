/**
 * AiMate 安装脚本：把打包好的 win-unpacked 复制到固定目录，建桌面快捷方式。
 *
 * 为什么不用 portable：便携版每次启动都会把自己解压到 %TEMP%\随机目录，
 * 系统清理临时文件时会把这个目录里的 public/ 一起删掉，
 * 结果就是「窗口还在，但界面和视频全 404」。
 *
 * 用法：node tools/install-app.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'dist', 'win-unpacked');
const INSTALL_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'AiMate');
const EXE = path.join(INSTALL_DIR, 'AiMate.exe');

function log(msg) { process.stdout.write(msg + '\n'); }

if (!fs.existsSync(path.join(SRC, 'AiMate.exe'))) {
  console.error(`找不到 ${SRC}\\AiMate.exe，请先运行 npm run build:dir`);
  process.exit(1);
}

/* 1. 先关掉正在跑的实例，否则文件被占用复制不过去 */
try {
  execFileSync('taskkill', ['/IM', 'AiMate.exe', '/F', '/T'], { stdio: 'ignore' });
  log('· 已关闭正在运行的 AiMate');
} catch { /* 没在跑就算了 */ }

/* 2. 复制到固定目录（先清空，避免上一次的 app.asar 之类残留被优先加载） */
fs.rmSync(INSTALL_DIR, { recursive: true, force: true });
fs.mkdirSync(INSTALL_DIR, { recursive: true });
fs.cpSync(SRC, INSTALL_DIR, { recursive: true, force: true, dereference: true });
log(`· 已安装到 ${INSTALL_DIR}`);

/* 3. 桌面 + 开始菜单快捷方式 */
const ps1 = path.join(ROOT, 'tools', 'make-shortcut.ps1');
if (fs.existsSync(ps1)) {
  try {
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Target', EXE, '-WorkDir', INSTALL_DIR], { stdio: 'inherit' });
    log('· 已创建桌面快捷方式');
  } catch (e) {
    log(`! 快捷方式创建失败：${e.message}（可以直接运行 ${EXE}）`);
  }
}

/* 4. 开机自启：保留用户原来的选择；新用户默认不开，按需 opt-in */
const startup = require('./set-startup');
const hadStartup = fs.existsSync(startup.STARTUP);
if (hadStartup || String(process.env.AIMATE_AUTOSTART || '') === '1') {
  try {
    startup.enable(EXE);
    log('· 开机自启已启用（目标：' + EXE + '）');
  } catch (e) {
    log(`! 开机自启脚本更新失败：${e.message}`);
  }
} else {
  log('· 未启用开机自启；需要时运行 npm run enable-startup');
}

log('');
log(`完成。双击桌面的「AiMate」即可启动。`);
log(`程序位置：${EXE}`);
