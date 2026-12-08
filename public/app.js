/* AiMate · 前端 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const state = {
  course: null,
  courseId: null,
  t: 0,
  history: [],
  streaming: false,
  autoScroll: true,
  chatStick: true,
  mermaidReady: false,
  attachments: { images: [], audio: null },
  biliMe: null,
};

/* ---------------- 基础工具 ---------------- */

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2400);
}

async function api(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    let msg = `请求失败 ${res.status}`;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

/* ---------------- 视图切换 ---------------- */

function show(view) {
  ['home', 'progress', 'study'].forEach((v) => $('#view-' + v).classList.toggle('hidden', v !== view));
  $('#btnExport').style.display = view === 'study' ? '' : 'none';
  if (view !== 'study') $('#topTitle').textContent = '';
}

/* ---------------- 首页 ---------------- */

async function renderHome() {
  show('home');
  const list = await api('/api/courses');
  const box = $('#courseList');
  if (!list.length) {
    box.innerHTML = `<div class="empty" style="grid-column:1/-1">还没有课。粘贴一个 B站 链接，让 AI 先替你看一遍。</div>`;
    return;
  }
  box.innerHTML = list.map((c) => `
    <div class="course-card" data-id="${c.id}" role="button" tabindex="0">
      ${c.cover ? `<img class="course-cover" src="${esc(c.cover)}" referrerpolicy="no-referrer" />` : `<div class="course-cover"></div>`}
      <div class="course-info">
        <h3>${esc(c.title)}</h3>
        <div class="course-meta">
          <span>${c.chapterCount} 章</span>
          <span>·</span>
          <span>${fmt(c.duration)}</span>
          ${c.noteCount ? `<span>·</span><span>${c.noteCount} 条笔记</span>` : ''}
          ${c.hasVideo ? `<span class="chip chip-line" title="视频已下载到本机">已下载 ${fmtSize(c.videoSize)}</span>` : '<span class="chip chip-line">在线播放</span>'}
          ${c.status === 'processing' ? '<span class="chip chip-warm">备课中</span>' : ''}
          ${c.status === 'failed' ? '<span class="chip chip-warm">失败</span>' : ''}
        </div>
        ${c.progress ? `<div class="progress-line"><i style="width:${c.progress}%"></i></div>` : ''}
      </div>
      ${c.hasVideo ? `<button class="video-del" data-del-video="${esc(c.id)}" title="删除已下载的视频（讲义、字幕和笔记会保留）">×</button>` : ''}
    </div>`).join('');

  $$('.course-card', box).forEach((el) => {
    el.addEventListener('click', () => openCourse(el.dataset.id));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCourse(el.dataset.id); }
    });
  });
  $$('[data-del-video]', box).forEach((btn) => btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await deleteVideo(btn.dataset.delVideo, false);
  }));
}

function confirmDeleteVideo(info) {
  return new Promise((resolve) => {
    const mask = $('#delVideoMask');
    const target = $('#delVideoTarget');
    const okBtn = $('#btnConfirmDelVideo');
    const cancelBtn = $('#btnCancelDelVideo');
    const title = info.meta?.title || info.title || '这节课';
    target.innerHTML = `${esc(title)}<br/><span style="color:var(--muted);font-size:12px">本机占用 <b>${fmtSize(info.videoSize)}</b> · 文件不可恢复</span>`;
    mask.classList.remove('hidden');

    const finish = (answer) => {
      mask.classList.add('hidden');
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      mask.removeEventListener('click', onMask);
      document.removeEventListener('keydown', onKey);
      resolve(answer);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onMask = (e) => { if (e.target === mask) finish(false); };
    const onKey = (e) => { if (e.key === 'Escape') finish(false); };

    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    mask.addEventListener('click', onMask);
    document.addEventListener('keydown', onKey);
    okBtn.focus();
  });
}

async function deleteVideo(id, fromStudy) {
  let info = { title: '这节课', videoSize: 0 };
  if (fromStudy && state.course && state.courseId === id) {
    info = { title: state.course.meta?.title, videoSize: state.course.videoSize || 0 };
  } else {
    try { info = await api(`/api/courses/${encodeURIComponent(id)}`); } catch {}
  }
  if (!await confirmDeleteVideo(info)) return;

  try {
    const r = await api(`/api/courses/${encodeURIComponent(id)}/video`, { method: 'DELETE' });
    if (fromStudy && state.course && state.courseId === id) {
      state.course.hasVideo = false;
      state.course.videoSize = 0;
      if (state.course.meta) state.course.meta.videoPath = '';
      renderPlayer();
    } else {
      await renderHome();
    }
    toast(`已删除本地视频，释放 ${fmtSize(r.freed)}`);
  } catch (e) {
    toast('删除失败：' + e.message);
  }
}

$('#logoHome').addEventListener('click', () => { if (state.streaming) return; renderHome(); });

/* ---------------- 导入 ---------------- */

$('#btnStart').addEventListener('click', () => startIngest($('#pasteText').value.trim()));
$('#urlInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') startIngest($('#pasteText').value.trim()); });
$('#btnPasteRetry').addEventListener('click', () => {
  const t = $('#pasteRetry').value.trim();
  if (!t) return toast('先粘贴点内容');
  startIngest(t);
});
$('#btnBackHome').addEventListener('click', () => renderHome());

async function startIngest(manualText) {
  const input = $('#urlInput').value.trim() || localStorage.getItem('lastUrl') || '';
  if (!input) return toast('先粘贴一个视频链接');
  localStorage.setItem('lastUrl', input);

  const health = await api('/api/health');
  if (!health.hasKey) return openSettings(true);

  show('progress');
  $('#progTitle').textContent = '正在备课…';
  $('#progSub').textContent = 'AI 正在替你先看一遍这节课';
  $('#progBar').style.width = '0%';
  $('#progBar').style.background = '';
  $('#progLog').textContent = '';
  $('#pasteBox').classList.add('hidden');

  const steps = [
    ['meta', '解析视频信息'],
    ['subtitle', '获取字幕'],
    ['download', '下载视频'],
    ['audio', '提取音轨 / 语音识别'],
    ['outline', 'AI 通读并生成学习地图'],
    ['done', '准备完成'],
  ];
  $('#progSteps').innerHTML = steps.map(([k, label], i) => `<div class="step" data-k="${k}"><span class="dot"></span>${label}</div>`).join('');

  try {
    const { jobId } = await api('/api/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input,
        quality: Number($('#selQuality').value),
        skipVideo: $('#chkNoVideo').checked,
        ignoreProxy: $('#chkNoProxy').checked,
        forceAsr: $('#chkForceAsr').checked,
        asrModel: localStorage.getItem('asrModel') || 'small',
        manualText: manualText || '',
      }),
    });
    watchJob(jobId, steps);
  } catch (err) {
    $('#progTitle').textContent = '出错了';
    $('#progSub').textContent = err.message;
  }
}

function watchJob(jobId, steps) {
  const es = new EventSource(`/api/jobs/${jobId}/events`);
  es.onmessage = (ev) => {
    const d = JSON.parse(ev.data);
    $('#progBar').style.width = Math.min(100, d.pct) + '%';
    if (d.message) $('#progSub').textContent = d.message;
    if (d.logs?.length) $('#progLog').textContent = d.logs.join('\n');

    const alias = { asr: 'audio', subtitle: 'subtitle' };
    const key = alias[d.step] || d.step;
    const curIdx = steps.findIndex(([k]) => k === key);
    $$('#progSteps .step').forEach((el, i) => {
      el.classList.toggle('done', curIdx > i || d.status === 'done');
      el.classList.toggle('active', i === curIdx && d.status === 'running');
    });

    if (d.status === 'done' && d.courseId && d.courseId !== 'pending') {
      es.close();
      setTimeout(() => openCourse(d.courseId), 500);
    }
    if (d.status === 'error') {
      es.close();
      $('#progTitle').textContent = '备课没成功';
      $('#progSub').textContent = d.error || '未知错误';
      $('#progBar').style.background = '#b4530a';
      $('#progLog').textContent = (d.logs || []).join('\n');
      $('#pasteBox').classList.remove('hidden');
    }
  };
  es.onerror = () => es.close();
}

/* ---------------- 打开课程 ---------------- */

async function openCourse(id) {
  state.courseId = id;
  const data = await api(`/api/courses/${id}`);
  state.course = data;
  // 对话历史按「讲义版本」隔离：重新备课后旧对话自动作废，
  // 否则模型会顺着上一版（可能是错的）内容继续答。
  state.chatKey = 'chat:' + id + ':' + (data.outline?.generatedAt || 'x');

  if (data.meta.status === 'processing') {
    show('progress');
    $('#progTitle').textContent = '这节课还在备…';
    $('#progSub').textContent = '稍等一下，AI 正在通读全片';
    return;
  }
  if (!data.outline) {
    show('progress');
    $('#progTitle').textContent = data.meta.status === 'processing' ? '这节课还在备…' : '这节课没生成讲义';
    $('#progSub').textContent = data.meta.error || '可能是字幕缺失或模型调用失败。把文稿粘进来可以重新备课。';
    $('#progBar').style.width = data.meta.status === 'processing' ? '40%' : '0%';
    $('#pasteBox').classList.remove('hidden');
    localStorage.setItem('lastUrl', data.meta.input || '');
    return;
  }

  localStorage.removeItem('chat:' + id); // 旧版本遗留的对话，直接丢掉
  // 丢掉历史上思考占满预算留下的空回复，避免它继续污染上下文
  state.history = (JSON.parse(localStorage.getItem(state.chatKey) || '[]') || [])
    .filter((m) => !(m.role === 'assistant' && !String(m.content || '').trim()));
  state.t = Number(localStorage.getItem('t:' + id) || 0);
  if (data.meta.input && /^https?:/.test(data.meta.input)) localStorage.setItem('lastUrl', data.meta.input);
  $('#topTitle').textContent = data.meta.title;
  show('study');
  applyLayout(layout || defaultLayout());
  renderPlayer();
  if (!localStorage.getItem(LAYOUT_KEY)) applyLayout(defaultLayout()); // 用真实栏高校准一次
  renderSubs();
  renderOutline();
  renderNotes();
  renderChat();
  setTab('outline');
  updateTimeLabel();
}

/* ---------------- 可拖动分隔条 ---------------- */

const LAYOUT_KEY = 'layout:v2';
const LIM = { leftMin: 380, rightMin: 340, playerMin: 170, subsMin: 90 };
let layout = null;

function studyBox() {
  const el = $('#view-study');
  return { w: el.clientWidth, h: el.clientHeight };
}

/** 播放器之外固定占掉的高度：信息栏 + 章节条 + 分隔条 */
function chromeH() {
  const u = document.querySelector('.underbar');
  const s = document.querySelector('#chapterStrip');
  const h = (u ? u.offsetHeight : 0) + (s ? s.offsetHeight : 0) + 7;
  return h > 20 ? h : 110;
}

function defaultLayout() {
  const { w, h } = studyBox();
  const W = w || window.innerWidth;
  const H = h || window.innerHeight - 56;
  const leftW = Math.round(Math.min(W * 0.62, W - 380));
  // 让播放器正好按 16:9 铺满，不留黑边；但最多吃掉 62% 的高度
  const playerH = Math.min((leftW * 9) / 16, Math.round(H * 0.62));
  return { leftW, subsH: Math.round(H - playerH - chromeH()) };
}

function applyLayout(l, save) {
  const { w, h } = studyBox();
  if (!w || !h) { layout = l; return; } // 视图还没显示，等 show('study') 再算
  const leftW = Math.max(LIM.leftMin, Math.min(l.leftW, w - LIM.rightMin - 7));
  const maxSubs = h - LIM.playerMin - chromeH();
  const subsH = Math.max(LIM.subsMin, Math.min(l.subsH, Math.max(LIM.subsMin, maxSubs)));
  layout = { leftW, subsH };
  $('#view-study').style.setProperty('--left-w', leftW + 'px');
  $('.left-col').style.setProperty('--subs-h', subsH + 'px');
  if (save) localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
}

function initLayout() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null'); } catch {}
  applyLayout(saved && saved.leftW > 0 && saved.subsH > 0 ? saved : defaultLayout());
}

function bindSplitter(el, cursor, onDrag) {
  if (!el) return;
  let start = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    start = { x: e.clientX, y: e.clientY, base: { ...layout } };
    el.classList.add('dragging');
    document.body.classList.add('resizing');
    document.body.style.cursor = cursor;
    try { el.setPointerCapture(e.pointerId); } catch {}
  });
  el.addEventListener('pointermove', (e) => {
    if (!start) return;
    onDrag(e.clientX - start.x, e.clientY - start.y, start.base);
  });
  const end = (e) => {
    if (!start) return;
    start = null;
    el.classList.remove('dragging');
    document.body.classList.remove('resizing');
    document.body.style.cursor = '';
    try { el.releasePointerCapture(e.pointerId); } catch {}
    if (layout) localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', () => {
    applyLayout(defaultLayout(), true);
    toast('已恢复默认比例');
  });
}

function playerAspect() {
  const v = $('#video');
  if (v && v.videoWidth && v.videoHeight) return v.videoWidth / v.videoHeight;
  return 16 / 9;
}

bindSplitter($('#splitV'), 'col-resize', (dx, dy, base) => {
  // 拉宽左栏时，按画面比例把字幕区一起收窄，避免视频两边出现黑边
  const { w: W, h: H } = studyBox();
  const leftW = Math.max(LIM.leftMin, Math.min(base.leftW + dx, W - LIM.rightMin - 7));
  const subsH = Math.round(H - leftW / playerAspect() - chromeH());
  applyLayout({ leftW, subsH });
});

bindSplitter($('#splitH'), 'row-resize', (dx, dy, base) => {
  applyLayout({ leftW: base.leftW, subsH: base.subsH - dy });
});

window.addEventListener('resize', () => { if (layout) applyLayout(layout); });

/* ---------------- 播放器 ---------------- */

let videoTimer = null;

const PLAY_MODE_KEY = 'playmode:';

/** 本地 / 在线：记住每节课上次用的是哪种，没下载视频的课自动走在线 */
function currentPlayMode() {
  const { meta, hasVideo } = state.course;
  const saved = localStorage.getItem(PLAY_MODE_KEY + meta.id);
  if (saved === 'online') return 'online';
  if (saved === 'local') return hasVideo ? 'local' : 'online';
  return hasVideo ? 'local' : 'online';
}

function biliPlayerUrl(meta, t, autoplay) {
  const q = new URLSearchParams({
    bvid: meta.bvid,
    p: String(meta.page || 1),
    autoplay: autoplay ? '1' : '0',
    danmaku: '0',
    high_quality: '1',
  });
  if (t > 0) q.set('t', String(Math.floor(t)));
  // 每次换一个参数，绕开 Chromium 对同一个 iframe URL 的导航缓存（偶发 ERR_ABORTED）
  q.set('_cb', String(Date.now()));
  return `https://player.bilibili.com/player.html?${q}`;
}

/** 在线播放器偶发只挂一个空白 about:blank，这里检测并自动重试 */
let onlineGuard = null;
function guardOnlineFrame() {
  clearTimeout(onlineGuard);
  const check = (tries) => {
    const f = $('#biliFrame');
    if (!f || state.playMode !== 'online' || !$('#playerBox').contains(f)) return;
    let blank = false;
    try {
      // 真的跨域加载成功时读 href 会抛异常；能读到 about:blank 说明导航没成
      blank = f.contentWindow.location.href === 'about:blank';
    } catch {
      blank = false;
    }
    if (!blank) return;
    if (tries < 2) {
      f.src = biliPlayerUrl(state.course.meta, state.t, false);
      onlineGuard = setTimeout(() => check(tries + 1), 4000);
      return;
    }
    // 两次都不行，给个能点的出口，别让用户对着黑屏猜
    const box = $('#playerBox');
    if ($('#onlineFail')) return;
    const tip = document.createElement('div');
    tip.className = 'player-error';
    tip.id = 'onlineFail';
    tip.innerHTML = `<div class="pe-in">
      <b>B站播放器这次没加载出来</b>
      <p>网络或 B站 播放器临时抽风，重试通常就好。也可以直接用本地视频（高清）或在浏览器里看。</p>
      <div class="pe-actions">
        <button class="btn btn-primary btn-sm" id="peOnlineRetry">重试在线</button>
        <button class="btn btn-sm" id="peOnlineLocal">切到本地</button>
        <button class="btn btn-sm" id="peOnlineOpen">在浏览器打开</button>
      </div>
    </div>`;
    box.appendChild(tip);
    $('#peOnlineRetry', tip).addEventListener('click', () => { tip.remove(); renderPlayer(); });
    $('#peOnlineLocal', tip).addEventListener('click', () => setPlayMode('local'));
    $('#peOnlineOpen', tip).addEventListener('click', () => {
      const m = state.course.meta;
      window.open(`https://www.bilibili.com/video/${m.bvid}?p=${m.page || 1}`, '_blank', 'noopener');
    });
  };
  onlineGuard = setTimeout(() => check(0), 4000);
}

function playModeSwitch(hasVideo) {
  const mode = state.playMode;
  return `
    <button class="pm-btn ${mode === 'local' ? 'on' : ''}" data-pm="local"
      ${hasVideo ? '' : 'disabled title="这个视频还没下载到本机"'}>本地</button>
    <button class="pm-btn ${mode === 'online' ? 'on' : ''}" data-pm="online"
      ${state.course.meta.bvid ? '' : 'disabled title="没有 B站 视频号，无法在线播放"'}>在线</button>`;
}

function bindPlayMode() {
  $$('#playModeSlot .pm-btn').forEach((b) => {
    b.addEventListener('click', () => setPlayMode(b.dataset.pm));
  });
  const login = $('#btnBiliLogin');
  if (login) {
    renderBiliButton();
    login.addEventListener('click', () => openBiliLogin());
  }
  const quality = $('#btnHd');
  if (quality) {
    quality.addEventListener('click', () => downloadHd(quality));
  }
  const open = $('#btnOpenBili');
  if (open) {
    open.addEventListener('click', () => {
      const m = state.course.meta;
      const url = `https://www.bilibili.com/video/${m.bvid}?p=${m.page || 1}`;
      // 桌面端会被主进程的 setWindowOpenHandler 接管，用系统浏览器打开
      const w = window.open(url, '_blank', 'noopener');
      if (!w) location.href = url;
    });
  }
}

/* ---------------- B站 登录 ---------------- */

let biliLoginTimer = null;
let hdJobSource = null;

/**
 * 下载 1080P 到本地。
 * B站 把第三方嵌入播放器的清晰度锁在 360P（切换接口直接 Permission denied），
 * 想要真高清只能下到本地用「本地」播放。
 */
async function downloadHd(btn) {
  const id = state.courseId;
  if (!id) return;
  btn.disabled = true;
  btn.textContent = '准备中…';
  try {
    const { jobId } = await api(`/api/courses/${encodeURIComponent(id)}/download-hd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ignoreProxy: $('#chkNoProxy').checked }),
    });
    if (hdJobSource) hdJobSource.close();
    hdJobSource = new EventSource(`/api/jobs/${jobId}/events`);
    hdJobSource.onmessage = async (e) => {
      const j = JSON.parse(e.data);
      if (j.status === 'running') {
        btn.textContent = `下载 1080P ${Math.round(j.pct)}%`;
        return;
      }
      hdJobSource.close();
      hdJobSource = null;
      btn.disabled = false;
      btn.textContent = '下载 1080P 到本地';
      if (j.status === 'done') {
        toast('1080P 已下载完成，已切到本地播放');
        await openCourse(id);
        localStorage.setItem(PLAY_MODE_KEY + id, 'local');
        renderPlayer();
      } else {
        toast(j.error || '下载失败');
      }
    };
    hdJobSource.onerror = () => {
      if (hdJobSource) hdJobSource.close();
      hdJobSource = null;
      btn.disabled = false;
      btn.textContent = '下载 1080P 到本地';
    };
  } catch (err) {
    btn.disabled = false;
    btn.textContent = '下载 1080P 到本地';
    toast(err.message);
  }
}

/** 把 cookie 交给 Electron 写进 session（内嵌播放器才认这个登录态） */
async function applyBiliCookies(cookies) {
  if (!cookies || !Object.keys(cookies).length) return false;
  if (window.aimate && window.aimate.setBiliCookies) {
    try { return await window.aimate.setBiliCookies(cookies); } catch { return false; }
  }
  return false; // 网页版没法写第三方 cookie
}

function renderBiliButton() {
  const btn = $('#btnBiliLogin');
  if (!btn) return;
  const me = state.biliMe;
  const hd = $('#btnHd');
  // 没登录下不了 1080P，按钮就别放出来误导人
  if (hd) hd.style.display = me && me.loggedIn ? '' : 'none';
  if (me && me.loggedIn) {
    btn.textContent = me.vip ? `已登录 · ${me.uname || 'B站'}（大会员）` : `已登录 · ${me.uname || 'B站'}`;
    btn.classList.add('bili-chip');
    btn.title = '点一下可以退出登录';
  } else {
    btn.textContent = '登录 B站';
    btn.classList.remove('bili-chip');
    btn.title = '登录后在线播放可以选 1080P';
  }
}

async function loadBiliMe() {
  try {
    const me = await api('/api/bili/me');
    state.biliMe = me;
    if (me.loggedIn) await applyBiliCookies(me.cookies);
  } catch {
    state.biliMe = { loggedIn: false };
  }
  renderBiliButton();
  return state.biliMe;
}

function openBiliLogin() {
  $('#biliLoginMask').classList.remove('hidden');
  if (state.biliMe && state.biliMe.loggedIn) showBiliLoggedIn(state.biliMe);
  else refreshBiliQr();
}

function showBiliLoggedIn(me) {
  clearInterval(biliLoginTimer);
  biliLoginTimer = null;
  $('#biliQr').innerHTML = `<div class="bili-qr-done" style="font-size:42px;line-height:1">✓</div>`;
  const st = $('#biliState');
  st.classList.add('ok');
  st.textContent = `已登录：${me.uname || 'B站账号'}${me.vip ? '（大会员）' : ''}`;
  $('#btnBiliLogout').style.display = '';
  $('#btnBiliRefresh').style.display = 'none';
}

async function refreshBiliQr() {
  clearInterval(biliLoginTimer);
  biliLoginTimer = null;
  $('#btnBiliLogout').style.display = 'none';
  $('#btnBiliRefresh').style.display = '';
  const st = $('#biliState');
  st.classList.remove('ok');
  st.textContent = '正在生成二维码…';
  $('#biliQr').innerHTML = '<div class="qr-skeleton"></div>';
  try {
    const qr = await api('/api/bili/login/qr');
    $('#biliQr').innerHTML = qr.svg;
    st.textContent = '打开 B站 App → 我的 → 扫一扫';
    biliLoginTimer = setInterval(() => pollBili(qr.key), 1500);
  } catch (e) {
    $('#biliQr').innerHTML = '';
    st.textContent = `二维码没生成出来：${e.message}`;
  }
}

async function pollBili(key) {
  try {
    const r = await api('/api/bili/login/poll?key=' + encodeURIComponent(key));
    const st = $('#biliState');
    if (r.status === 'scanned') {
      st.textContent = '已扫码，在手机上点「确认登录」';
    } else if (r.status === 'expired') {
      clearInterval(biliLoginTimer);
      biliLoginTimer = null;
      st.textContent = '二维码过期了，点「刷新二维码」重来';
    } else if (r.status === 'error') {
      clearInterval(biliLoginTimer);
      biliLoginTimer = null;
      st.textContent = r.message || '登录失败，请重试';
    } else if (r.status === 'ok') {
      clearInterval(biliLoginTimer);
      biliLoginTimer = null;
      await applyBiliCookies(r.cookies);
      state.biliMe = { loggedIn: true, uname: r.uname, vip: r.vip, level: r.level };
      renderBiliButton();
      showBiliLoggedIn(state.biliMe);
      toast('B站 已登录，在线播放可以选更高清晰度了');
      // 重载播放器，让 cookie 立刻生效
      if (state.playMode === 'online') setTimeout(() => renderPlayer(), 600);
    }
  } catch {
    /* 网络抖一下就等下一轮 */
  }
}

async function doBiliLogout() {
  try {
    await api('/api/bili/logout', { method: 'POST' });
    if (window.aimate && window.aimate.clearBiliCookies) {
      try { await window.aimate.clearBiliCookies(); } catch {}
    }
    state.biliMe = { loggedIn: false };
    renderBiliButton();
    $('#biliState').classList.remove('ok');
    toast('已退出 B站 登录');
    refreshBiliQr();
    if (state.playMode === 'online') setTimeout(() => renderPlayer(), 400);
  } catch (e) {
    toast(e.message);
  }
}

function closeBiliLogin() {
  clearInterval(biliLoginTimer);
  biliLoginTimer = null;
  $('#biliLoginMask').classList.add('hidden');
}

function setPlayMode(mode) {
  const { hasVideo } = state.course;
  if (mode === state.playMode) return;
  if (mode === 'local' && !hasVideo) {
    toast('这个视频还没下载到本机，先在线看吧');
    return;
  }
  const v = $('#video');
  if (v && v.currentTime > 0) state.t = v.currentTime;
  localStorage.setItem(PLAY_MODE_KEY + state.course.meta.id, mode);
  state.playMode = mode;
  renderPlayer();
  toast(mode === 'local' ? '已切到本地视频：可拖动进度，字幕严格同步' : '已切到 B站在线播放器');
}

function playerError(msg) {
  const box = $('#playerBox');
  if ($('#playerError')) return;
  const el = document.createElement('div');
  el.className = 'player-error';
  el.id = 'playerError';
  el.innerHTML = `
    <div class="pe-in">
      <b>${esc(msg)}</b>
      <p>文件可能被移动、删除，或者声卡/磁盘一时读不出来。可以先用在线播放继续看。</p>
      <div class="pe-actions">
        <button class="btn btn-primary btn-sm" id="peOnline">切到在线播放</button>
        <button class="btn btn-sm" id="peMute">静音重试</button>
        <button class="btn btn-sm" id="peRetry">重试本地</button>
      </div>
    </div>`;
  box.appendChild(el);
  $('#peOnline', el).addEventListener('click', () => setPlayMode('online'));
  $('#peMute', el).addEventListener('click', () => {
    el.remove();
    const v = $('#video');
    if (v) { v.muted = true; v.load(); v.play().catch(() => {}); }
  });
  $('#peRetry', el).addEventListener('click', () => {
    el.remove();
    const v = $('#video');
    if (v) { v.load(); v.play().catch(() => {}); }
  });
}

/**
 * 视频报错时的自救：
 * Chromium 只要音频渲染器抽风（蓝牙耳机断开、独占设备被抢），
 * 整个 <video> 都会变成黑屏 + error，看起来就像「视频坏了」。
 * 这种情况下静音重试一次，先把画面放出来。
 */
function onVideoError(v) {
  const err = v.error;
  const msg = err ? String(err.message || '') : '';
  const audioIssue = /audio/i.test(msg) || (err && err.code === 3);
  if (audioIssue && !v.dataset.mutedRetry) {
    v.dataset.mutedRetry = '1';
    v.muted = true;
    v.load();
    v.play().catch(() => {});
    toast('声卡/耳机好像出了点问题，已临时静音播放（点喇叭可恢复声音）');
    return;
  }
  playerError(
    audioIssue
      ? '音频设备异常，视频放不出来'
      : (err && err.code === 4 ? '本地视频文件读不出来（可能被删除或磁盘断开）' : '本地视频加载失败')
  );
}

function renderPlayer() {
  const { meta, hasVideo } = state.course;
  const box = $('#playerBox');
  const delBtn = $('#btnDelVideo');
  if (delBtn) delBtn.style.display = hasVideo ? '' : 'none';
  if (videoTimer) { clearInterval(videoTimer); videoTimer = null; }
  clearTimeout(onlineGuard);

  state.playMode = currentPlayMode();
  $('#playModeSlot').innerHTML = playModeSwitch(hasVideo);

  if (state.playMode === 'local' && hasVideo) {
    box.innerHTML = `<video id="video" src="/media/${encodeURIComponent(meta.id)}?v=${hasVideo}" controls preload="metadata" playsinline></video>`;
    const v = $('#video');
    v.addEventListener('loadedmetadata', () => {
      if (state.t > 3) v.currentTime = state.t;
      updateTimeLabel();
    });
    v.addEventListener('timeupdate', () => {
      state.t = v.currentTime;
      onTimeUpdate();
    });
    v.addEventListener('pause', saveProgress);
    v.addEventListener('error', () => onVideoError(v));
    videoTimer = setInterval(() => { if (v.paused) saveProgress(); }, 10000);
  } else {
    box.innerHTML = `
      <iframe id="biliFrame" src="${biliPlayerUrl(meta, state.t, false)}"
        allowfullscreen scrolling="no" frameborder="0" referrerpolicy="origin"></iframe>
      <div class="player-foot">
        <span>在线播放（B站官方播放器）· 字幕和讲义仍按时间轴走</span>
        <span class="spacer"></span>
        <button class="btn btn-sm" id="btnHd" style="display:none">下载 1080P 到本地</button>
        <button class="btn btn-sm" id="btnBiliLogin"></button>
        <button class="btn btn-sm" id="btnOpenBili">在浏览器打开</button>
      </div>`;
    if (!hasVideo) {
      // 没下载视频时给个明确说明，避免用户以为「播放器坏了」
      const tip = document.createElement('div');
      tip.className = 'player-tip';
      tip.textContent = '这个视频没有下载到本机，正在用 B站 在线播放。想要本地流畅播放，可以重新导入并下载。';
      box.insertBefore(tip, box.firstChild);
    }
    guardOnlineFrame();
  }
  bindPlayMode();
  renderStrip();
}

function seek(t) {
  const v = $('#video');
  if (v) {
    const apply = () => {
      v.currentTime = t;
      if (v.paused) v.play().catch(() => {});
    };
    if (v.readyState >= 1) apply();
    else v.addEventListener('loadedmetadata', apply, { once: true });
  } else {
    const meta = state.course.meta;
    const frame = $('#biliFrame');
    if (frame) frame.src = biliPlayerUrl(meta, t, true);
    state.t = t;
    onTimeUpdate();
  }
}

$('#btnBack30').addEventListener('click', () => seek(Math.max(0, state.t - 30)));
$('#btnDelVideo').addEventListener('click', () => {
  if (state.courseId) deleteVideo(state.courseId, true);
});

$('#nowSub').addEventListener('click', () => {
  const segs = state.course?.segments || [];
  const i = Number($('#nowSub').dataset.i);
  if (Number.isInteger(i) && segs[i]) {
    seek(segs[i].start);
    const el = $('#nowSub');
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }
});

let saveTimer;
function saveProgress() {
  const v = $('#video');
  if (!v || !v.duration) return;
  const pct = Math.round((v.currentTime / v.duration) * 100);
  localStorage.setItem('t:' + state.courseId, String(Math.floor(v.currentTime)));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch('/api/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courseId: state.courseId, progress: pct }),
    }).catch(() => {});
  }, 2000);
}

function updateTimeLabel() {
  const v = $('#video');
  const dur = v ? v.duration : state.course.meta.duration;
  $('#timeLabel').textContent = `${fmt(state.t)} / ${fmt(dur || 0)}`;
}

let lastChapterId = null;
function onTimeUpdate() {
  updateTimeLabel();
  $('#ctxChip').textContent = '此刻 ' + fmt(state.t);

  const ch = chapterAt(state.t);
  if (ch && ch.id !== lastChapterId) {
    lastChapterId = ch.id;
    $('#ctxChapter').textContent = `第 ${ch.id} 章 · ${ch.title}`;
    $('#curChapterName').textContent = `第 ${ch.id} 章 · ${ch.title}`;
    $$('.chapter').forEach((el) => el.classList.toggle('cur', Number(el.dataset.ch) === ch.id));
    $$('.chapter-seg').forEach((el, i) => {
      el.classList.toggle('cur', i + 1 === ch.id);
      el.classList.toggle('done', i + 1 < ch.id);
    });
  }
  highlightSub();
}

function chapterAt(t) {
  const chs = state.course.outline.chapters;
  return chs.find((c) => t >= c.start && t < c.end) || chs[chs.length - 1];
}

function renderStrip() {
  const chs = state.course.outline.chapters;
  const total = state.course.meta.duration || 1;
  $('#chapterStrip').innerHTML = chs.map((c, i) =>
    `<div class="chapter-seg" data-t="${c.start}" style="flex:${(c.end - c.start) / total}" title="${esc(c.title)}"></div>`
  ).join('');
  $$('.chapter-seg').forEach((el) => el.addEventListener('click', () => seek(Number(el.dataset.t))));
}

/* ---------------- 字幕 ---------------- */

/* 字幕字号：A− / A+ 实时生效，并记住用户的选择 */
const SUB_FONT_MIN = 12;
const SUB_FONT_MAX = 30;
const SUB_FONT_DEFAULT = 15;
const SUB_FONT_KEY = 'aimate.subtitleFontSize';
let subFontPx = SUB_FONT_DEFAULT;

function applySubtitleFont(px, save = true) {
  const n = Math.round(Number(px));
  if (!Number.isFinite(n)) return;
  subFontPx = Math.min(SUB_FONT_MAX, Math.max(SUB_FONT_MIN, n));
  document.documentElement.style.setProperty('--sub-font', `${subFontPx}px`);
  const label = $('#subFontValue');
  if (label) label.textContent = subFontPx;
  if (save) {
    try { localStorage.setItem(SUB_FONT_KEY, String(subFontPx)); } catch {}
  }
}

function initSubtitleFont() {
  let saved = SUB_FONT_DEFAULT;
  try {
    const raw = localStorage.getItem(SUB_FONT_KEY);
    if (raw) saved = Number(raw) || SUB_FONT_DEFAULT;
  } catch {}
  applySubtitleFont(saved, false);
}

$('#subFontMinus')?.addEventListener('click', () => applySubtitleFont(subFontPx - 1));
$('#subFontPlus')?.addEventListener('click', () => applySubtitleFont(subFontPx + 1));
initSubtitleFont();

let subEls = [];
function renderSubs() {
  const segs = state.course.segments || [];
  curSubIdx = -1;
  $('#subsCount').textContent = segs.length ? `${segs.length} 句` : '';
  if (!segs.length) {
    $('#subsList').innerHTML = `<div class="empty">这节课没有字幕。<br/>可以在讲义和提问里学，AI 依然知道每段在讲什么。</div>`;
    subEls = [];
    setIdleSub('这节课没有字幕，按讲义和提问来学即可');
    return;
  }
  $('#subsList').innerHTML = segs.map((s, i) =>
    `<div class="sub" data-i="${i}" data-t="${s.start}"><span class="ts">${fmt(s.start)}</span><span>${esc(s.text)}</span></div>`
  ).join('');
  subEls = $$('#subsList .sub');
  subEls.forEach((el) => el.addEventListener('click', () => {
    state.autoScroll = true; // 点了某句就重新跟随
    seek(Number(el.dataset.t));
  }));
  curSubIdx = -1;
  highlightSub(); // 列表建好后补一次高亮，让信息栏和列表同步

  const panel = $('#subsList');
  if (panel._bound) return;
  panel._bound = true;
  // 只有真实输入才算「用户在翻字幕」，程序自己滚不会打断跟随
  const pause = () => {
    state.autoScroll = false;
    clearTimeout(panel._t);
    panel._t = setTimeout(() => { state.autoScroll = true; }, 4000);
  };
  panel.addEventListener('wheel', pause, { passive: true });
  panel.addEventListener('touchstart', pause, { passive: true });
}

/* 当前这句：固定在信息栏里，不用去列表里找 */
function setNowSub(idx, seg) {
  const el = $('#nowSub');
  if (!el) return;
  el.dataset.i = idx;
  el.classList.remove('idle');
  el.innerHTML = `<span class="txt">${esc(seg.text)}</span>`;
}

function setIdleSub(msg) {
  const el = $('#nowSub');
  if (!el) return;
  delete el.dataset.i;
  el.classList.add('idle');
  el.innerHTML = `<span class="txt">${esc(msg)}</span>`;
}

let curSubIdx = -1;
function highlightSub() {
  const segs = state.course.segments || [];
  if (!segs.length) return;
  let idx = -1;
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].start <= state.t) idx = i; else break;
  }
  if (idx === -1 && state.t <= (segs[0]?.start || 0)) idx = 0;
  if (idx === curSubIdx) return;
  curSubIdx = idx;
  const seg = segs[idx];
  if (seg) setNowSub(idx, seg);
  subEls.forEach((el, i) => el.classList.toggle('cur', i === idx));
  if (idx >= 0 && state.autoScroll) {
    const el = subEls[idx];
    const panel = $('#subsList');
    if (!el || !panel) return;
    const rect = el.getBoundingClientRect();
    const prect = panel.getBoundingClientRect();
    const delta = rect.top - prect.top - panel.clientHeight * 0.42;
    if (Math.abs(delta) > 4) panel.scrollTop += delta;
  }
}

/* ---------------- 讲义 ---------------- */

function renderOutline() {
  const o = state.course.outline;
  const cur = chapterAt(state.t);
  const html = `
    <div class="overview">
      <div class="one">${esc(o.oneLine || '')}</div>
      <div class="meta">
        ${o.level ? `<span class="chip">${esc(o.level)}</span>` : ''}
        <span class="chip chip-line">${o.chapters.length} 章</span>
        ${o.prerequisites?.length ? `<span style="margin-left:2px">前置：${esc(o.prerequisites.join('、'))}</span>` : ''}
      </div>
      <button class="btn btn-sm" id="btnOverview" style="margin-top:10px">先给我 3 分钟导读</button>
    </div>
    ${o.takeaways?.length ? `
      <div class="kv" style="margin-bottom:16px">
        <div class="kv-label">这节课最该带走的</div>
        <ul>${o.takeaways.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>` : ''}
    ${o.chapters.map((c) => `
      <div class="chapter ${c.id === cur.id ? 'cur open' : ''}" data-ch="${c.id}">
        <div class="chapter-head">
          <span class="chapter-num">${c.id}</span>
          <span class="chapter-title">${esc(c.title)}</span>
          <button type="button" class="chapter-time" data-t="${c.start}" title="跳到 ${fmt(c.start)}">${fmt(c.start)}</button>
        </div>
        <div class="chapter-body">
          <p class="summary">${esc(c.summary)}</p>
          ${c.points?.length ? `<div class="kv"><div class="kv-label">要点</div><ul>${c.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
          ${c.concepts?.length ? `<div class="kv"><div class="kv-label">概念</div>${c.concepts.map((x) => `<div class="concept"><b>${esc(x.term)}</b><span>${esc(x.def)}</span></div>`).join('')}</div>` : ''}
          ${c.pitfalls?.length ? c.pitfalls.map((p) => `<div class="pitfall">容易卡住：${esc(p)}</div>`).join('') : ''}
          <div class="ask-row">
            ${(c.ask || []).map((q) => `<button class="ask-chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}
            <button class="ask-chip" data-seek="${c.start}">从这章开头看</button>
          </div>
        </div>
      </div>`).join('')}
  `;
  const panel = $('#panel-outline');
  panel.innerHTML = html;

  $$('.chapter-head', panel).forEach((h) => {
    h.addEventListener('click', () => {
      h.parentElement.classList.toggle('open');
    });
  });
  // 时间戳是独立按钮：只跳转，不展开/收起
  $$('.chapter-time', panel).forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      seek(Number(b.dataset.t));
    });
  });
  $$('.ask-chip[data-q]', panel).forEach((b) => b.addEventListener('click', () => ask(b.dataset.q, 'explain')));
  $$('.ask-chip[data-seek]', panel).forEach((b) => b.addEventListener('click', () => seek(Number(b.dataset.seek))));
  const ov = $('#btnOverview', panel);
  if (ov) ov.addEventListener('click', () => ask('先带我把整门课过一遍，我怕看着看着跑偏', 'overview'));
}

/* ---------------- 标签页 ---------------- */

function setTab(name) {
  $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
  $$('.panel').forEach((p) => p.classList.toggle('on', p.id === 'panel-' + name));
  if (name === 'chat') setTimeout(() => $('#askInput').focus(), 60);
}
$$('.tab').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));

/* ---------------- 聊天 ---------------- */

function renderChat() {
  const box = $('#chatScroll');
  if (!state.history.length) {
    box.innerHTML = `<div class="empty">
      卡住就问，不用组织语言。<br/>
      AI 知道老师此刻在讲哪一句、这一章在整门课里的位置。<br/>
      <span style="color:#b4530a">点下面的快捷按钮试试「画张图」。</span>
    </div>`;
    return;
  }
  box.innerHTML = state.history.map((m, i) => msgHtml(m, i)).join('');
  paintDiagrams(box);
  box.scrollTop = box.scrollHeight;
}

function msgHtml(m, i) {
  if (m.role === 'user') {
    return `<div class="msg user"><div class="who">${esc(m.at || '')}</div><div class="bubble">${esc(m.content)}</div></div>`;
  }
  const src = m.sources && m.sources.length
    ? `<div class="sources-line"><b>参考手册</b>：${m.sources.map((s) => `《${esc(s.manual)}》p.${s.page}`).join(' · ')}</div>`
    : '';
  return `<div class="msg ai" data-i="${i}"><div class="who"><span class="chip">助教</span>${m.at ? `<span>${esc(m.at)}</span>` : ''}</div><div class="bubble">${md(m.content)}${src}</div></div>`;
}

function saveChat() {
  localStorage.setItem(state.chatKey || 'chat:' + state.courseId, JSON.stringify(
    state.history.filter((m) => m.role !== 'assistant' || String(m.content || '').trim()).slice(-40)
  ));
}

const QUICK_TEXT = {
  explain: '这段我没听懂，帮我讲清楚',
  example: '举个例子说明这段',
  why: '为什么会这样？讲讲背后的原理',
  draw: '用一张图把这段讲清楚',
  relate: '这段和前面讲的关系是什么',
  quiz: '考考我，看看我有没有真懂',
};

$$('.quick').forEach((b) => b.addEventListener('click', () => {
  ask(QUICK_TEXT[b.dataset.mode], b.dataset.mode);
}));

$('#btnSend').addEventListener('click', () => {
  const v = $('#askInput').value.trim();
  if (v) ask(v, 'explain');
});

$('#btnClearChat').addEventListener('click', () => {
  if (!state.history.length) return toast('对话本来就是空的');
  state.history = [];
  saveChat();
  renderChat();
  toast('已清空，重新开始问');
});
$('#askInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const v = $('#askInput').value.trim();
    if (v) ask(v, 'explain');
  }
});
$('#askInput').addEventListener('input', (e) => {
  e.target.style.height = 'auto';
  e.target.style.height = Math.min(120, e.target.scrollHeight) + 'px';
});

/* ---------------- 截图 / 音频附件 ---------------- */

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

function renderAttachments() {
  const box = $('#attachPreview');
  if (!box) return;
  const parts = [];
  state.attachments.images.forEach((im, i) => {
    parts.push(`<div class="attach-item"><img src="${im.dataUrl}" alt="${esc(im.name)}" />` +
      `<button class="rm" data-kind="image" data-i="${i}" title="移除">×</button></div>`);
  });
  if (state.attachments.audio) {
    parts.push(`<div class="attach-item"><div class="attach-audio">音频 · ${esc(state.attachments.audio.name)}</div>` +
      `<button class="rm" data-kind="audio" title="移除">×</button></div>`);
  }
  box.innerHTML = parts.join('');
  box.classList.toggle('hidden', !parts.length);
  $$('.rm', box).forEach((btn) => btn.addEventListener('click', () => {
    if (btn.dataset.kind === 'image') state.attachments.images.splice(Number(btn.dataset.i), 1);
    else state.attachments.audio = null;
    renderAttachments();
  }));
}

async function addFiles(files) {
  let changed = false;
  let hasImage = false;
  for (const f of files) {
    if (/^image\//i.test(f.type)) {
      if (state.attachments.images.length >= 4) { toast('最多带 4 张截图'); continue; }
      state.attachments.images.push({ name: f.name || '截图', dataUrl: await fileToDataUrl(f) });
      changed = true;
      hasImage = true;
    } else if (/^audio\//i.test(f.type)) {
      state.attachments.audio = { name: f.name || '录音', dataUrl: await fileToDataUrl(f) };
      changed = true;
    }
  }
  if (changed) renderAttachments();
  if (hasImage) toast('截图已添加；若当前模型不支持看图，请在设置里切到 gemma4:12b-4k');
}

function clearAttachments() {
  state.attachments = { images: [], audio: null };
  renderAttachments();
}

$('#btnImage')?.addEventListener('click', () => $('#imgInput').click());
$('#btnAudio')?.addEventListener('click', () => $('#audioInput').click());
$('#imgInput')?.addEventListener('change', (e) => {
  addFiles([...e.target.files]);
  e.target.value = '';
});
$('#audioInput')?.addEventListener('change', (e) => {
  addFiles([...e.target.files]);
  e.target.value = '';
});
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.items || [])]
    .filter((it) => /^image\//i.test(it.type))
    .map((it) => it.getAsFile())
    .filter(Boolean);
  if (files.length) { e.preventDefault(); addFiles(files); }
});
const composerEl = $('.composer');
composerEl?.addEventListener('dragover', (e) => { e.preventDefault(); composerEl.classList.add('dragover'); });
composerEl?.addEventListener('dragleave', () => composerEl.classList.remove('dragover'));
composerEl?.addEventListener('drop', (e) => {
  e.preventDefault();
  composerEl.classList.remove('dragover');
  addFiles([...e.dataTransfer.files]);
});

async function ask(question, mode) {
  if (state.streaming) return toast('等这次回答说完');
  state.streaming = true;
  state.lastSources = null;
  setTab('chat');
  $('#btnSend').disabled = true;
  $('#askInput').value = '';
  $('#askInput').style.height = 'auto';

  const attachments = {
    images: state.attachments.images.map((im) => im.dataUrl),
    audio: state.attachments.audio ? state.attachments.audio.dataUrl : null,
  };
  const attachNotes = [];
  if (attachments.images.length) attachNotes.push(`附 ${attachments.images.length} 张截图`);
  if (attachments.audio) attachNotes.push('附 1 段录音');
  clearAttachments();

  const ctxLabel = `第 ${chapterAt(state.t).id} 章 · ${fmt(state.t)}`;
  const shownQuestion = question + (attachNotes.length ? `\n（${attachNotes.join('，')}）` : '');
  state.history.push({ role: 'user', content: shownQuestion, at: fmt(state.t) });

  const box = $('#chatScroll');
  box.innerHTML = state.history.map((m, i) => msgHtml(m, i)).join('') +
    `<div class="msg ai" id="liveMsg"><div class="who"><span class="chip">助教</span><span>${ctxLabel}</span></div><div class="bubble" id="liveBubble"><span class="typing"><i></i><i></i><i></i></span></div></div>`;
  paintDiagrams(box);
  box.scrollTop = box.scrollHeight;

  let acc = '';
  let raf = null;
  const paint = () => {
    raf = null;
    const b = $('#liveBubble');
    if (!b) return;
    b.innerHTML = md(acc) || '<span class="typing"><i></i><i></i><i></i></span>';
    if (state.chatStick) box.scrollTop = box.scrollHeight;
  };

  try {
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        courseId: state.courseId,
        t: state.t,
        question,
        mode,
        images: attachments.images,
        audio: attachments.audio,
        history: state.history.slice(-7, -1)
          .filter((m) => m.role !== 'assistant' || String(m.content || '').trim())
          .map((m) => ({ role: m.role, content: m.content })),
      }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.error || '请求失败');
    }

    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() || '';
      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith('data:')) continue;
        let d;
        try { d = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (d.type === 'delta') {
          acc += d.text;
          if (!raf) raf = requestAnimationFrame(paint);
        } else if (d.type === 'sources') {
          state.lastSources = d.sources;
        } else if (d.type === 'audio') {
          toast('录音已转成文字，正在结合问题回答');
        } else if (d.type === 'error') {
          throw new Error(d.message);
        }
      }
    }
  } catch (err) {
    acc = acc || '';
    toast(err.message);
    if (!acc) acc = `出错了：${err.message}`;
  }

  if (raf) cancelAnimationFrame(raf);
  state.history.push({ role: 'assistant', content: acc, at: ctxLabel, sources: state.lastSources || null });
  saveChat();
  renderChat();
  state.streaming = false;
  $('#btnSend').disabled = false;
}

/* ---------------- Markdown 渲染 ---------------- */

function md(text) {
  if (!text) return '';
  const blocks = [];
  let src = String(text).replace(/\r\n/g, '\n');

  // 代码块（前后强制换行，避免和正文粘在同一行）
  src = src.replace(/```(\w*)\n?([\s\S]*?)(?:```|$)/g, (m, lang, code) => {
    const i = blocks.length;
    blocks.push({ lang: (lang || '').toLowerCase(), code: code.replace(/\s+$/, '') });
    return `\n\u0000BLOCK${i}\u0000\n`;
  });

  const lines = src.split('\n');
  let html = '';
  let listType = null;
  let inQuote = false;

  const closeList = () => { if (listType) { html += `</${listType}>`; listType = null; } };

  for (let raw of lines) {
    const line = raw.trimEnd();
    const blockMatch = line.match(/^\u0000BLOCK(\d+)\u0000$/);
    if (blockMatch) {
      closeList();
      html += renderBlock(blocks[Number(blockMatch[1])]);
      continue;
    }
    if (!line.trim()) { closeList(); continue; }

    if (/^###\s+/.test(line)) { closeList(); html += `<h4>${inline(line.replace(/^###\s+/, ''))}</h4>`; continue; }
    if (/^##\s+/.test(line)) { closeList(); html += `<h3>${inline(line.replace(/^##\s+/, ''))}</h3>`; continue; }
    if (/^#\s+/.test(line)) { closeList(); html += `<h3>${inline(line.replace(/^#\s+/, ''))}</h3>`; continue; }
    if (/^>\s?/.test(line)) {
      closeList();
      if (!inQuote) { html += '<blockquote>'; inQuote = true; }
      html += inline(line.replace(/^>\s?/, '')) + '<br/>';
      continue;
    }
    if (inQuote) { html += '</blockquote>'; inQuote = false; }

    const ol = line.match(/^\s*(\d+)[.、)]\s+(.*)$/);
    const ul = line.match(/^\s*[-*·]\s+(.*)$/);
    if (ol) {
      if (listType !== 'ol') { closeList(); html += '<ol>'; listType = 'ol'; }
      html += `<li>${inline(ol[2])}</li>`;
      continue;
    }
    if (ul) {
      if (listType !== 'ul') { closeList(); html += '<ul>'; listType = 'ul'; }
      html += `<li>${inline(ul[1])}</li>`;
      continue;
    }
    closeList();
    html += `<p>${inline(line)}</p>`;
  }
  closeList();
  if (inQuote) html += '</blockquote>';
  return html;
}

function inline(t) {
  return esc(t)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function renderBlock(b) {
  if (b.lang === 'mermaid') {
    return `<div class="diagram" data-mermaid="${esc(b.code)}"></div>`;
  }
  if (b.lang === 'svg') {
    const clean = b.code.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/on\w+\s*=\s*"[^"]*"/gi, '');
    return `<div class="diagram">${clean}</div>`;
  }
  return `<pre><code>${esc(b.code)}</code></pre>`;
}

let mermaidSeq = 0;
async function paintDiagrams(root) {
  if (!window.mermaid) return;
  if (!state.mermaidReady) {
    mermaid.initialize({
      startOnLoad: false,
      theme: 'base',
      securityLevel: 'loose',
      fontFamily: '"PingFang SC","Microsoft YaHei",sans-serif',
      flowchart: { useMaxWidth: false, htmlLabels: true, nodeSpacing: 34, rankSpacing: 44, curve: 'basis' },
      sequence: { useMaxWidth: false },
      mindmap: { useMaxWidth: false },
      themeVariables: {
        background: '#fbfaf6',
        primaryColor: '#eaf2ee',
        primaryTextColor: '#1b1a17',
        primaryBorderColor: '#8bb3a4',
        lineColor: '#7a7368',
        secondaryColor: '#fdf1e3',
        tertiaryColor: '#f3efe6',
        fontSize: '14px',
      },
    });
    state.mermaidReady = true;
  }
  for (const el of $$('.diagram[data-mermaid]', root)) {
    if (el.dataset.done) continue;
    el.dataset.done = '1';
    const code = el.dataset.mermaid;
    try {
      const { svg } = await mermaid.render('mmd' + mermaidSeq++, code);
      el.innerHTML = svg;
      el.addEventListener('click', () => {
        $('#lightboxInner').innerHTML = svg;
        $('#lightbox').classList.remove('hidden');
      });
      // 图比面板宽时给个提示，避免用户以为被裁掉了
      requestAnimationFrame(() => {
        const node = el.querySelector('svg');
        if (node && node.getBoundingClientRect().width > el.clientWidth + 4) {
          const tip = document.createElement('div');
          tip.className = 'cap';
          tip.textContent = '图较宽，点击可放大';
          el.appendChild(tip);
        }
      });
    } catch (e) {
      el.innerHTML = `<pre style="text-align:left"><code>${esc(code)}</code></pre>`;
    }
  }
  // SVG 图也可以点开看大图
  for (const el of $$('.diagram:not([data-mermaid])', root)) {
    if (el.dataset.zoom) continue;
    el.dataset.zoom = '1';
    el.addEventListener('click', () => {
      $('#lightboxInner').innerHTML = el.innerHTML;
      $('#lightbox').classList.remove('hidden');
    });
  }
}

$('#lightbox').addEventListener('click', () => $('#lightbox').classList.add('hidden'));

/* ---------------- 笔记 ---------------- */

$('#btnMark').addEventListener('click', () => {
  setTab('notes');
  setTimeout(() => $('#noteInput')?.focus(), 80);
});

function renderNotes() {
  const notes = [...(state.course.notes || [])].sort((a, b) => a.t - b.t);
  $('#noteBadge').textContent = notes.length;
  $('#panel-notes').innerHTML = `
    <div style="display:flex;gap:8px;margin-bottom:16px">
      <textarea id="noteInput" rows="2" placeholder="这一处哪里不懂？（会记下当前时间 ${fmt(state.t)}）"
        style="flex:1;resize:none;border:1px solid var(--line);border-radius:10px;padding:8px 11px;font-size:13px;outline:none"></textarea>
      <button class="btn btn-primary" id="btnSaveNote">记下</button>
    </div>
    ${notes.length ? notes.map((n) => `
      <div class="note-item">
        <span class="note-ts" data-t="${n.t}">${fmt(n.t)}</span>
        <div class="note-body">${esc(n.text)}</div>
        <button class="note-del" data-id="${n.id}" title="删除">×</button>
      </div>`).join('') : `<div class="empty">还没有标记。<br/>看的时候卡住就点「标记此处不懂」，回头一次补完。</div>`}
  `;

  $('#btnSaveNote').addEventListener('click', async () => {
    const text = $('#noteInput').value.trim();
    if (!text) return;
    const ch = chapterAt(state.t);
    const note = await api('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courseId: state.courseId, t: state.t, text, chapterId: ch.id, kind: 'confused' }),
    });
    state.course.notes.push(note);
    renderNotes();
    toast('已记下');
  });

  $$('.note-ts', $('#panel-notes')).forEach((el) => el.addEventListener('click', () => seek(Number(el.dataset.t))));
  $$('.note-del', $('#panel-notes')).forEach((el) => el.addEventListener('click', async () => {
    await fetch(`/api/notes/${state.courseId}/${el.dataset.id}`, { method: 'DELETE' });
    state.course.notes = state.course.notes.filter((n) => n.id !== el.dataset.id);
    renderNotes();
  }));
}

/* ---------------- 模型切换 ---------------- */

const MODEL_ICONS = { deepseek: '☁', ollama: '▣', custom: '⚙' };
const MODEL_SHORT = { deepseek: 'DeepSeek', ollama: '本地 Qwen', custom: '自定义' };

let providerCache = null;
let openLocalModels = false;

async function refreshModel() {
  try {
    const p = await api('/api/providers');
    providerCache = p;
    // 顶栏：本地来源直接显示当前模型名，其它来源显示来源名
    $('#modelName').textContent = p.current === 'ollama'
      ? (p.model || '本地 Qwen')
      : (MODEL_SHORT[p.current] || p.model || '模型');

    const dot = $('#modelDot');
    let cls = 'mdot';
    if (p.current === 'ollama') {
      cls += p.local.online ? ' ok' : ' warn';
    } else if (p.current === 'custom') {
      cls += p.baseUrl ? ' ok' : ' warn';
    } else {
      cls += p.hasKey ? ' ok' : ' warn';
    }
    dot.className = cls;

    renderModelMenu(p);
  } catch {
    /* 服务没起来时静默，不打扰首页 */
  }
}

function renderModelMenu(p) {
  $('#mmList').innerHTML = p.providers.map((it) => {
    let stateText = '';
    let stateCls = '';
    if (it.id === 'ollama') {
      if (p.local.online) {
        const has = p.local.models.length > 0;
        stateText = has ? `已就绪 · ${p.local.models.length} 个模型，点开选择` : '服务在线，但还没拉取到模型';
        stateCls = has ? 'ok' : 'bad';
      } else {
        stateText = '未运行 · 打开 Ollama 后自动可用';
        stateCls = 'bad';
      }
    } else if (it.id === 'deepseek') {
      stateText = it.ready ? 'Key 已保存' : '还没填 Key，去设置里填';
      stateCls = it.ready ? 'ok' : 'bad';
    } else {
      stateText = it.baseUrl ? it.baseUrl : '未配置，去设置里填';
      stateCls = it.baseUrl ? 'ok' : 'bad';
    }
    const sub = it.id === 'ollama' && openLocalModels
      ? `<div class="mm-sublist">${p.local.models.length
          ? p.local.models.map((m) => `<button class="mm-sub ${m === p.model ? 'on' : ''}" data-model="${esc(m)}">${esc(m)}</button>`).join('')
          : '<div class="mm-sub-empty">未拉取到模型，请确认 Ollama 已启动</div>'}</div>`
      : '';
    return `<div class="mm-group">
      <button class="mm-item ${it.id === p.current ? 'on' : ''}" data-id="${it.id}">
        <span class="mm-ico">${MODEL_ICONS[it.id] || '·'}</span>
        <span class="mm-body">
          <span class="mm-title">${it.name}<span class="tag">${it.tag}</span></span>
          <span class="mm-desc">${it.desc}</span>
          <span class="mm-state ${stateCls}">${stateText}</span>
        </span>
        ${it.id === 'ollama' ? `<span class="mm-caret">${openLocalModels ? '▴' : '▾'}</span>` : `<span class="mm-check">✓</span>`}
      </button>
      ${sub}
    </div>`;
  }).join('');

  $$('.mm-item', $('#mmList')).forEach((b) => {
    b.addEventListener('click', () => {
      if (b.dataset.id === 'ollama') {
        // 点本地 Qwen：先切过去，再展开模型子列表供选择
        if (providerCache && providerCache.current !== 'ollama') {
          api('/api/provider', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: 'ollama' }),
          }).then(() => { openLocalModels = true; refreshModel(); }).catch((e) => toast(e.message));
        } else {
          openLocalModels = !openLocalModels;
          refreshModel();
        }
      } else {
        openLocalModels = false;
        switchProvider(b.dataset.id);
      }
    });
  });

  $$('.mm-sub[data-model]', $('#mmList')).forEach((b) => {
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await api('/api/model', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: b.dataset.model }),
        });
        openLocalModels = false;
        hideModelMenu();
        await refreshModel();
        toast(`已切换到 ${b.dataset.model}`);
      } catch (e2) {
        toast(e2.message);
      }
    });
  });

  const cur = p.providers.find((x) => x.id === p.current);
  $('#mmFoot').innerHTML = cur
    ? `当前：<code>${p.model || '未设置'}</code>`
    : '';
}

function hideModelMenu() {
  $('#modelMenu').classList.add('hidden');
}

async function switchProvider(id) {
  if (providerCache && providerCache.current === id) {
    hideModelMenu();
    return;
  }
  try {
    const r = await api('/api/provider', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    hideModelMenu();
    await refreshModel();
    toast(`已切换到 ${r.model}`);
  } catch (e) {
    toast(e.message);
  }
}

$('#btnModel').addEventListener('click', (e) => {
  e.stopPropagation();
  const menu = $('#modelMenu');
  const willOpen = menu.classList.contains('hidden');
  if (willOpen) { openLocalModels = false; refreshModel(); }
  menu.classList.toggle('hidden', !willOpen);
});

$('#modelMenu').addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', hideModelMenu);

/* ---------------- 手册库 ---------------- */

let manualES = null;

function openManuals() {
  $('#manualsMask').classList.remove('hidden');
  refreshManuals();
}

async function refreshManuals() {
  try {
    const [st, list] = await Promise.all([
      api('/api/manuals/status'),
      api('/api/manuals'),
    ]);
    const el = $('#manualStatus');
    el.classList.toggle('bad', !st.ready);
    el.textContent = st.ready
      ? `本地嵌入模型 ${st.model} 已就绪 · 已索引 ${st.docs} 本手册 / ${st.chunks.toLocaleString()} 段`
      : `本地嵌入模型 ${st.model} 未安装，请先执行 ollama pull ${st.model}`;

    $('#manualCount').textContent = `${list.length} 本`;
    $('#manualList').innerHTML = list.length
      ? list.map((m) => `
        <div class="manual-item">
          <i class="mi-dot ${m.status}"></i>
          <span class="mi-name" title="${esc(m.name)}">${esc(m.name)}</span>
          <span class="mi-meta">${m.status === 'done'
            ? `${m.pages} 页 · ${m.chunks} 段`
            : m.status === 'running' ? '导入中…' : esc(m.error || '失败')}</span>
          ${m.status === 'done' ? `<button class="btn btn-ghost btn-sm" data-del="${m.id}">删除</button>` : ''}
        </div>`).join('')
      : '<div class="empty" style="padding:16px">还没有手册，上传一本 PDF 试试</div>';

    $$('#manualList [data-del]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api('/api/manuals/' + b.dataset.del, { method: 'DELETE' });
        toast('已删除');
        refreshManuals();
      } catch (e) { toast(e.message); }
    }));
  } catch (e) { toast(e.message); }
}

function watchManualJob(jobId) {
  if (!jobId) return;
  $('#manualProgress').classList.remove('hidden');
  if (manualES) manualES.close();
  manualES = new EventSource(`/api/manual-jobs/${jobId}/events`);
  manualES.onmessage = (e) => {
    const d = JSON.parse(e.data);
    $('#mpStep').textContent = d.step || '导入中…';
    $('#mpPct').textContent = (d.pct || 0) + '%';
    $('#mpBar').style.width = (d.pct || 0) + '%';
    $('#mpLog').innerHTML = (d.logs || []).map(esc).join('<br>');
    if (d.status === 'done' || d.status === 'error') {
      manualES.close();
      manualES = null;
      toast(d.status === 'done' ? '手册导入完成' : (d.error || '导入失败'));
      refreshManuals();
    }
  };
}

$('#btnManuals').addEventListener('click', openManuals);
$('#btnCloseManuals').addEventListener('click', () => $('#manualsMask').classList.add('hidden'));
$('#manualsMask').addEventListener('click', (e) => {
  if (e.target.id === 'manualsMask') $('#manualsMask').classList.add('hidden');
});

$('#btnManualUpload').addEventListener('click', async () => {
  const f = $('#manualFile').files[0];
  if (!f) return toast('先选一个 PDF 文件');
  const fd = new FormData();
  fd.append('file', f);
  try {
    const r = await api('/api/manuals/upload', { method: 'POST', body: fd });
    if (r.duplicate) toast('这本手册已经导入过了');
    watchManualJob(r.jobId);
  } catch (e) { toast(e.message); }
});

$('#btnManualPath').addEventListener('click', async () => {
  const p = $('#manualPath').value.trim();
  if (!p) return toast('先粘贴本地 PDF 路径');
  try {
    const r = await api('/api/manuals/import-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: p }),
    });
    if (r.duplicate) toast('这本手册已经导入过了');
    watchManualJob(r.jobId);
  } catch (e) { toast(e.message); }
});

/* ---------------- 设置 ---------------- */

/** 从本机 Ollama 拉取模型列表，填入设置弹窗下拉；silent 时不弹错误提示 */
async function loadLocalModels(silent) {
  const sel = $('#setLocalModel');
  sel.innerHTML = '<option value="">读取中…</option>';
  try {
    const local = await api('/api/ollama/models');
    if (!local.online || !local.models.length) {
      sel.innerHTML = '<option value="">未拉取到模型</option>';
      if (!silent) toast(local.online ? 'Ollama 在线但还没有模型' : '本机 Ollama 未运行，请先启动 Ollama');
      return;
    }
    const cur = $('#setModel').value.trim();
    sel.innerHTML = local.models.map((m) =>
      `<option value="${esc(m)}"${m === cur ? ' selected' : ''}>${esc(m)}</option>`).join('');
  } catch (e) {
    sel.innerHTML = '<option value="">读取失败</option>';
    if (!silent) toast('拉取本地模型失败：' + e.message);
  }
}

/** 根据 Base URL 判断是否为本地 Ollama，决定是否显示本地模型下拉 */
function syncLocalModelField() {
  const base = $('#setBase').value.trim();
  const isLocal = /(127\.0\.0\.1|localhost|0\.0\.0\.0):11434/i.test(base);
  $('#localModelField').style.display = isLocal ? '' : 'none';
  return isLocal;
}

function openSettings(force) {
  $('#settingsMask').classList.remove('hidden');
  api('/api/settings').then((s) => {
    $('#setBase').value = s.baseUrl || '';
    $('#setModel').value = s.model || '';
    $('#setKey').value = '';
    $('#setKey').placeholder = s.hasKey ? '已保存（留空则不修改）' : 'sk-...';
    $('#setSess').value = '';
    $('#setSess').placeholder = s.hasSess ? '已保存（留空则不修改）' : '浏览器登录 B站 后，从 Cookie 里复制 SESSDATA';
    $('#setAsr').value = localStorage.getItem('asrModel') || 'small';
    $('#setVideoDir').value = s.videoDir || '';
    if (syncLocalModelField()) loadLocalModels(true);
    updateVideoDirHint();
  });
  if (force) $('#settingsMask').dataset.force = '1';
}

/** 视频目录那一栏的说明：默认位置 / 自定义位置一眼看清 */
let defaultDataDir = '';
const winPath = (p) => String(p || '').replace(/\//g, '\\');
function updateVideoDirHint() {
  const v = $('#setVideoDir').value.trim();
  const hint = $('#videoDirHint');
  if (v) {
    hint.innerHTML = `视频会存成 <code>${esc(winPath(v))}\\课程ID\\video.mp4</code>。只影响之后下载的视频。`;
  } else {
    hint.innerHTML = defaultDataDir
      ? `留空 = 跟讲义一起放在 <code>${esc(winPath(defaultDataDir))}\\课程ID\\</code>。`
      : '留空 = 跟讲义放在一起。C 盘紧张的话可以指到大容量硬盘。';
  }
}

$('#btnPickVideoDir').addEventListener('click', async () => {
  // 桌面客户端走系统选目录对话框；浏览器里只能手填
  if (window.aimate && window.aimate.pickFolder) {
    const dir = await window.aimate.pickFolder($('#setVideoDir').value.trim());
    if (dir) { $('#setVideoDir').value = dir; updateVideoDirHint(); }
  } else {
    toast('网页版请直接粘贴文件夹路径');
  }
});

$('#btnResetVideoDir').addEventListener('click', () => {
  $('#setVideoDir').value = '';
  updateVideoDirHint();
});

$('#btnOpenVideoDir').addEventListener('click', () => {
  const dir = $('#setVideoDir').value.trim() || defaultDataDir;
  if (!dir) return;
  if (window.aimate && window.aimate.openFolder) window.aimate.openFolder(dir);
  else toast('网页版没法直接打开文件夹');
});

$('#setVideoDir').addEventListener('input', updateVideoDirHint);

$('#btnSettings').addEventListener('click', () => openSettings(false));
$('#btnCancelSet').addEventListener('click', () => $('#settingsMask').classList.add('hidden'));
$('#btnRefreshLocalModels').addEventListener('click', () => loadLocalModels(false));
$('#setBase').addEventListener('input', () => { if (syncLocalModelField()) loadLocalModels(true); });
$('#setLocalModel').addEventListener('change', (e) => {
  if (e.target.value) $('#setModel').value = e.target.value;
});
$$('.preset').forEach((p) => p.addEventListener('click', () => {
  $('#setBase').value = p.dataset.base;
  $('#setModel').value = p.dataset.model;
  if (syncLocalModelField()) loadLocalModels(false);
}));

$('#btnSaveSet').addEventListener('click', async () => {
  const base = $('#setBase').value.trim();
  const model = $('#setModel').value.trim();
  const body = { baseUrl: base, model };

  // 根据填的地址反推是哪个来源，避免覆盖错档案
  if (/api\.deepseek\.com/i.test(base)) body.provider = 'deepseek';
  else if (/(127\.0\.0\.1|localhost):11434/i.test(base)) body.provider = 'ollama';
  else body.provider = 'custom';

  const key = $('#setKey').value.trim();
  if (key) body.apiKey = key;
  const sess = $('#setSess').value.trim();
  if (sess) body.sessdata = sess;
  body.videoDir = $('#setVideoDir').value.trim();
  localStorage.setItem('asrModel', $('#setAsr').value);
  try {
    await api('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    $('#settingsMask').classList.add('hidden');
    delete $('#settingsMask').dataset.force;
    await refreshModel();
    toast(body.videoDir ? '已保存，之后下载的视频会放到新位置' : '已保存');
  } catch (e) {
    toast(e.message);
  }
});

$('#settingsMask').addEventListener('click', (e) => {
  if (e.target.id === 'settingsMask' && !$('#settingsMask').dataset.force) $('#settingsMask').classList.add('hidden');
});

/* ---------------- B站 登录弹窗 ---------------- */

$('#btnBiliRefresh').addEventListener('click', () => refreshBiliQr());
$('#btnBiliClose').addEventListener('click', () => closeBiliLogin());
$('#btnBiliLogout').addEventListener('click', () => doBiliLogout());
$('#biliLoginMask').addEventListener('click', (e) => {
  if (e.target.id === 'biliLoginMask') closeBiliLogin();
});

/* ---------------- 导出 ---------------- */
$('#btnExport').addEventListener('click', () => {
  window.open(`/api/courses/${state.courseId}/export`, '_blank');
});

/* ---------------- 启动 ---------------- */

(async function init() {
  initLayout();
  // 「忽略代理」记住上一次的选择，下载连不上时不用每次重勾
  $('#chkNoProxy').checked = localStorage.getItem('ignoreProxy') === '1';
  $('#chkNoProxy').addEventListener('change', (e) => {
    localStorage.setItem('ignoreProxy', e.target.checked ? '1' : '0');
  });
  const cs = $('#chatScroll');
  cs.addEventListener('scroll', () => {
    state.chatStick = cs.scrollHeight - cs.scrollTop - cs.clientHeight < 60;
  });
  try {
    await refreshModel();
    // 只有云端 DeepSeek 缺 Key 时才强制弹设置；本地模型不需要 Key
    const p = providerCache;
    if (p && p.current === 'deepseek' && !p.hasKey) setTimeout(() => openSettings(true), 600);
  } catch {}
  try {
    const paths = await api('/api/paths');
    defaultDataDir = paths.dataDir || '';
    if (!$('#setVideoDir').value) updateVideoDirHint();
  } catch {}
  // B站 登录态：每次启动把 cookie 重新灌进 session（Electron 重启后 session 里没有）
  loadBiliMe();
  renderHome();
})();
