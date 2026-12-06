/**
 * B站 扫码登录（网页版协议）
 *  1. 生成二维码 → passport-login/web/qrcode/generate
 *  2. 轮询扫码状态 → passport-login/web/qrcode/poll
 *  3. 登录成功后拿到 SESSDATA / bili_jct / DedeUserID，存到 settings.json
 * 登录态有两个用处：在线播放能选更高清晰度、能取到 AI 字幕。
 */
const qrcode = require('qrcode-generator');
const store = require('./store');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const REFERER = 'https://www.bilibili.com/';

const COOKIE_KEYS = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid'];

function headers(cookie) {
  return {
    'User-Agent': UA,
    Referer: REFERER,
    Origin: 'https://www.bilibili.com',
    ...(cookie ? { Cookie: cookie } : {}),
  };
}

/** 生成登录二维码，返回 { key, url, svg } */
async function createQr() {
  const res = await fetch('https://passport.bilibili.com/x/passport-login/web/qrcode/generate?source=main-fe-header', {
    headers: headers(),
  });
  if (!res.ok) throw new Error(`B站登录接口返回 ${res.status}`);
  const json = await res.json();
  if (json.code !== 0) throw new Error(json.message || '生成二维码失败');

  const { url, qrcode_key: key } = json.data;
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const svg = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  return { key, url, svg };
}

/** 查一次扫码状态：wait / scanned / ok / expired */
async function pollQr(key) {
  const res = await fetch(
    `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}&source=main-fe-header`,
    { headers: headers() }
  );
  const json = await res.json();
  const d = json.data || {};
  // 0 成功；86101 未扫码；86090 已扫码待确认；86038 二维码失效
  if (d.code === 0) {
    const cookies = parseCookies(d.url || '');
    if (!cookies.SESSDATA) return { status: 'error', message: '登录成功但没拿到 SESSDATA，请重试' };
    const me = await saveLogin(cookies);
    return { status: 'ok', ...me };
  }
  if (d.code === 86038) return { status: 'expired' };
  if (d.code === 86090) return { status: 'scanned' };
  return { status: 'wait' };
}

/** 登录成功回调里的 url 带着一堆 cookie 参数，抠出来 */
function parseCookies(link) {
  const out = {};
  try {
    const u = new URL(link);
    for (const k of COOKIE_KEYS) {
      const v = u.searchParams.get(k);
      if (v) out[k] = v;
    }
  } catch {}
  return out;
}

/** 用 cookie 查一次 nav，确认登录态并拿到昵称/会员 */
async function fetchNav(sessdata, cookies) {
  const jar = cookies || (sessdata ? { SESSDATA: sessdata } : {});
  const cookie = COOKIE_KEYS.filter((k) => jar[k]).map((k) => `${k}=${jar[k]}`).join('; ');
  try {
    const r = await fetch('https://api.bilibili.com/x/web-interface/nav', { headers: headers(cookie) });
    const j = await r.json();
    if (j.code !== 0 || !j.data || !j.data.isLogin) return null;
    return {
      uname: j.data.uname || '',
      vip: j.data.vipStatus || 0,
      level: j.data.level_info?.current_level || 0,
    };
  } catch {
    return null;
  }
}

/** 写进设置，并顺手查一次昵称/会员，用来在界面上显示 */
async function saveLogin(cookies) {
  const info = (await fetchNav(null, cookies)) || { uname: '', vip: 0, level: 0 };

  store.writeSettings({
    sessdata: cookies.SESSDATA || '',
    biliJct: cookies.bili_jct || '',
    dedeUserId: cookies.DedeUserID || '',
    biliUname: info.uname,
    biliVip: info.vip,
    biliLevel: info.level,
    biliLoginAt: new Date().toISOString(),
    biliInvalidAt: '',
  });
  return { ...info, cookies };
}

/** 当前登录态（顺便把 cookie 给前端，用来塞进 Electron 的 session） */
async function me() {
  const s = store.readSettings();
  if (!s.sessdata) return { loggedIn: false };

  let info = { uname: s.biliUname || '', vip: s.biliVip || 0, level: s.biliLevel || 0 };
  // 老版本手填的 SESSDATA 没验证过：验一次，别在界面上假装已登录
  if (!s.biliLoginAt && !s.biliInvalidAt) {
    const v = await fetchNav(s.sessdata);
    if (!v) {
      store.writeSettings({ biliInvalidAt: new Date().toISOString() });
      return { loggedIn: false, invalid: true };
    }
    info = v;
    store.writeSettings({
      biliUname: v.uname, biliVip: v.vip, biliLevel: v.level,
      biliLoginAt: new Date().toISOString(),
    });
  }

  const cookies = { SESSDATA: s.sessdata };
  if (s.biliJct) cookies.bili_jct = s.biliJct;
  if (s.dedeUserId) cookies.DedeUserID = s.dedeUserId;
  return {
    loggedIn: true,
    uname: info.uname,
    vip: info.vip,
    level: info.level,
    loginAt: s.biliLoginAt || '',
    cookies,
  };
}

function logout() {
  store.writeSettings({
    sessdata: '', biliJct: '', dedeUserId: '',
    biliUname: '', biliVip: 0, biliLevel: 0,
    biliLoginAt: '', biliInvalidAt: '',
  });
  return { ok: true };
}

module.exports = { createQr, pollQr, me, logout };
