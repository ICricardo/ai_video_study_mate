/* AiMate 桌面客户端：自己拉起本地服务，再用内嵌窗口打开它 */
const { app, BrowserWindow, Menu, Tray, shell, dialog } = require('electron');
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

/* ---------- 启动流程 ---------- */

async function bootstrap() {
  createWindow();
  createTray();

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
