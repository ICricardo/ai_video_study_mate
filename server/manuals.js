/**
 * 手册库：本地 PDF → 分块 → bge-m3 向量 → 提问时检索注入。
 * 所有数据和向量都留在 data/manuals/ 下，不联网、不上传。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pdf = require('pdf-parse');
const store = require('./store');

const DIR = path.join(store.DATA, 'manuals');
const UPLOAD_DIR = path.join(DIR, 'uploads');
const META_FILE = path.join(DIR, 'meta.json');
const OLLAMA_ROOT = 'http://127.0.0.1:11434';
const EMBED_MODEL = 'bge-m3';
const CHUNK_SIZE = 900;
const CHUNK_OVERLAP = 120;
const BATCH = 32;

store.ensureDir(DIR);
store.ensureDir(UPLOAD_DIR);

const jobs = new Map();
let indexCache = null;

/* ---------------- 小工具 ---------------- */

function readMeta() {
  return store.readJSON(META_FILE, []);
}
function writeMeta(list) {
  store.writeJSON(META_FILE, list);
}
function patchMeta(id, patch) {
  const list = readMeta();
  const i = list.findIndex((m) => m.id === id);
  if (i < 0) return;
  list[i] = { ...list[i], ...patch };
  writeMeta(list);
}
function invalidate() {
  indexCache = null;
}

function createJob() {
  const job = {
    id: crypto.randomUUID().slice(0, 8),
    status: 'running',
    step: '排队',
    pct: 0,
    message: '',
    logs: [],
    subs: new Set(),
  };
  jobs.set(job.id, job);
  return job;
}
function emit(job, patch) {
  if (patch.message) job.logs.push(patch.message);
  Object.assign(job, patch);
  const payload = {
    step: job.step, pct: job.pct, message: job.message,
    status: job.status, error: job.error, logs: job.logs.slice(-8),
  };
  for (const res of job.subs) {
    try { res.write(`data: ${JSON.stringify(payload)}\n\n`); } catch {}
  }
}
function getJob(id) {
  return jobs.get(id) || null;
}

/** 保留 pdf-parse 的行合并逻辑，同时在每页后加分页符，方便标注页码 */
async function renderPage(pageData) {
  const content = await pageData.getTextContent({
    normalizeWhitespace: false,
    disableCombineTextItems: false,
  });
  let lastY;
  let text = '';
  for (const item of content.items) {
    if (lastY === item.transform[5] || !lastY) text += item.str;
    else text += '\n' + item.str;
    lastY = item.transform[5];
  }
  return text + '\u0000PAGEBREAK\u0000';
}

function cleanText(s) {
  return String(s || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function chunkPage(text, page, manualId, manualName) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(i + CHUNK_SIZE, text.length);
    if (end < text.length) {
      const nl = text.lastIndexOf('\n', end);
      if (nl > i + CHUNK_SIZE * 0.55) end = nl;
    }
    const part = text.slice(i, end).trim();
    if (part.length >= 60) {
      out.push({
        id: `${manualId}-${out.length}`,
        manual: manualName,
        page,
        text: part,
      });
    }
    if (end >= text.length) break;
    i = Math.max(i + 1, end - CHUNK_OVERLAP);
  }
  return out;
}

/* ---------------- 嵌入 ---------------- */

async function embedBatch(texts, onProgress) {
  const out = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH);
    const res = await fetch(OLLAMA_ROOT + '/api/embed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: EMBED_MODEL, input: batch }),
      signal: AbortSignal.timeout(180000),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      throw new Error(`本地嵌入失败 ${res.status}：${t.slice(0, 160)}`);
    }
    const json = await res.json();
    const vecs = json.embeddings || [];
    if (vecs.length !== batch.length) {
      throw new Error(`本地嵌入返回数量不符（要 ${batch.length}，得到 ${vecs.length}）`);
    }
    out.push(...vecs);
    if (onProgress) onProgress(i + batch.length, texts.length);
  }
  return out;
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/* ---------------- 导入 ---------------- */

function ingest(abs, id, job) {
  (async () => {
    emit(job, { step: '读取 PDF', pct: 2, message: `正在读取 ${path.basename(abs)}…` });
    const buf = fs.readFileSync(abs);
    const parsed = await pdf(buf, { pagerender: renderPage });
    const pages = parsed.text.split('\u0000PAGEBREAK\u0000').filter((p) => p.trim());

    emit(job, { step: '切分文本', pct: 15, message: `共 ${pages.length} 页，正在按页切分…` });
    const chunks = [];
    const meta = readMeta().find((m) => m.id === id) || {};
    pages.forEach((p, i) => {
      chunks.push(...chunkPage(cleanText(p), i + 1, id, meta.name || path.basename(abs)));
    });
    if (!chunks.length) throw new Error('没有提取到文字，可能是扫描版 PDF，需要先 OCR');

    emit(job, { step: '生成向量', pct: 20, message: `共 ${chunks.length} 段，正在用 bge-m3 生成向量…` });
    const vecs = await embedBatch(chunks.map((c) => c.text), (done, total) => {
      emit(job, {
        pct: 20 + Math.round((done / total) * 74),
        message: `向量生成 ${done}/${total}`,
      });
    });
    chunks.forEach((c, i) => { c.vec = vecs[i]; });

    emit(job, { step: '写入索引', pct: 96, message: '正在写入本地索引…' });
    store.writeJSON(path.join(DIR, id + '.json'), { id, chunks });
    patchMeta(id, {
      status: 'done',
      pages: pages.length,
      chunks: chunks.length,
      chars: chunks.reduce((a, c) => a + c.text.length, 0),
      error: null,
    });
    invalidate();
    emit(job, {
      step: '完成', status: 'done', pct: 100,
      message: `完成：${pages.length} 页，${chunks.length} 段`,
    });
  })().catch((err) => {
    patchMeta(id, { status: 'error', error: err.message });
    emit(job, { status: 'error', error: err.message, message: `导入失败：${err.message}` });
  });
}

function addFromPath(filePath, displayName) {
  const abs = path.resolve(String(filePath || ''));
  if (!abs.toLowerCase().endsWith('.pdf')) throw new Error('只支持 PDF 文件');
  if (!fs.existsSync(abs)) throw new Error('文件不存在：' + abs);

  const list = readMeta();
  const dup = list.find((m) => m.sourcePath === abs && m.status !== 'error');
  if (dup) return { id: dup.id, jobId: null, duplicate: true };

  const id = crypto.randomUUID().slice(0, 8);
  const entry = {
    id,
    name: String(displayName || path.basename(abs)),
    sourcePath: abs,
    status: 'running',
    pages: 0,
    chunks: 0,
    chars: 0,
    createdAt: new Date().toISOString(),
    error: null,
  };
  list.push(entry);
  writeMeta(list);
  const job = createJob();
  ingest(abs, id, job);
  return { id, jobId: job.id, duplicate: false };
}

/* ---------------- 检索与状态 ---------------- */

function loadIndex() {
  if (indexCache) return indexCache;
  const chunks = [];
  for (const m of readMeta()) {
    if (m.status !== 'done') continue;
    const j = store.readJSON(path.join(DIR, m.id + '.json'), null);
    if (!j || !Array.isArray(j.chunks)) continue;
    for (const c of j.chunks) {
      chunks.push({ id: c.id, manual: c.manual, page: c.page, text: c.text, vec: c.vec });
    }
  }
  indexCache = { chunks };
  return indexCache;
}

async function search(question, topK = 5) {
  const idx = loadIndex();
  if (!idx.chunks.length || !question) return [];
  const qv = (await embedBatch([String(question).slice(0, 1200)]))[0];
  if (!qv) return [];

  const scored = idx.chunks.map((c) => ({ ...c, score: cosine(qv, c.vec) }));
  scored.sort((a, b) => b.score - a.score);

  const seen = new Set();
  const out = [];
  for (const c of scored) {
    const key = c.manual + '#' + c.page;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ manual: c.manual, page: c.page, text: c.text, score: Number(c.score.toFixed(4)) });
    if (out.length >= topK) break;
  }
  return out;
}

async function engineStatus() {
  const done = readMeta().filter((m) => m.status === 'done');
  let ready = false;
  try {
    const r = await fetch(OLLAMA_ROOT + '/api/tags', { signal: AbortSignal.timeout(1500) });
    if (r.ok) {
      const j = await r.json();
      ready = (j.models || []).some((m) => String(m.name).startsWith(EMBED_MODEL));
    }
  } catch {}
  return {
    ready,
    model: EMBED_MODEL,
    docs: done.length,
    chunks: loadIndex().chunks.length,
  };
}

function list() {
  return readMeta().map((m) => ({
    id: m.id,
    name: m.name,
    status: m.status,
    pages: m.pages || 0,
    chunks: m.chunks || 0,
    chars: m.chars || 0,
    createdAt: m.createdAt,
    error: m.error || null,
  }));
}

function remove(id) {
  const list = readMeta();
  const next = list.filter((m) => m.id !== id);
  if (next.length === list.length) return false;
  writeMeta(next);
  try { fs.unlinkSync(path.join(DIR, id + '.json')); } catch {}
  invalidate();
  return true;
}

module.exports = {
  DIR, UPLOAD_DIR, EMBED_MODEL,
  list, addFromPath, remove, search, engineStatus,
  createJob, getJob,
};
