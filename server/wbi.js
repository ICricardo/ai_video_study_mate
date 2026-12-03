const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const MIXIN_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
  26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
];

let cache = { key: null, at: 0 };

function headers(sessdata) {
  const h = { 'User-Agent': UA, Referer: 'https://www.bilibili.com' };
  if (sessdata) h.Cookie = `SESSDATA=${sessdata}`;
  return h;
}

/** 取 wbi 签名用的 mixin key（带缓存） */
async function mixinKey(sessdata) {
  if (cache.key && Date.now() - cache.at < 30 * 60 * 1000) return cache.key;
  const res = await fetch('https://api.bilibili.com/x/web-interface/nav', { headers: headers(sessdata) });
  const json = await res.json();
  const w = json?.data?.wbi_img;
  if (!w) throw new Error('拿不到 B站 wbi 签名参数');
  const img = w.img_url.split('/').pop().split('.')[0];
  const sub = w.sub_url.split('/').pop().split('.')[0];
  const orig = img + sub;
  const key = MIXIN_TAB.map((i) => orig[i]).join('').slice(0, 32);
  cache = { key, at: Date.now() };
  return key;
}

/** 给参数加 wts + w_rid，返回查询串 */
async function sign(params, sessdata) {
  const key = await mixinKey(sessdata);
  const p = { ...params, wts: Math.floor(Date.now() / 1000) };
  const query = Object.keys(p)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(p[k]).replace(/[!'()*]/g, ''))}`)
    .join('&');
  const w_rid = crypto.createHash('md5').update(query + key).digest('hex');
  return `${query}&w_rid=${w_rid}`;
}

module.exports = { sign, headers, UA };
