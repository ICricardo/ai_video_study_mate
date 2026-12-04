const { spawnSync, spawn } = require('child_process');
const path = require('path');

const CANDIDATES = [
  process.env.STUDYMATE_PYTHON,
  'C:/Users/14200/AppData/Local/Programs/Python/Python313/python.exe',
  'C:/Users/14200/AppData/Local/Programs/Python/Python312/python.exe',
  'C:/Users/14200/.workbuddy-ai/binaries/python/versions/3.13.12/python.exe',
  'C:/Users/14200/AppData/Local/Programs/Python/Python314/python.exe',
  'python',
  'python3',
  'py',
].filter(Boolean);

const cache = {};

function probe(bin, code, timeout = 25000) {
  try {
    const r = spawnSync(bin, ['-c', code], { encoding: 'utf8', timeout, windowsHide: true });
    return r.status === 0;
  } catch {
    return false;
  }
}

/** 找到第一个满足 import 条件的 python 解释器 */
function findPython(key, importName) {
  if (key in cache) return cache[key];
  for (const bin of CANDIDATES) {
    if (probe(bin, `import ${importName}`)) {
      cache[key] = bin;
      return bin;
    }
  }
  cache[key] = null;
  return null;
}

function ytdlpBin() {
  return findPython('ytdlp', 'yt_dlp');
}

function asrBin() {
  return findPython('asr', 'faster_whisper');
}

/** 任意可用解释器（用于跑 asr.py 报错时给提示） */
function anyPython() {
  for (const bin of CANDIDATES) {
    if (probe(bin, 'import sys', 10000)) return bin;
  }
  return 'python';
}

function runPy(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { ...opts, windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d.toString(); if (opts.onData) opts.onData(d.toString()); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim().split('\n').slice(-5).join('\n') || `python exit ${code}`))));
  });
}

module.exports = {
  ytdlpBin,
  asrBin,
  anyPython,
  runPy,
  status: () => ({ ytdlp: ytdlpBin(), asr: asrBin(), python: anyPython() }),
  PY_DIR: process.env.STUDYMATE_PY_DIR || path.join(__dirname, '..', 'python'),
};
