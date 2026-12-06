/* AiMate 桌面客户端：自己拉起本地服务，再用内嵌窗口打开它 */
const { app, BrowserWindow, Menu, Tray, shell, dialog, ipcMain, session } = require('electron');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

// 让 userData 固定落在 %APPDATA%\AiMate，开发模式和打包后一致
app.setName('AiMate');

const PORT = Number(process.env.AIMATE_PORT || 5178);
const URL = `http://127.0.0.1:${PORT}/`;
const HEALTH = `${URL}api/health`;

let mainWindow = null;
let tray = null;
let serverProc = null;
let quitting = false;

/* ---------- 路径 ---------- */

const userData = app.getPath('userData');
const dataDir = process.env.AIMATE_DATA_DIR || path.join(userData, 'data');
const iconSource = path.join(__dirname, '..', 'assets', 'aimate.ico');
const iconRuntime = path.join(userData, 'aimate.ico');
const pyDir = process.env.STUDYMATE_PY_DIR
  || (app.isPackaged ? path.join(process.resourcesPath, 'python') : path.join(__dirname, '..', 'python'));
const serverEntry = path.join(__dirname, '..', 'server', 'index.js');

fs.mkdirSync(dataDir, { recursive: true });
try {
  if (fs.existsSync(iconSource)) fs.copyFileSync(iconSource, iconRuntime);
} catch {}

/* ---------- 小工具 ---------- */

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function healthOk() {
  return new Promise((resolve) => {
    const req = http.get(HEALTH, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        try {
          const j = JSON.parse(body);
          resolve(res.statusCode === 200 && typeof j.ytdlp === 'boolean');
        } catch {
          resolve(false);
        }
      });
    });
    req.setTimeout(1200, () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

async function waitForHealth(timeoutMs = 30000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await healthOk()) return true;
    await sleep(350);
  }
  return false;
}

function startServer() {
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    AIMATE_DATA_DIR: dataDir,
    STUDYMATE_PY_DIR: pyDir,
    PORT: String(PORT),
  };
  // 子进程只跑 Node 逻辑，避免继承主进程的 ELECTRON_* 运行参数
  delete env.ELECTRON_RUN_AS_NODE_ARGS;

  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: app.getAppPath(),
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const pipe = (buf) => process.stdout.write(`[AiMate server] ${buf}`);
  serverProc.stdout.on('data', pipe);
  serverProc.stderr.on('data', pipe);
  serverProc.on('error', (e) => {
    if (!quitting) dialog.showErrorBox('AiMate 启动失败', `本地服务没能拉起来：\n${e.message}`);
  });
  serverProc.on('exit', (code) => {
    serverProc = null;
    if (!quitting && code !== 0) {
      dialog.showErrorBox('AiMate 服务退出', `本地服务意外退出（code ${code}）。请重新启动 AiMate。`);
    }
  });
}

function stopServer() {
  if (serverProc && !serverProc.killed) {
    try { serverProc.kill(); } catch {}
  }
  serverProc = null;
}

/* ---------- 窗口 ---------- */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'AiMate',
    icon: fs.existsSync(iconRuntime) ? iconRuntime : iconSource,
    backgroundColor: '#f4f1ea',
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
      preload: path.join(__dirname, 'preload.js'),
      devTools: !app.isPackaged,
    },
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, 'loading.html'));
  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
}

function showWindow() {
  if (!mainWindow) createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray || !fs.existsSync(iconRuntime)) return;
  tray = new Tray(iconRuntime);
  tray.setToolTip('AiMate · AI 伴学');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 AiMate', click: showWindow },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
}

/* ---------- 给页面用的小能力（选目录 / 打开目录） ---------- */

ipcMain.handle('aimate:pick-folder', async (_e, current) => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: '选择视频存放位置',
    defaultPath: current && fs.existsSync(current) ? current : app.getPath('videos'),
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: '放到这里',
  });
  return r.canceled ? '' : r.filePaths[0] || '';
});

ipcMain.handle('aimate:open-folder', async (_e, dir) => {
  if (dir && fs.existsSync(dir)) shell.openPath(dir);
  return true;
});

/**
 * B站 登录 cookie 写进默认 session。
 * 内嵌播放器是 player.bilibili.com 的 iframe，属于第三方上下文，
 * 所以必须显式标成 SameSite=None; Secure，否则浏览器不会把它带过去。
 */
ipcMain.handle('aimate:set-bili-cookies', async (_e, cookies) => {
  const ses = session.defaultSession;
  const entries = Object.entries(cookies || {}).filter(([, v]) => v);
  if (!entries.length) return false;
  const expire = Math.floor(Date.now() / 1000) + 180 * 24 * 3600;
  for (const [name, value] of entries) {
    try {
      await ses.cookies.set({
        url: 'https://www.bilibili.com/',
        name,
        value: String(value),
        domain: '.bilibili.com',
        path: '/',
        secure: true,
        httpOnly: false,
        sameSite: 'no_restriction',
        expirationDate: expire,
      });
    } catch (e) {
      process.stdout.write(`[AiMate] 写 cookie 失败 ${name}: ${e.message}\n`);
    }
  }
  return true;
});

ipcMain.handle('aimate:clear-bili-cookies', async () => {
  const ses = session.defaultSession;
  const all = await ses.cookies.get({ domain: 'bilibili.com' });
  for (const c of all) {
    try {
      await ses.cookies.remove('https://www.bilibili.com/', c.name);
    } catch {}
  }
  return true;
});

/* ---------- 启动流程 ---------- */

/** 安装目录被清理过时，早点告诉用户，别让他对着白屏猜 */
function installIntact() {
  const appDir = path.join(__dirname, '..');
  const need = [
    path.join(appDir, 'server', 'index.js'),
    path.join(appDir, 'public', 'index.html'),
    path.join(appDir, 'public', 'app.js'),
  ];
  const missing = need.filter((p) => !fs.existsSync(p));
  if (!missing.length) return true;
  dialog.showErrorBox(
    'AiMate 安装文件不完整',
    `缺少这些文件：\n${missing.join('\n')}\n\n`
    + '通常是便携版解压到临时目录后被系统清理掉了。\n'
    + '请重新运行安装脚本（npm run install:app）。\n'
    + '你的讲义、字幕、笔记都在 %APPDATA%\\AiMate\\data，不会丢。'
  );
  return false;
}

async function bootstrap() {
  createWindow();
  createTray();

  if (!installIntact()) return;

  const alreadyRunning = await healthOk();
  if (!alreadyRunning) startServer();

  const ok = await waitForHealth();
  if (!ok) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.loadFile(path.join(__dirname, 'launch-failed.html'), {
        query: { detail: `无法连接 ${URL}，请检查端口 ${PORT} 是否被占用。` },
      });
    }
    return;
  }

  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(URL);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.whenReady().then(bootstrap);

  app.on('before-quit', () => {
    quitting = true;
    stopServer();
  });

  app.on('window-all-closed', () => {
    if (quitting || process.platform !== 'darwin') app.quit();
  });
}
