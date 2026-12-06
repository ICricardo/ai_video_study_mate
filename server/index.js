const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const store = require('./store');
const manuals = require('./manuals');
const { ingest, createJob, jobs, buildAskContext, buildOverviewContext, fmtTime, emit } = require('./pipeline');
const biliLogin = require('./bili-login');
const { downloadVideo, probeVideo } = require('./bili');
const { chatStream, transcribeAudio } = require('./llm');
const { status } = require('./py');
const app = express();
const PORT = process.env.PORT || 5178;

app.use(express.json({ limit: '40mb' }));

// 允许浏览器扩展 / 本地页面探测服务是否在跑（只开放健康检查）
app.use((req, res, next) => {
  if (req.path === '/api/health') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

// 极端情况（安装目录被清理/打包不完整）下，别让用户只看到一行 "Cannot GET /"
const INDEX_FILE = path.join(__dirname, '..', 'public', 'index.html');
app.get('/', (req, res) => {
  if (fs.existsSync(INDEX_FILE)) return res.sendFile(INDEX_FILE);
  res.status(500).type('html').send(`<!doctype html><meta charset="utf-8">
    <body style="font:15px/1.7 system-ui;padding:48px;color:#2c2a24;background:#f4f1ea">
    <h2>AiMate 的界面文件丢了</h2>
    <p>程序目录里的 <code>public/</code> 不见了（常见于便携版解压目录被系统清理）。</p>
    <p>解决办法：重新安装 AiMate，或重新运行安装脚本。数据（讲义、字幕、笔记）都在
    <code>%APPDATA%\\AiMate\\data</code>，不会丢。</p></body>`);
});

/* ---------- 环境自检 ---------- */

app.get('/api/health', (req, res) => {
  const s = store.readSettings();
  const st = status();
  res.json({
    ytdlp: !!st.ytdlp,
    whisper: !!st.asr,
    python: st.python,
    hasKey: !!s.apiKey,
    model: s.model,
    baseUrl: s.baseUrl,
  });
});

/* ---------- 设置 ---------- */

app.get('/api/settings', (req, res) => {
  const s = store.readSettings();
  const mask = (k) => (k ? '••••' + k.slice(-4) : '');
  res.json({
    ...s,
    apiKey: mask(s.apiKey),
    sessdata: s.sessdata ? '已保存' : '',
    hasKey: !!s.apiKey,
    hasSess: !!s.sessdata,
    profiles: Object.fromEntries(
      Object.entries(s.profiles).map(([id, p]) => [id, { ...p, apiKey: mask(p.apiKey) }])
    ),
  });
});

app.post('/api/settings', (req, res) => {
  const patch = { ...req.body };
  if (!patch.apiKey || patch.apiKey.includes('••••')) delete patch.apiKey;
  if (!patch.sessdata || patch.sessdata === '已保存') delete patch.sessdata;

  // 视频目录：先试建一次，建不出来就别存，直接告诉用户
  if ('videoDir' in patch) {
    const v = String(patch.videoDir || '').trim();
    if (v) {
      try {
        if (!path.isAbsolute(v)) throw new Error('请填绝对路径，例如 D:\\课程视频');
        // 统一成规范路径：D:/课程//视频 → D:\课程\视频
        patch.videoDir = path.resolve(v);
        fs.mkdirSync(patch.videoDir, { recursive: true });
        fs.accessSync(patch.videoDir, fs.constants.W_OK);
      } catch (e) {
        return res.status(400).json({ error: `这个目录用不了：${e.message}` });
      }
    } else {
      patch.videoDir = '';
    }
  }

  const next = store.writeSettings(patch);
  res.json({
    ok: true, model: next.model, baseUrl: next.baseUrl, provider: next.provider,
    hasKey: !!next.apiKey, videoDir: next.videoDir || '',
  });
});

/** 给设置面板显示默认路径用 */
app.get('/api/paths', (req, res) => {
  const s = store.readSettings();
  res.json({
    dataDir: store.DATA,
    videoDir: s.videoDir || '',
    videoRoot: store.videoRoot(),
  });
});

/* ---------- B站 扫码登录（在线播放要登录才能上 1080P） ---------- */

app.get('/api/bili/login/qr', async (req, res) => {
  try {
    res.json(await biliLogin.createQr());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/bili/login/poll', async (req, res) => {
  const key = String(req.query.key || '');
  if (!key) return res.status(400).json({ error: '缺少 qrcode_key' });
  try {
    res.json(await biliLogin.pollQr(key));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/bili/me', async (req, res) => {
  try {
    res.json(await biliLogin.me());
  } catch {
    res.json({ loggedIn: false });
  }
});

app.post('/api/bili/logout', (req, res) => res.json(biliLogin.logout()));

/* ---------- 手册库（本地 PDF + bge-m3 检索） ---------- */

const manualStorage = multer.diskStorage({
  destination: manuals.UPLOAD_DIR,
  filename: (req, file, cb) => {
    const safe = path.basename(file.originalname).replace(/[^\w\u4e00-\u9fa5.（）()\- ]/g, '_');
    cb(null, Date.now() + '-' + safe);
  },
});
const manualUpload = multer({ storage: manualStorage, limits: { fileSize: 200 * 1024 * 1024 } });

app.get('/api/manuals/status', async (req, res) => {
  res.json(await manuals.engineStatus());
});

app.get('/api/manuals', (req, res) => {
  res.json(manuals.list());
});

app.post('/api/manuals/import-path', (req, res) => {
  try {
    const { path: p, name } = req.body || {};
    res.json(manuals.addFromPath(p, name));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/manuals/upload', manualUpload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '没有收到文件' });
    res.json(manuals.addFromPath(req.file.path, req.file.originalname));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get('/api/manual-jobs/:id/events', (req, res) => {
  const job = manuals.getJob(req.params.id);
  if (!job) return res.status(404).end();
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = () => res.write(`data: ${JSON.stringify({
    step: job.step, pct: job.pct, message: job.message,
    status: job.status, error: job.error, logs: job.logs.slice(-8),
  })}\n\n`);
  send();
  job.subs.add(res);
  if (job.status !== 'running') setTimeout(() => res.end(), 100);
  req.on('close', () => job.subs.delete(res));
});

app.delete('/api/manuals/:id', (req, res) => {
  res.json({ ok: manuals.remove(req.params.id) });
});

/* ---------- 模型切换 ---------- */

const PROVIDER_META = [
  { id: 'deepseek', name: 'DeepSeek', tag: '云端', desc: '官方接口，一节课几分钱，中文讲解质量最好' },
  { id: 'ollama', name: '本地 Qwen', tag: '本机', desc: '跑在自己显卡上，不花钱、断网可用，质量略弱' },
  { id: 'custom', name: '自定义', tag: '任意', desc: '任何兼容 OpenAI 接口的服务，自己填地址和模型名' },
];

/** 探测本地 Ollama 是否在线，以及装了哪些模型 */
async function probeOllama() {
  const s = store.readSettings();
  const local = s.profiles.ollama || {};
  const root = String(local.baseUrl || '').replace(/\/v1\/?$/, '');
  if (!root) return { online: false, models: [] };
  try {
    const r = await fetch(root + '/api/tags', { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return { online: false, models: [] };
    const j = await r.json();
    return { online: true, models: (j.models || []).map((m) => m.name) };
  } catch {
    return { online: false, models: [] };
  }
}

app.get('/api/providers', async (req, res) => {
  const s = store.readSettings();
  const local = await probeOllama();
  res.json({
    current: s.provider,
    model: s.model,
    baseUrl: s.baseUrl,
    hasKey: !!s.apiKey,
    local,
    providers: PROVIDER_META.map((p) => ({
      ...p,
      model: (s.profiles[p.id] || {}).model || '',
      baseUrl: (s.profiles[p.id] || {}).baseUrl || '',
      ready: p.id === 'ollama' ? local.online : !!(s.profiles[p.id] || {}).apiKey || p.id === 'custom',
    })),
  });
});

app.post('/api/provider', (req, res) => {
  const id = String(req.body?.id || '');
  if (!PROVIDER_META.some((p) => p.id === id)) {
    return res.status(400).json({ error: '未知的模型来源' });
  }
  const next = store.writeSettings({ provider: id });
  res.json({ ok: true, current: next.provider, model: next.model, baseUrl: next.baseUrl, hasKey: !!next.apiKey });
});

/** 拉取本机 Ollama 已部署的模型名，供设置弹窗与模型菜单下拉使用 */
app.get('/api/ollama/models', async (req, res) => {
  const local = await probeOllama();
  res.json(local);
});

/** 只切换本地 Ollama 使用的模型名（保持 provider=ollama，不动其它档案） */
app.post('/api/model', (req, res) => {
  const model = String(req.body?.model || '').trim();
  if (!model) return res.status(400).json({ error: '模型名不能为空' });
  const next = store.writeSettings({ provider: 'ollama', model });
  res.json({ ok: true, current: next.provider, model: next.model });
});

/* ---------- 课程列表 ---------- */

app.get('/api/courses', (req, res) => {
  res.json(store.listCourses());
});

/* ---------- 导入 ---------- */

app.post('/api/ingest', async (req, res) => {
  const { input, quality, skipVideo, asrModel, forceAsr, manualText, ignoreProxy } = req.body || {};
  if (!input) return res.status(400).json({ error: '请输入视频链接' });
  const job = createJob({ courseId: 'pending' });
  res.json({ jobId: job.id });
  ingest({ input, quality, skipVideo, asrModel, forceAsr: !!forceAsr, manualText, ignoreProxy: !!ignoreProxy }, job).catch(() => {});
});

app.get('/api/jobs/:id/events', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).end();
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = () => {
    res.write(`data: ${JSON.stringify({
      step: job.step, pct: job.pct, message: job.message,
      status: job.status, error: job.error, logs: job.logs.slice(-8), courseId: job.courseId,
    })}\n\n`);
  };
  send();
  job.subs.add(res);
  if (job.status !== 'running') setTimeout(() => res.end(), 100);
  req.on('close', () => job.subs.delete(res));
});

/* ---------- 课程详情 ---------- */

function loadCourse(id) {
  const dir = path.join(store.DATA, id);
  const meta = store.readJSON(path.join(dir, 'meta.json'));
  if (!meta) return null;
  const outline = store.readJSON(path.join(dir, 'outline.json'));
  const transcript = store.readJSON(path.join(dir, 'transcript.json'), { segments: [] });
  const notes = store.readJSON(path.join(dir, 'notes.json'), []);
  // 视频路径以课程目录为准，绝对路径失效时自动纠正
  const videoFile = store.repairVideoPath(dir, meta);
  return { meta, outline, transcript, notes, dir, videoFile };
}

app.get('/api/courses/:id', (req, res) => {
  const c = loadCourse(req.params.id);
  if (!c) return res.status(404).json({ error: '课程不存在' });
  let videoSize = 0;
  try { if (c.videoFile) videoSize = fs.statSync(c.videoFile).size; } catch {}
  res.json({
    meta: c.meta,
    outline: c.outline,
    segments: c.transcript.segments || [],
    notes: c.notes,
    hasVideo: !!c.videoFile,
    videoSize,
    onlineUrl: c.meta.bvid
      ? `https://www.bilibili.com/video/${c.meta.bvid}?p=${c.meta.page || 1}`
      : '',
  });
});

/** 本地视频：支持 Range，Chromium 才能拖动进度条 */
app.get('/media/:id', (req, res) => {
  const c = loadCourse(req.params.id);
  if (!c) return res.status(404).end();
  if (!c.videoFile) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.resolve(c.videoFile));
});

/** 只删已下载的视频文件，保留讲义/字幕/笔记；之后自动回退到 B站官方播放器 */
app.delete('/api/courses/:id/video', (req, res) => {
  try {
    const c = loadCourse(req.params.id);
    if (!c) return res.status(404).json({ error: '课程不存在' });

    const dir = path.resolve(c.dir);
    const target = c.videoFile ? path.resolve(c.videoFile) : path.join(dir, 'video.mp4');
    // 允许删两种位置的视频：课程目录内，或用户自定义的视频存放目录内
    const customRoot = path.resolve(store.videoRoot());
    const inCourse = path.dirname(target) === dir;
    const inCustom = path.dirname(target).startsWith(customRoot + path.sep);
    if (!inCourse && !inCustom) {
      return res.status(400).json({ error: '视频路径不在课程目录内，已取消删除' });
    }

    let freed = 0;
    if (fs.existsSync(target)) {
      freed = fs.statSync(target).size;
      fs.unlinkSync(target);
    }
    const audio = path.join(dir, 'audio.wav');
    if (fs.existsSync(audio)) {
      try { freed += fs.statSync(audio).size; fs.unlinkSync(audio); } catch {}
    }

    c.meta.videoPath = '';
    delete c.meta.videoCodec;
    c.meta.videoRemovedAt = new Date().toISOString();
    store.writeJSON(path.join(dir, 'meta.json'), c.meta);

    res.json({ ok: true, freed, hasVideo: false });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * 把 1080P 下载到本地。
 * B站 对第三方嵌入的播放器做了限制（切换清晰度的接口直接返回 Permission denied），
 * 内嵌播放器最高只给到 360P，想要真高清只能下载到本地看。
 */
app.post('/api/courses/:id/download-hd', (req, res) => {
  const c = loadCourse(req.params.id);
  const { ignoreProxy } = req.body || {};
  if (!c) return res.status(404).json({ error: '课程不存在' });
  if (!c.meta.bvid) return res.status(400).json({ error: '这不是 B站 视频，没法在线下载' });

  const s = store.readSettings();
  if (!s.sessdata) return res.status(400).json({ error: '先在「登录 B站」里扫码，1080P 需要登录态' });

  const job = createJob({ courseId: req.params.id });
  res.json({ jobId: job.id });

  const finalFile = store.videoFileFor(req.params.id);
  const tmpFile = finalFile.replace(/\.mp4$/i, '.hd.mp4');
  // yt-dlp 只认 cookies.txt，不认 header 里的 Cookie
  const cookieFile = path.join(require('os').tmpdir(), `aimate-bili-${job.id}.txt`);
  const jar = [['SESSDATA', s.sessdata], ['bili_jct', s.biliJct], ['DedeUserID', s.dedeUserId]]
    .filter(([, v]) => v);
  const exp = Math.floor(Date.now() / 1000) + 180 * 24 * 3600;
  fs.writeFileSync(
    cookieFile,
    ['# Netscape HTTP Cookie File', ...jar.map(([k, v]) => `.bilibili.com\tTRUE\t/\tTRUE\t${exp}\t${k}\t${v}`), ''].join('\n'),
    'utf8'
  );

  emit(job, { step: 'download', pct: 1, message: '准备下载 1080P…' });
  downloadVideo({
    bvid: c.meta.bvid,
    page: c.meta.page,
    quality: 1080,
    outFile: tmpFile,
    cookieFile,
    ignoreProxy: !!ignoreProxy,
    onLog: (m) => emit(job, { step: 'download', pct: 1, message: m }),
    onProgress: (pct) => emit(job, { pct: Math.max(1, Math.min(99, Math.round(pct))), message: `下载 1080P ${pct.toFixed(0)}%` }),
  })
    .then(async () => {
      const info = await probeVideo(tmpFile);
      fs.renameSync(tmpFile, finalFile);
      const dir = path.resolve(c.dir);
      const meta = store.readJSON(path.join(dir, 'meta.json')) || c.meta;
      meta.videoPath = finalFile;
      meta.videoCodec = (info && info.codec) || '';
      meta.videoHeight = (info && info.height) || 0;
      store.writeJSON(path.join(dir, 'meta.json'), meta);
      emit(job, { step: 'done', pct: 100, status: 'done', message: `1080P 已就绪（${info ? info.width + 'x' + info.height : ''}）` });
    })
    .catch((e) => {
      // 失败就删掉半成品，别把原来的视频搞坏
      for (const f of [tmpFile, ...['.f30080.mp4', '.f30280.m4a', '.f30080.m4a'].map((x) => tmpFile.replace(/\.mp4$/i, x))]) {
        try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
      }
      emit(job, { step: 'error', status: 'error', error: e.message, message: '下载失败' });
    })
    .finally(() => {
      try { fs.unlinkSync(cookieFile); } catch {}
    });
});

/* ---------- 提问 ---------- */
const MODE_PROMPTS = {
  explain: '',
  example: '（请用一个具体、贴近生活的例子把这段讲清楚，例子要能对应到老师讲的每一个步骤）',
  why: '（请追问原理：为什么会这样？背后的机制是什么？不要停留在结论）',
  draw: '（请用一张图说明，图要能独立看懂，配一句怎么看图）',
  quiz: '（请出 3 道由浅入深的题考我，先只给题目；我回答后再批改。题目要针对这段的核心，不要考记忆细节）',
  relate: '（请说明这段和上一章、以及整门课主线的关系，帮我建立知识网络）',
  overview: '（请按系统提示的结构，输出开课导读）',
};

app.post('/api/ask', async (req, res) => {
  const { courseId, t = 0, question, mode = 'explain', history = [], images = [], audio = null } = req.body || {};
  const c = loadCourse(courseId);
  if (!c || !c.outline) return res.status(400).json({ error: '课程还没准备好' });

  const ctx = mode === 'overview'
    ? buildOverviewContext({ course: c.meta, outline: c.outline })
    : buildAskContext({
      course: c.meta,
      outline: c.outline,
      segments: c.transcript.segments || [],
      t,
      question,
    });

  // 手册库：检索到的片段作为补充材料注入，讲义优先级更高
  let hits = [];
  try {
    hits = await manuals.search(`${question || ''} ${ctx.chapter.title}`, 5);
  } catch {}
  if (hits.length) {
    const block = hits.map((h, i) =>
      `[${i + 1}] 《${h.manual}》第 ${h.page} 页：\n${h.text}`
    ).join('\n\n');
    ctx.system += `\n\n【随书手册片段（本地检索，仅供参考）】\n${block}\n\n` +
      `使用规则：老师讲义和视频原话优先；手册只在讲细节（寄存器、时序、外设配置）时补充。` +
      `如果手册与讲义冲突，明确说「手册上写的是…，但老师这里讲的是…」。` +
      `引用手册时必须在句末标注 [手册名 p.页码]，不要编造手册里没有的内容。`;
  }

  // 音频先转成文字；这样即使用非多模态模型也能“听懂”课堂录音
  let audioText = '';
  if (audio) {
    try {
      audioText = await transcribeAudio({ dataUrl: audio });
    } catch (e) {
      return res.status(400).json({ error: `音频转写失败：${e.message}` });
    }
  }

  let userText = String(question || '').trim();
  if (audioText) {
    userText = `【音频转写】\n${audioText}\n\n【我的问题】\n${userText || '请总结这段音频并解释其中的知识点'}`;
  } else if (!userText) {
    userText = '这段没听懂，帮我讲讲';
  }
  userText += MODE_PROMPTS[mode] || '';

  const messages = [{ role: 'system', content: ctx.system }];
  for (const h of history.slice(-6)) {
    if (h.role && h.content) messages.push({ role: h.role, content: h.content });
  }
  const userMsg = { role: 'user', content: userText };
  const validImages = (Array.isArray(images) ? images : [])
    .filter((u) => typeof u === 'string' && /^data:image\//i.test(u))
    .slice(0, 4);
  if (validImages.length) {
    userMsg.content = [
      { type: 'text', text: userText },
      ...validImages.map((u) => ({ type: 'image_url', image_url: u })),
    ];
  }
  messages.push(userMsg);

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  send({ type: 'context', chapter: ctx.chapter.title, chapterId: ctx.chapter.id, time: fmtTime(t) });
  if (audioText) send({ type: 'audio', text: audioText });
  if (hits.length) {
    send({ type: 'sources', sources: hits.map((h) => ({ manual: h.manual, page: h.page, score: h.score })) });
  }

  try {
    const full = await chatStream({
      messages,
      temperature: 0.65,
      maxTokens: 2600,
      onDelta: (d) => send({ type: 'delta', text: d }),
    });
    send({ type: 'done', text: full });
  } catch (err) {
    send({ type: 'error', message: err.message });
  }
  res.end();
});

/* ---------- 笔记 / 标记 ---------- */

app.post('/api/notes', (req, res) => {
  const { courseId, t, text, chapterId, kind } = req.body || {};
  const c = loadCourse(courseId);
  if (!c) return res.status(404).json({ error: '课程不存在' });
  const notes = c.notes;
  const note = {
    id: crypto.randomUUID().slice(0, 8),
    t: Math.round(t || 0),
    text: String(text || '').trim(),
    chapterId: chapterId || null,
    kind: kind || 'note',
    createdAt: new Date().toISOString(),
  };
  notes.push(note);
  store.writeJSON(path.join(c.dir, 'notes.json'), notes);
  res.json(note);
});

app.delete('/api/notes/:courseId/:noteId', (req, res) => {
  const c = loadCourse(req.params.courseId);
  if (!c) return res.status(404).end();
  const next = c.notes.filter((n) => n.id !== req.params.noteId);
  store.writeJSON(path.join(c.dir, 'notes.json'), next);
  res.json({ ok: true });
});

app.post('/api/progress', (req, res) => {
  const { courseId, progress } = req.body || {};
  const c = loadCourse(courseId);
  if (!c) return res.status(404).end();
  c.meta.progress = Math.max(0, Math.min(100, Number(progress) || 0));
  store.writeJSON(path.join(c.dir, 'meta.json'), c.meta);
  res.json({ ok: true });
});

/* ---------- 导出讲义 ---------- */

app.get('/api/courses/:id/export', (req, res) => {
  const c = loadCourse(req.params.id);
  if (!c || !c.outline) return res.status(404).end();
  const o = c.outline;
  const lines = [`# ${c.meta.title}`, '', `> ${o.oneLine}`, ''];
  if (o.prerequisites?.length) lines.push(`**看之前最好知道**：${o.prerequisites.join('、')}`, '');
  lines.push('## 目录', '');
  o.chapters.forEach((ch) => lines.push(`- [${fmtTime(ch.start)}] ${ch.title}`));
  lines.push('');
  o.chapters.forEach((ch) => {
    lines.push(`## ${ch.id}. ${ch.title}`, `*${fmtTime(ch.start)} – ${fmtTime(ch.end)}*`, '', ch.summary, '');
    if (ch.points?.length) { lines.push('**要点**'); ch.points.forEach((p) => lines.push(`- ${p}`)); lines.push(''); }
    if (ch.concepts?.length) { lines.push('**概念**'); ch.concepts.forEach((x) => lines.push(`- **${x.term}**：${x.def}`)); lines.push(''); }
    if (ch.pitfalls?.length) { lines.push('**易卡住**'); ch.pitfalls.forEach((p) => lines.push(`- ${p}`)); lines.push(''); }
  });
  if (o.takeaways?.length) { lines.push('## 三条结论'); o.takeaways.forEach((x) => lines.push(`- ${x}`)); lines.push(''); }
  if (c.notes.length) {
    lines.push('## 我的笔记');
    c.notes.sort((a, b) => a.t - b.t).forEach((n) => lines.push(`- [${fmtTime(n.t)}] ${n.text}`));
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="notes.md"`);
  res.send(lines.join('\n'));
});

/* ---------- 启动 ---------- */

app.listen(PORT, () => {
  const st = status();
  console.log(`伴学已启动 → http://localhost:${PORT}`);
  console.log(`yt-dlp: ${st.ytdlp || '未找到'} | 语音识别: ${st.asr || '未找到'}`);
});
