const { spawn } = require('child_process');
const { ytdlpBin } = require('./py');
const wbi = require('./wbi');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

async function api(url, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Referer: 'https://www.bilibili.com',
      ...extraHeaders,
    },
  });
  if (!res.ok) throw new Error(`B站接口返回 ${res.status}`);
  const json = await res.json();
  if (json.code !== 0) throw new Error(`B站接口错误：${json.message || json.code}`);
  return json.data;
}

/** 解析用户输入：BV号 / 视频链接 / b23短链 / 本地文件 */
async function parseTarget(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('请输入视频链接');

  if (/^https?:\/\/b23\.tv\//i.test(raw)) {
    const res = await fetch(raw, { redirect: 'follow', headers: { 'User-Agent': UA } });
    return parseTarget(res.url);
  }

  const bv = raw.match(/BV[0-9A-Za-z]{10}/);
  if (bv) {
    const p = raw.match(/[?&]p=(\d+)/);
    return { type: 'bili', bvid: bv[0], page: p ? Number(p[1]) : 1 };
  }

  const av = raw.match(/av(\d+)/i);
  if (av) return { type: 'bili', aid: Number(av[1]), page: 1 };

  if (/\.(mp4|mkv|mov|webm|flv|m4a|mp3)$/i.test(raw)) {
    return { type: 'local', file: raw };
  }

  throw new Error('无法识别这个链接，请粘贴 B站视频地址或 BV 号');
}

async function fetchView(target) {
  const q = target.bvid ? `bvid=${target.bvid}` : `aid=${target.aid}`;
  const data = await api(`https://api.bilibili.com/x/web-interface/view?${q}`);
  return data;
}

/** 取 CC / AI 字幕（AI 字幕需要登录态 SESSDATA）
 *  必须走 wbi 签名接口：老接口 /x/player/v2 对长视频会返回别的视频的字幕。 */
async function fetchSubtitles(aid, cid, sessdata) {
  try {
    const q = await wbi.sign({ aid, cid }, sessdata);
    const res = await fetch(`https://api.bilibili.com/x/player/wbi/v2?${q}`, { headers: wbi.headers(sessdata) });
    const json = await res.json();
    if (json.code !== 0) return [];
    const subs = json?.data?.subtitle?.subtitles || [];
    if (!subs.length) return [];

    // 优先中文
    const pick = subs.find((s) => /zh/i.test(s.lan)) || subs[0];
    const url = pick.subtitle_url.startsWith('//') ? 'https:' + pick.subtitle_url : pick.subtitle_url;
    const r2 = await fetch(url, { headers: { 'User-Agent': UA } });
    const body = (await r2.json()).body || [];
    return body
      .map((x) => ({ start: Number(x.from), end: Number(x.to), text: String(x.content || '').trim() }))
      .filter((x) => x.text);
  } catch {
    return [];
  }
}

/**
 * 用 yt-dlp 下载视频（含音轨），返回本地文件路径
 * onProgress(percent 0-100, rawLine)
 */
function downloadVideo({ bvid, page, quality, outFile, onProgress, cookieFile }) {
  const url = `https://www.bilibili.com/video/${bvid}?p=${page || 1}`;
  const h = Number(quality) || 720;
  // 优先 H.264：HEVC 在 Chromium/Electron 里解不了，会黑屏只剩声音
  const fmt = `bv*[height<=${h}][vcodec^=avc]+ba/bv*[height<=${h}][vcodec^=h264]+ba/bv*[height<=${h}]+ba/b[height<=${h}]/b`;
  const args = [
    '-m', 'yt_dlp',
    '--no-warnings',
    '--newline',
    '--no-playlist',
    '--referer', 'https://www.bilibili.com',
    '-f', fmt,
    '--merge-output-format', 'mp4',
    '-o', outFile,
    '--force-overwrites',
  ];
  // 登录态：B站 1080P 及以上必须带 cookie（用 cookies.txt，header 方式新版 yt-dlp 不认）
  if (cookieFile) args.push('--cookies', cookieFile);
  args.push(url);
  return new Promise((resolve, reject) => {
    const bin = ytdlpBin();
    if (!bin) return reject(new Error('没有找到装了 yt-dlp 的 Python。请在命令行运行：pip install yt-dlp'));
    const child = spawn(bin, args, { windowsHide: true });
    let err = '';
    let lastPct = 0;
    child.stdout.on('data', (buf) => {
      const text = buf.toString();
      const m = text.match(/\[download\]\s+([\d.]+)%/g);
      if (m && m.length) {
        const pct = parseFloat(m[m.length - 1].replace(/[^\d.]/g, ''));
        if (!Number.isNaN(pct) && pct >= lastPct) {
          lastPct = pct;
          if (onProgress) onProgress(pct);
        }
      }
    });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(outFile);
      else reject(new Error(err.split('\n').filter(Boolean).slice(-4).join(' ') || '视频下载失败'));
    });
  });
}

module.exports = { parseTarget, fetchView, fetchSubtitles, downloadVideo, probeVideo };

/** 读视频编码信息，用来判断浏览器能不能放 */
function probeVideo(file) {
  return new Promise((resolve) => {
    const child = spawn('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height',
      '-show_entries', 'format=duration',
      '-of', 'json', file,
    ], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d.toString()));
    child.on('error', () => resolve(null));
    child.on('close', () => {
      try {
        const j = JSON.parse(out);
        const s = (j.streams || [])[0] || {};
        resolve({
          codec: s.codec_name || '',
          width: s.width || 0,
          height: s.height || 0,
          duration: Number(j?.format?.duration) || 0,
        });
      } catch {
        resolve(null);
      }
    });
  });
}
