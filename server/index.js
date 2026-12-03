const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const store = require('./store');
const { ingest, createJob, jobs, buildAskContext, buildOverviewContext, fmtTime } = require('./pipeline');
const { chatStream } = require('./llm');
const { status } = require('./py');
const app = express();
const PORT = process.env.PORT || 5178;

app.use(express.json({ limit: '2mb' }));

// 允许浏览器扩展 / 本地页面探测服务是否在跑（只开放健康检查）
app.use((req, res, next) => {
  if (req.path === '/api/health') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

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
  const next = store.writeSettings(patch);
  res.json({ ok: true, model: next.model, baseUrl: next.baseUrl, provider: next.provider, hasKey: !!next.apiKey });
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

/* ---------- 课程列表 ---------- */

app.get('/api/courses', (req, res) => {
  res.json(store.listCourses());
});

/* ---------- 导入 ---------- */

app.post('/api/ingest', async (req, res) => {
  const { input, quality, skipVideo, asrModel, forceAsr, manualText } = req.body || {};
  if (!input) return res.status(400).json({ error: '请输入视频链接' });
  const job = createJob({ courseId: 'pending' });
  res.json({ jobId: job.id });
  ingest({ input, quality, skipVideo, asrModel, forceAsr: !!forceAsr, manualText }, job).catch(() => {});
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
  return { meta, outline, transcript, notes, dir };
}

app.get('/api/courses/:id', (req, res) => {
  const c = loadCourse(req.params.id);
  if (!c) return res.status(404).json({ error: '课程不存在' });
  res.json({
    meta: c.meta,
    outline: c.outline,
    segments: c.transcript.segments || [],
    notes: c.notes,
    hasVideo: !!c.meta.videoPath && fs.existsSync(c.meta.videoPath),
  });
});

app.get('/media/:id', (req, res) => {
  const c = loadCourse(req.params.id);
  if (!c) return res.status(404).end();
  const p = c.meta.videoPath;
  if (!p || !fs.existsSync(p)) return res.status(404).end();
  res.sendFile(path.resolve(p));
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
  const { courseId, t = 0, question, mode = 'explain', history = [] } = req.body || {};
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

  const messages = [{ role: 'system', content: ctx.system }];
  for (const h of history.slice(-6)) {
    if (h.role && h.content) messages.push({ role: h.role, content: h.content });
  }
  messages.push({ role: 'user', content: (question || '这段没听懂，帮我讲讲') + (MODE_PROMPTS[mode] || '') });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  send({ type: 'context', chapter: ctx.chapter.title, chapterId: ctx.chapter.id, time: fmtTime(t) });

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
