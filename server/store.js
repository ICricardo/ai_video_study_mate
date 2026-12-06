const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// 桌面客户端把数据放到 %APPDATA%\AiMate\data，源码模式仍用项目里的 data/
const DATA = process.env.AIMATE_DATA_DIR || path.join(ROOT, 'data');
const SETTINGS_FILE = path.join(DATA, 'settings.json');

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}
ensureDir(DATA);

/* 每个 provider 各自记住自己的 baseUrl / model / apiKey，切换时互不覆盖 */
const DEFAULT_PROFILES = {
  deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: '' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b-instruct', apiKey: 'ollama' },
  custom: { baseUrl: '', model: '', apiKey: '' },
};

const DEFAULT_SETTINGS = {
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-chat',
  profiles: DEFAULT_PROFILES,
  sessdata: '',
  // B站 扫码登录后一起存下来，在线播放/取字幕都用得上
  biliJct: '',
  dedeUserId: '',
  biliUname: '',
  biliVip: 0,
  biliLevel: 0,
  biliLoginAt: '',
  asrModel: 'small',
  quality: 720,
  // 视频存放根目录；留空 = 跟讲义一起放在 DATA/<课程id>/ 下
  videoDir: '',
};

/** 本地地址不需要 apiKey */
function isLocalBase(url) {
  return /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:\d+)?/i.test(String(url || ''));
}

function readSettings() {
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    /* 首次运行或文件损坏，走默认值 */
  }
  const s = { ...DEFAULT_SETTINGS, ...raw };
  s.profiles = { ...DEFAULT_PROFILES, ...(raw.profiles || {}) };

  // 老版本配置文件没有 profiles：把现有的 baseUrl/key/model 当作当前 provider 的档案
  if (!raw.profiles) {
    s.provider = raw.provider || (isLocalBase(raw.baseUrl) ? 'ollama' : 'deepseek');
    s.profiles[s.provider] = {
      baseUrl: raw.baseUrl || DEFAULT_PROFILES[s.provider].baseUrl,
      apiKey: raw.apiKey || '',
      model: raw.model || DEFAULT_PROFILES[s.provider].model,
    };
  }

  // 顶层字段始终等于「当前 provider 的档案」，其它模块只读顶层即可
  const cur = s.profiles[s.provider] || s.profiles.deepseek;
  s.baseUrl = cur.baseUrl;
  s.apiKey = cur.apiKey;
  s.model = cur.model;
  return s;
}

function writeSettings(patch) {
  const cur = readSettings();
  const next = { ...cur, ...patch };
  next.profiles = { ...cur.profiles };

  const hasModelFields = 'baseUrl' in patch || 'model' in patch || 'apiKey' in patch;
  const pid = patch.provider && next.profiles[patch.provider] ? patch.provider : cur.provider;
  next.provider = pid;

  // 用户显式填了模型参数：以填的为准，写进目标 provider 的档案（不污染别的 provider）
  if (hasModelFields) {
    const old = next.profiles[pid] || {};
    next.profiles[pid] = {
      baseUrl: 'baseUrl' in patch ? patch.baseUrl || '' : old.baseUrl || '',
      apiKey: 'apiKey' in patch ? patch.apiKey || '' : old.apiKey || '',
      model: 'model' in patch ? patch.model || '' : old.model || '',
    };
  }

  // 顶层字段始终等于当前 provider 的档案，其它模块只读顶层
  const active = next.profiles[pid] || {};
  next.baseUrl = active.baseUrl || '';
  next.apiKey = active.apiKey || '';
  next.model = active.model || '';

  ensureDir(DATA);
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function courseDir(id) {
  const dir = path.join(DATA, id);
  ensureDir(dir);
  return dir;
}

function readJSON(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJSON(file, obj) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
}

/**
 * 视频文件定位。
 * meta.videoPath 里存的是「下载那一刻的绝对路径」，数据目录一旦搬家、
 * 或者用户把项目文件夹挪了位置，这个绝对路径就会失效 —— 表现为「视频打不开」。
 * 所以永远以课程目录下的 video.mp4 为准，绝对路径只当作历史兼容。
 */
function resolveVideo(dir, meta) {
  const cands = [path.join(dir, 'video.mp4')];
  if (meta && meta.videoPath) cands.push(meta.videoPath);
  for (const p of cands) {
    try {
      if (p && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {}
  }
  return '';
}

/** 找到视频但 meta 里记的路径不对时，顺手把 meta 修回来（下次就不用再猜） */
function repairVideoPath(dir, meta) {
  const real = resolveVideo(dir, meta);
  if (real && meta.videoPath !== real) {
    meta.videoPath = real;
    try { writeJSON(path.join(dir, 'meta.json'), meta); } catch {}
  } else if (!real && meta.videoPath) {
    meta.videoPath = '';
    try { writeJSON(path.join(dir, 'meta.json'), meta); } catch {}
  }
  return real;
}

function listCourses() {
  const out = [];
  for (const name of fs.readdirSync(DATA)) {
    if (name === 'manuals') continue; // 手册库的 meta.json 是数组，不是课程
    const dir = path.join(DATA, name);
    const meta = readJSON(path.join(dir, 'meta.json'));
    if (!meta || !meta.id) continue;
    const outline = readJSON(path.join(dir, 'outline.json'));
    const notes = readJSON(path.join(dir, 'notes.json'), []);
    const videoPath = resolveVideo(dir, meta);
    let videoSize = 0;
    try { if (videoPath) videoSize = fs.statSync(videoPath).size; } catch {}
    out.push({
      id: meta.id,
      title: meta.title,
      owner: meta.owner,
      duration: meta.duration,
      cover: meta.cover,
      source: meta.source,
      createdAt: meta.createdAt,
      hasVideo: videoSize > 0,
      videoSize,
      hasTranscript: fs.existsSync(path.join(DATA, name, 'transcript.json')),
      hasOutline: !!outline,
      chapterCount: outline ? outline.chapters.length : 0,
      noteCount: notes.length,
      progress: meta.progress || 0,
      status: meta.status || 'done',
    });
  }
  out.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return out;
}

/**
 * 视频存放根目录：设置里填了就用它，否则跟课程数据放在一起。
 * 目录不可写时自动退回默认位置，避免下载直接失败。
 */
function videoRoot() {
  let custom = '';
  try { custom = String(readSettings().videoDir || '').trim(); } catch {}
  if (custom) {
    try {
      ensureDir(custom);
      fs.accessSync(custom, fs.constants.W_OK);
      return custom;
    } catch {
      /* 盘符拔了/没权限，退回默认 */
    }
  }
  return DATA;
}

/** 某节课的视频该放哪儿 */
function videoFileFor(courseId) {
  const root = videoRoot();
  if (root === DATA) return path.join(DATA, courseId, 'video.mp4');
  const dir = path.join(root, courseId);
  ensureDir(dir);
  return path.join(dir, 'video.mp4');
}

module.exports = {
  ROOT, DATA, courseDir, readJSON, writeJSON, ensureDir, resolveVideo, repairVideoPath,
  readSettings, writeSettings, listCourses, videoRoot, videoFileFor,
  DEFAULT_SETTINGS, DEFAULT_PROFILES, isLocalBase,
};
