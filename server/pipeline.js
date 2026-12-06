const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { courseDir, readJSON, writeJSON, readSettings, videoFileFor } = require('./store');
const { parseTarget, fetchView, fetchSubtitles, downloadVideo, probeVideo } = require('./bili');
const { chat, extractJSON } = require('./llm');
const { asrBin } = require('./py');

/* ---------------- 任务与进度 ---------------- */

const jobs = new Map();

function createJob(meta) {
  const job = {
    id: crypto.randomUUID().slice(0, 8),
    step: 'init',
    pct: 0,
    message: '准备中…',
    status: 'running',
    error: null,
    logs: [],
    courseId: meta.courseId,
    subs: new Set(),
  };
  jobs.set(job.id, job);
  return job;
}

function emit(job, patch) {
  Object.assign(job, patch);
  const payload = {
    step: job.step, pct: job.pct, message: job.message,
    status: job.status, error: job.error, logs: job.logs.slice(-8), courseId: job.courseId,
  };
  for (const res of job.subs) {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }
}

function log(job, line) {
  job.logs.push(line);
  emit(job, {});
}

/* ---------------- 工具 ---------------- */

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
    : `${m}:${String(ss).padStart(2, '0')}`;
}

/** 把逐句字幕合并成 ~25 秒 / 120 字的块，便于喂给模型 */
function toBlocks(segments, span = 25, maxChars = 120) {
  const blocks = [];
  let cur = null;
  for (const seg of segments) {
    if (!cur) {
      cur = { start: seg.start, end: seg.end, text: seg.text };
      continue;
    }
    const tooLong = seg.end - cur.start > span || (cur.text + seg.text).length > maxChars;
    const gap = seg.start - cur.end > 4;
    if (tooLong || gap) {
      blocks.push(cur);
      cur = { start: seg.start, end: seg.end, text: seg.text };
    } else {
      cur.text += seg.text;
      cur.end = seg.end;
    }
  }
  if (cur) blocks.push(cur);
  return blocks;
}

function transcriptText(blocks) {
  return blocks.map((b) => `[${fmtTime(b.start)}] ${b.text}`).join('\n');
}

function ffmpegExtract(videoPath, audioPath, onLog) {
  return new Promise((resolve, reject) => {
    const args = ['-y', '-i', videoPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', audioPath];
    const child = spawn('ffmpeg', args, { windowsHide: true });
    let err = '';
    child.stderr.on('data', (d) => {
      err += d.toString();
      if (onLog) onLog(d.toString());
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(audioPath) : reject(new Error('提取音轨失败：' + err.slice(-300)))));
  });
}

function runAsr(audioPath, outPath, model, onProgress) {
  return new Promise((resolve, reject) => {
    const bin = asrBin();
    if (!bin) {
      return reject(new Error('没有找到装了 faster-whisper 的 Python。请在命令行运行：pip install faster-whisper "av<19"'));
    }
    const pyDir = process.env.STUDYMATE_PY_DIR || path.join(__dirname, '..', 'python');
    const args = [path.join(pyDir, 'asr.py'), '--audio', audioPath, '--out', outPath, '--model', model, '--lang', 'zh'];
    const child = spawn(bin, args, {
      windowsHide: true,
      env: { ...process.env, HF_ENDPOINT: 'https://hf-mirror.com', HF_HUB_DISABLE_XET: '1', PYTHONIOENCODING: 'utf-8' },
    });
    let err = '';
    const handle = (text) => {
      err += text;
      const lines = text.split('\n');
      for (const line of lines) {
        const m = line.match(/PROGRESS\s+(\d+)/);
        if (m && onProgress) onProgress(Number(m[1]));
      }
    };
    child.stdout.on('data', (d) => handle(d.toString()));
    child.stderr.on('data', (d) => handle(d.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(outPath);
      else reject(new Error('语音转写失败：' + err.split('\n').filter((x) => x.trim() && !x.startsWith('PROGRESS')).slice(-4).join(' ')));
    });
  });
}

/* ---------------- 讲义生成 ---------------- */

const OUTLINE_SYSTEM = '你是一位资深课程设计师，擅长把一节课拆成学生能跟着走的学习地图。你只输出 JSON。';

function outlinePrompt({ title, owner, duration, transcript, part }) {
  return `为下面这节课制作「学习地图」，学生会一边看视频一边对照它。

视频标题：${title}
讲师/UP主：${owner}
总时长：${fmtTime(duration)}（${Math.round(duration)} 秒）
${part ? `这是分片 ${part.index}/${part.total}，只覆盖 ${fmtTime(part.start)} - ${fmtTime(part.end)} 这一段。` : ''}

字幕（每行开头是时间戳）：
${transcript}

只输出 JSON，不要任何解释：
{
  "oneLine": "一句话说清这节课解决了什么问题（不超过30字）",
  "level": "入门 / 进阶 / 硬核",
  "prerequisites": ["看之前最好知道的概念，最多3条"],
  "chapters": [
    {
      "title": "章节标题，8-16字，说清这一段在干什么",
      "start": 0,
      "end": 300,
      "summary": "这一段讲了什么，2-3句，要具体，不要空话",
      "points": ["要点，最多4条，每条一句话，带具体方法或结论"],
      "concepts": [{"term": "术语", "def": "一句大白话解释"}],
      "pitfalls": ["学生最容易卡住或搞混的地方，1-2条"],
      "ask": ["看完这段最该追问的问题，1-2条"]
    }
  ],
  "takeaways": ["整节课最重要的3条结论"]
}

硬性要求：
1. 章节 ${part ? '4-7' : '4-12'} 个；${part ? `首章 start=${Math.round(part.start)}，末章 end=${Math.round(part.end)}` : `首章 start=0，末章 end=${Math.round(duration)}`}；章节首尾相接，不留空档、不重叠。
2. start/end 必须是整数秒，严格递增，且必须落在 ${part ? `${Math.round(part.start)} 到 ${Math.round(part.end)}` : `0 到 ${Math.round(duration)}`} 之间。
3. 章节边界落在话题真正切换的地方（老师换问题、换例子、下结论时），不要机械等分。
4. 只写视频里真实讲到的内容；字幕听不清或缺失的地方，不要编造。
5. concepts 只收这段里真正出现的术语，没有就给空数组。`;
}

async function buildOutline(job, { title, owner, duration, segments }) {
  const blocks = toBlocks(segments);
  const full = transcriptText(blocks);
  const MAX = 14000;

  let outline;
  if (full.length <= MAX) {
    log(job, `字幕 ${full.length} 字，一次性生成讲义…`);
    const text = await chat({
      messages: [
        { role: 'system', content: OUTLINE_SYSTEM },
        { role: 'user', content: outlinePrompt({ title, owner, duration, transcript: full }) },
      ],
      temperature: 0.3,
      maxTokens: 6000,
    });
    outline = extractJSON(text);
  } else {
    // 长视频：按时间切段，每段单独做小地图，最后按真实时间偏移合并
    const chunks = [];
    let cur = { blocks: [], chars: 0 };
    for (const b of blocks) {
      cur.blocks.push(b);
      cur.chars += b.text.length + 8;
      if (cur.chars >= MAX) {
        chunks.push(cur);
        cur = { blocks: [], chars: 0 };
      }
    }
    if (cur.blocks.length) chunks.push(cur);
    chunks.forEach((c) => {
      c.start = c.blocks[0].start;
      c.end = c.blocks[c.blocks.length - 1].end;
      c.text = transcriptText(c.blocks);
    });

    log(job, `字幕较长（${full.length} 字），分 ${chunks.length} 段生成后再合并…`);

    const parts = [];
    for (let i = 0; i < chunks.length; i++) {
      const ck = chunks[i];
      emit(job, { pct: 80 + Math.round((i / chunks.length) * 12), message: `生成第 ${i + 1}/${chunks.length} 段讲义…` });
      const text = await chat({
        messages: [
          { role: 'system', content: OUTLINE_SYSTEM },
          { role: 'user', content: outlinePrompt({ title, owner, duration, transcript: ck.text, part: { index: i + 1, total: chunks.length, start: ck.start, end: ck.end } }) },
        ],
        temperature: 0.3,
        maxTokens: 4000,
      });
      const part = extractJSON(text);

      // 模型可能给了相对时间（从 0 开始），按本段起点补回真实时间
      const chs = (part.chapters || []).map((c) => {
        let s = Number(c.start) || 0;
        let e = Number(c.end) || 0;
        if (isRelativeTime(c, ck)) {
          s = ck.start + s;
          e = ck.start + e;
        }
        return { ...c, start: Math.max(ck.start, Math.min(s, ck.end)), end: Math.max(ck.start, Math.min(e, ck.end)) };
      });
      parts.push({ ...part, chapters: chs });
    }

    outline = {
      oneLine: parts[0].oneLine,
      level: parts[0].level,
      prerequisites: [...new Set(parts.flatMap((p) => p.prerequisites || []))].slice(0, 4),
      chapters: parts.flatMap((p) => p.chapters || []),
      takeaways: [...new Set(parts.flatMap((p) => p.takeaways || []))].slice(0, 5),
    };
  }

  return normalizeOutline(outline, duration, segments);
}

/** 本段不是从 0 开始，但章节又都落在段首之前 → 模型用的是相对时间 */
function isRelativeTime(ch, ck) {
  const s = Number(ch.start) || 0;
  return ck.start > 30 && s < ck.start;
}

function normalizeOutline(outline, duration, segments) {
  let chapters = Array.isArray(outline.chapters) ? outline.chapters : [];
  if (!chapters.length) throw new Error('模型没有生成有效章节，请重试');

  chapters = chapters
    .map((c) => ({
      title: String(c.title || '未命名章节').trim(),
      start: Math.max(0, Math.round(Number(c.start) || 0)),
      end: Math.min(Math.round(duration), Math.round(Number(c.end) || 0)),
      summary: String(c.summary || '').trim(),
      points: (c.points || []).map(String).filter(Boolean).slice(0, 6),
      concepts: (c.concepts || []).filter((x) => x && x.term).map((x) => ({ term: String(x.term), def: String(x.def || '') })).slice(0, 6),
      pitfalls: (c.pitfalls || []).map(String).filter(Boolean).slice(0, 3),
      ask: (c.ask || []).map(String).filter(Boolean).slice(0, 3),
    }))
    .sort((a, b) => a.start - b.start);

  // 时间戳可信度检查：重复起点太多说明模型给的时间没用
  const distinct = new Set(chapters.map((c) => c.start)).size;
  const untrusted = distinct < chapters.length * 0.7 || chapters[chapters.length - 1].start > duration * 0.98;

  if (untrusted) {
    // 按章节数均分，至少保证每章能点得到
    const step = duration / chapters.length;
    chapters.forEach((c, i) => {
      c.start = Math.round(i * step);
      c.end = Math.round((i + 1) * step);
    });
  } else {
    // 修正时间轴：首章从 0 开始，章节首尾相接，末章到结尾
    chapters[0].start = 0;
    for (let i = 0; i < chapters.length; i++) {
      chapters[i].end = i < chapters.length - 1 ? chapters[i + 1].start : Math.round(duration);
      if (chapters[i].end <= chapters[i].start) chapters[i].end = chapters[i].start + 1;
    }
  }

  // 合并碎章：分段合并时接缝处常出现几秒钟的章节，并进前一章
  const minLen = Math.max(30, Math.min(120, Math.floor(duration / 40)));
  const merged = [];
  for (const c of chapters) {
    const prev = merged[merged.length - 1];
    if (prev && c.end - c.start < minLen) {
      prev.end = Math.max(prev.end, c.end);
      prev.points = [...new Set([...prev.points, ...c.points])].slice(0, 6);
      if (c.concepts?.length) {
        const seen = new Set(prev.concepts.map((x) => x.term));
        prev.concepts = [...prev.concepts, ...c.concepts.filter((x) => !seen.has(x.term))].slice(0, 6);
      }
    } else {
      merged.push({ ...c });
    }
  }
  chapters = merged;
  chapters[chapters.length - 1].end = Math.round(duration);
  chapters.forEach((c, i) => { c.id = i + 1; });

  // 每章挂上原文字幕条数，便于前端显示
  for (const c of chapters) {
    c.segCount = segments.filter((s) => s.start >= c.start && s.start < c.end).length;
  }

  return {
    oneLine: String(outline.oneLine || '').trim(),
    level: String(outline.level || '').trim(),
    prerequisites: (outline.prerequisites || []).map(String).filter(Boolean).slice(0, 4),
    takeaways: (outline.takeaways || []).map(String).filter(Boolean).slice(0, 5),
    chapters,
    generatedAt: new Date().toISOString(),
  };
}

/* ---------------- 粘贴文稿解析 ---------------- */

function tcToSec(tc) {
  const parts = tc.replace(',', '.').split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

/** 解析粘贴进来的字幕/文稿：支持 SRT、VTT、[mm:ss] 行、纯文本 */
function parsePasted(text, duration) {
  const raw = String(text || '').replace(/\r/g, '').trim();
  if (!raw) return [];

  // SRT / VTT
  if (/\d{1,2}:\d{2}(:\d{2})?[,.]\d{1,3}\s*-->/i.test(raw)) {
    const blocks = raw.split(/\n\s*\n/);
    const out = [];
    for (const b of blocks) {
      const m = b.match(/(\d{1,2}:\d{2}(?::\d{2})?[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[,.]\d{1,3})/);
      if (!m) continue;
      const body = b.split('\n').filter((l) => !/-->/.test(l) && !/^\d+$/.test(l.trim()) && !/^WEBVTT/i.test(l)).join(' ').trim();
      if (body) out.push({ start: tcToSec(m[1]), end: tcToSec(m[2]), text: body });
    }
    if (out.length) return out;
  }

  // [mm:ss] 或 mm:ss 开头
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const stamped = lines.filter((l) => /^\[?\d{1,2}:\d{2}(:\d{2})?\]?\s/.test(l));
  if (stamped.length > lines.length * 0.6) {
    return stamped.map((l, i) => {
      const m = l.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*(.*)$/);
      const start = tcToSec(m[1]);
      const nextLine = stamped[i + 1];
      const nextStart = nextLine ? tcToSec(nextLine.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?)/)[1]) : Math.min(duration || start + 30, start + 30);
      return { start, end: nextStart, text: m[2].trim() };
    }).filter((s) => s.text);
  }

  // 纯文本：按句切，平均铺满时长
  const sentences = raw
    .replace(/\n+/g, '\n')
    .split(/(?<=[。！？；!?;\n])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
  if (!sentences.length) return [];
  const total = duration || sentences.length * 5;
  const per = total / sentences.length;
  return sentences.map((s, i) => ({
    start: Math.round(i * per * 10) / 10,
    end: Math.round((i + 1) * per * 10) / 10,
    text: s.replace(/\n/g, ' '),
  }));
}

/* ---------------- 主流程 ---------------- */

async function ingest({ input, quality, skipVideo, asrModel, forceAsr, manualText, ignoreProxy }, job) {
  if (!job) job = createJob({ courseId: 'pending' });
  let dir = null;
  let meta = null;

  try {
  const target = await parseTarget(input);

  let bvid, page, aid, cid, title, owner, duration, cover, pagesInfo;
  meta = { source: target.type, input };

  if (target.type === 'bili') {
    emit(job, { step: 'meta', pct: 4, message: '解析视频信息…' });
    const view = await fetchView(target);
    bvid = view.bvid;
    page = target.page || 1;
    const pageData = (view.pages || []).find((p) => p.page === page) || view.pages[0];
    aid = view.aid;
    cid = pageData.cid;
    title = view.pages.length > 1 ? `${view.title} · P${page} ${pageData.part}` : view.title;
    owner = view.owner?.name || '';
    duration = pageData.duration;
    cover = view.pic;
    pagesInfo = (view.pages || []).map((p) => ({ page: p.page, part: p.part, duration: p.duration }));
    meta = { ...meta, bvid, page, aid, cid, title, owner, duration, cover, pages: pagesInfo };
  } else {
    title = path.basename(target.file);
    owner = '本地文件';
    duration = 0;
    meta = { ...meta, title, owner, videoPath: target.file };
  }

  const courseId = target.type === 'bili' ? `${bvid}_p${page}` : 'local_' + crypto.createHash('md5').update(target.file).digest('hex').slice(0, 8);
  meta.id = courseId;
  meta.createdAt = new Date().toISOString();
  meta.status = 'processing';
  meta.quality = quality || 720;
  meta.hasLocalVideo = !skipVideo || target.type === 'local';

  dir = courseDir(courseId);
  writeJSON(path.join(dir, 'meta.json'), meta);
  job.courseId = courseId;
  emit(job, { step: 'meta', pct: 8, message: `已识别：${title}` });
  log(job, `《${title}》 ${fmtTime(duration)}`);

    /* --- 1. 字幕 --- */
    let segments = [];
    let subtitleRejected = false;
    if (manualText) {
      emit(job, { step: 'subtitle', pct: 14, message: '解析你粘贴的字幕…' });
      segments = parsePasted(manualText, duration);
      if (!segments.length) throw new Error('粘贴的内容里没解析出文字');
      log(job, `使用粘贴字幕 ${segments.length} 句`);
    } else if (target.type === 'bili' && !forceAsr) {
      emit(job, { step: 'subtitle', pct: 14, message: '尝试获取 B站字幕…' });
      segments = await fetchSubtitles(aid, cid, readSettings().sessdata);

      // 校验：字幕必须覆盖住视频时长，否则多半是接口给了别的视频的字幕
      if (segments.length && duration > 300) {
        const last = segments[segments.length - 1].end || segments[segments.length - 1].start;
        const cov = last / duration;
        if (cov < 0.5) {
          subtitleRejected = true;
          log(job, `⚠ B站返回的字幕只覆盖到 ${fmtTime(last)}（视频 ${fmtTime(duration)}），内容对不上，已弃用`);
          segments = [];
        } else {
          log(job, `拿到 B站字幕 ${segments.length} 句（覆盖 ${Math.round(cov * 100)}%）`);
        }
      } else if (segments.length) {
        log(job, `拿到 B站字幕 ${segments.length} 句`);
      } else {
        log(job, '该视频没有公开字幕，改用本地语音识别');
      }
    }

    /* --- 2. 视频 --- */
    let videoPath = meta.videoPath || null;
    if (target.type === 'bili' && !skipVideo) {
      // 视频放哪儿由设置里的「视频存放位置」决定，留空就跟讲义放一起
      videoPath = videoFileFor(courseId);
      if (path.dirname(videoPath) !== path.resolve(dir)) {
        log(job, `视频保存到：${path.dirname(videoPath)}`);
      }
      const existed = fs.existsSync(videoPath) && fs.statSync(videoPath).size > 1024 * 1024;
      let needDownload = !existed;
      if (existed) {
        const info = await probeVideo(videoPath);
        if (info && info.codec && info.codec !== 'h264') {
          log(job, `已有视频是 ${info.codec} 编码，浏览器放不了（会黑屏），重新下载 H.264 版本`);
          needDownload = true;
        } else {
          log(job, '已有视频，跳过下载');
        }
      }
      if (needDownload) {
        emit(job, { step: 'download', pct: 16, message: `下载视频（${quality || 720}P）…` });
        await downloadVideo({
          bvid, page, quality: quality || 720, outFile: videoPath,
          ignoreProxy: !!ignoreProxy,
          onLog: (m) => log(job, m),
          onProgress: (pct) => {
            emit(job, { pct: 16 + Math.round((pct / 100) * 26), message: `下载视频 ${pct.toFixed(0)}%` });
          },
        });
        const info = await probeVideo(videoPath);
        if (info && info.codec && info.codec !== 'h264') {
          log(job, `⚠ 这个视频只有 ${info.codec} 编码，浏览器可能放不了画面`);
        } else {
          log(job, `视频下载完成（${info ? info.width + 'x' + info.height + ' ' + info.codec : ''}）`);
        }
      }
      meta.videoPath = videoPath;
      meta.videoCodec = (await probeVideo(videoPath))?.codec || '';
    } else if (target.type === 'bili') {
      log(job, '已选择不下载视频，使用 B站官方播放器');
    }

    /* --- 3. 语音识别 --- */
    if (!segments.length) {
      if (!videoPath) throw new Error('这个视频没有字幕，又没下载视频，无法转写。请取消「不下载视频」后重试。');
      if (!asrBin()) {
        const why = subtitleRejected
          ? 'B站返回的字幕和视频对不上（已被丢弃）'
          : '这个视频拿不到字幕';
        throw new Error(`${why}，本机也还没装语音识别。三个办法：① 重新试一次（B站接口偶发串号）；② 安装语音识别：setup-asr.bat；③ 直接把字幕或文稿粘进来，我照样能备课。`);
      }
      const audioPath = path.join(dir, 'audio.wav');
      emit(job, { step: 'audio', pct: 44, message: '提取音轨…' });
      await ffmpegExtract(videoPath, audioPath);
      emit(job, { step: 'asr', pct: 48, message: `语音识别中（模型 ${asrModel || 'small'}，首次需下载模型）…` });
      const asrOut = path.join(dir, 'asr.json');
      await runAsr(audioPath, asrOut, asrModel || 'small', (p) => {
        emit(job, { pct: 48 + Math.round(p * 0.3), message: `语音识别 ${p}%` });
      });
      const asr = readJSON(asrOut, { segments: [] });
      segments = asr.segments || [];
      try { fs.unlinkSync(audioPath); } catch {}
      if (!segments.length) throw new Error('没有识别出语音内容，这个视频可能是纯音乐或无人声');
      log(job, `转写完成，共 ${segments.length} 句`);
      if (!duration) duration = asr.duration || (segments[segments.length - 1]?.end || 0);
    }

    writeJSON(path.join(dir, 'transcript.json'), { duration, segments });

    /* --- 4. 讲义 --- */
    emit(job, { step: 'outline', pct: 80, message: 'AI 正在通读并整理学习地图…' });
    const outline = await buildOutline(job, { title, owner, duration, segments });
    writeJSON(path.join(dir, 'outline.json'), outline);
    log(job, `讲义完成，共 ${outline.chapters.length} 章`);

    meta.duration = duration;
    meta.status = 'done';
    writeJSON(path.join(dir, 'meta.json'), meta);

    emit(job, { step: 'done', pct: 100, message: '准备完成，开始学习吧', status: 'done' });
    return { courseId, job };
  } catch (err) {
    if (meta && dir) {
      meta.status = 'failed';
      meta.error = err.message;
      writeJSON(path.join(dir, 'meta.json'), meta);
    }
    emit(job, { step: 'error', status: 'error', error: err.message, message: err.message });
    throw err;
  }
}

/* ---------------- 全课导读 ---------------- */

function buildOverviewContext({ course, outline }) {
  const map = outline.chapters.map((c) => {
    const pts = (c.points || []).slice(0, 3).map((p) => `  · ${p}`).join('\n');
    return `第 ${c.id} 章「${c.title}」(${fmtTime(c.start)}-${fmtTime(c.end)})\n  ${c.summary}\n${pts}`;
  }).join('\n\n');

  const system = `你是《${course.title}》这门课的助教。学生还没开始看，要先花 3 分钟把整门课的地图装进脑子里，这样看的时候才不会跑偏。

课程一句话：${outline.oneLine}
前置知识：${(outline.prerequisites || []).join('、') || '无特别要求'}
章节与要点：
${map}

请输出一份「开课导读」，严格按这个结构，不要客套：
### 这门课在解决什么问题
两句话说清，要具体，不要"本课介绍了…"这种废话。

### 主线是怎么走的
用一条因果链说明各章之间的关系（A 导致 B，所以要讲 C），可以画一张 mermaid flowchart TD（节点不超过 6 个，每条文字不超过 10 字），图后用一句话点明主线。

### 哪几处最容易卡住
挑 2 处，说明为什么容易卡、卡住时会有什么表现。

### 看的时候盯住这三件事
3 条具体建议，每条一句话，可执行。

总长度控制在 500 字以内。`;

  return { system, chapter: outline.chapters[0], nearText: '' };
}

/* ---------------- 提问上下文 ---------------- */

function buildAskContext({ course, outline, segments, t, question }) {
  const cur = outline.chapters.find((c) => t >= c.start && t < c.end) || outline.chapters[0];
  const idx = outline.chapters.indexOf(cur);
  const prev = outline.chapters[idx - 1];
  const next = outline.chapters[idx + 1];

  const near = segments.filter((s) => s.start >= t - 90 && s.start <= t + 60);
  const nearText = near.map((s) => `${s.start === Math.floor(s.start) ? fmtTime(s.start) : fmtTime(s.start)} ${s.text}`).join('\n');

  const map = outline.chapters.map((c) => `${c.id}. [${fmtTime(c.start)}] ${c.title}`).join('\n');

  const system = `你是《${course.title}》这门课的助教。学生正在跟着${course.owner ? '「' + course.owner + '」的' : ''}视频学习，此刻播放到 ${fmtTime(t)}，位于第 ${cur.id} 章「${cur.title}」。

你的任务不是重讲整门课，而是把他此刻卡住的那一小块讲透。

回答规则：
1. 先用一句话点明「老师此刻在讲什么」，再开始解释。
2. 结论先行，短句分点。不要客套话、不要复述问题。
3. 用学生已经会的东西做类比；如果依赖前置概念，先用一句话补上再往下讲。
4. 当关系、流程、结构、对比用文字讲不清时，主动画图，不要只写文字：
   - 流程/结构/因果/对比 → 用 \`\`\`mermaid 代码块（flowchart TD、graph LR、sequenceDiagram、mindmap 之一）
   - 曲线/坐标/几何/示意 → 用 \`\`\`svg 代码块（viewBox="0 0 640 360"，浅色背景 #FBFAF7，深色字 #1F2937，不要外链字体和图片）
   图的规模要小：mermaid 节点不超过 7 个、文字每条不超过 12 字，优先纵向 flowchart TD（显示面板较窄）。
   图后必须用一句话说明「这张图怎么看」。
5. 学生问「为什么」时，要追到原理，不要只给结论。
6. 不确定或视频里没讲到的，直接说「视频这里没展开」，不要编。
7. 前面的对话只用来理解你的追问。如果对话里出现和上面讲义、原话不一致的内容（比如之前基于错误字幕聊过），一律以讲义和原话为准，并简短纠正。

课程全局地图（用于回答"这在整个课里是什么位置"）：
${map}

本章讲义：
标题：${cur.title}
概要：${cur.summary}
要点：${(cur.points || []).map((p, i) => `\n  ${i + 1}) ${p}`).join('')}
${(cur.concepts || []).length ? `概念：${cur.concepts.map((c) => `${c.term}（${c.def}）`).join('；')}` : ''}
${(cur.pitfalls || []).length ? `易错点：${cur.pitfalls.join('；')}` : ''}
${prev ? `上一章：「${prev.title}」— ${prev.summary}` : ''}
${next ? `下一章：「${next.title}」— ${next.summary}` : ''}

学生此刻附近的原话（老师 ${fmtTime(t)} 前后）：
${nearText || '（这一段没有可用字幕）'}`;

  return { system, chapter: cur, nearText };
}

module.exports = { ingest, createJob, jobs, buildAskContext, buildOverviewContext, fmtTime, toBlocks, transcriptText, normalizeOutline, buildOutline, parsePasted, emit };
