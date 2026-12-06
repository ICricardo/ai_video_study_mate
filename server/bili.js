const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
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

/** 下载子进程用的环境变量：忽略代理时把代理变量摘掉，避免继承错误的本地端口 */
function childEnv(ignoreProxy) {
  const env = { ...process.env };
  if (ignoreProxy) {
    for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
      delete env[k];
    }
    env.NO_PROXY = '*';
    env.no_proxy = '*';
  }
  return env;
}

/** 通用子进程执行器：收集 stderr 尾部作为错误信息 */
function runProc(bin, args, env, onData) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, env });
    let err = '';
    if (onData) child.stdout.on('data', (d) => onData(d.toString()));
    else child.stdout.resume();
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(err.split('\n').filter(Boolean).slice(-4).join(' ') || `${bin} exit ${code}`));
    });
  });
}

/** 画质降级顺序：请求画质 → 720 → 480 → 360 */
function qualityLadder(requested) {
  const q = Number(requested) || 720;
  const list = [q, 720, 480, 360].filter((x) => x <= q);
  if (!list.length) list.push(q);
  return [...new Set(list)].sort((a, b) => b - a);
}

/** 优先 H.264：HEVC 在 Chromium/Electron 里解不了，会黑屏只剩声音 */
function h264Format(h) {
  return `bv*[height<=${h}][vcodec^=avc]+ba/bv*[height<=${h}][vcodec^=h264]+ba/bv*[height<=${h}]+ba/b[height<=${h}]/b`;
}

/** yt-dlp 已下好的中间视频流文件（不删，失败后可复用） */
function partialVideoParts(outFile) {
  const dir = path.dirname(outFile);
  const base = path.basename(outFile).replace(/\.mp4$/i, '');
  try {
    return fs.readdirSync(dir)
      .filter((f) => f.startsWith(base + '.f') && /\.mp4$/i.test(f))
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

/**
 * 用 yt-dlp 下载视频（含音轨），返回本地文件路径。
 * - 不用 --force-overwrites：失败后保留视频流，重跑可以直接续
 * - 音频失败时单独重试音频并用 ffmpeg 合并
 * - 连续失败自动降到 720/480/360P
 * - ignoreProxy=true 时清除代理环境变量，直连 CDN
 */
async function downloadVideo({ bvid, page, quality, outFile, onProgress, onLog, cookieFile, ignoreProxy }) {
  const url = `https://www.bilibili.com/video/${bvid}?p=${page || 1}`;
  const bin = ytdlpBin();
  if (!bin) throw new Error('没有找到装了 yt-dlp 的 Python。请在命令行运行：pip install yt-dlp');
  const env = childEnv(ignoreProxy);
  const log = (m) => { if (onLog) onLog(m); };
  const baseArgs = [
    '-m', 'yt_dlp',
    '--no-warnings',
    '--newline',
    '--no-playlist',
    '--continue',
    '--retries', '10',
    '--fragment-retries', '10',
    '--socket-timeout', '20',
    '--concurrent-fragments', '1',
    '--referer', 'https://www.bilibili.com',
    '--merge-output-format', 'mp4',
  ];
  if (cookieFile) baseArgs.push('--cookies', cookieFile);

  let lastError = null;
  for (const h of qualityLadder(quality)) {
    let lastPct = 0;
    const withProgress = (text) => {
      const m = text.match(/\[download\]\s+([\d.]+)%/g);
      if (m && m.length) {
        const pct = parseFloat(m[m.length - 1].replace(/[^\d.]/g, ''));
        if (!Number.isNaN(pct) && pct >= lastPct) {
          lastPct = pct;
          if (onProgress) onProgress(pct);
        }
      }
    };
    const args = [...baseArgs, '-f', h264Format(h), '-o', outFile, url];
    log(`开始下载 ${h}P（失败会自动重试音频 / 降画质）`);
    try {
      await runProc(bin, args, env, withProgress);
      log(`${h}P 下载完成`);
      return outFile;
    } catch (e) {
      lastError = e;
      const detail = String(e.message || e).split('\n').filter(Boolean).slice(-2).join(' ');
      log(`${h}P 下载失败：${detail}`);

      // 画面流往往已经完整，只差音频：单独拉音频再合并，避免重下 100 多 MB
      try {
        const parts = partialVideoParts(outFile);
        let part = null;
        for (const p of parts) {
          const info = await probeVideo(p);
          if (info && info.codec === 'h264' && info.duration > 1) { part = { file: p, info }; break; }
        }
        if (part) {
          log(`已保留 ${part.info.width}x${part.info.height} 视频流，只重试音频…`);
          const base = path.basename(outFile).replace(/\.mp4$/i, '');
          const audioOut = path.join(path.dirname(outFile), `${base}.audio.m4a`);
          const audioArgs = [
            ...baseArgs,
            '--retries', '5',
            '--fragment-retries', '5',
            '-f', 'bestaudio/best',
            '-o', audioOut,
            url,
          ];
          await runProc(bin, audioArgs, env);
          log('音频下载完成，正在合并…');
          await runProc('ffmpeg', [
            '-y', '-i', part.file, '-i', audioOut,
            '-c', 'copy', '-movflags', '+faststart', outFile,
          ], env);
          try { fs.unlinkSync(audioOut); fs.unlinkSync(part.file); } catch {}
          log(`${h}P 合并完成`);
          return outFile;
        }
      } catch (ae) {
        log(`音频补救失败：${String(ae.message || ae).split('\n').filter(Boolean).slice(-2).join(' ')}`);
      }
    }
  }
  throw new Error(`${lastError?.message || '视频下载失败'}（已尝试自动降画质仍未成功）`);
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
