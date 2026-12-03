const APP = 'http://localhost:5178';
const statusEl = document.getElementById('status');

/** 探一次服务是否活着（带超时，避免卡住） */
async function ping(timeout = 700) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(APP + '/api/health', { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) return false;
    const j = await res.json();
    return !!j;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function go() {
  // 用 replace，避免返回键回到这个中转页
  location.replace(APP + '/');
}

async function boot() {
  document.body.classList.remove('error');

  // 服务刚启动时可能还没监听，重试一会儿
  for (let i = 0; i < 14; i++) {
    if (await ping()) return go();
    if (i === 3) statusEl.textContent = '还在启动，稍等一下…';
    if (i === 8) statusEl.textContent = '再等等，服务可能在初始化…';
    await new Promise((r) => setTimeout(r, 420));
  }

  document.body.classList.add('error');
  document.getElementById('hint').textContent =
    '提示：如果服务确实在跑，可能是端口被占用，检查 http://localhost:5178';
}

document.getElementById('retry').addEventListener('click', () => {
  document.getElementById('hint').textContent = '';
  boot();
});

document.getElementById('open').addEventListener('click', go);

boot();
