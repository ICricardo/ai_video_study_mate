const { readSettings, isLocalBase } = require('./store');

function endpoint(baseUrl, pathPart) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('还没有配置模型接口地址');
  if (base.endsWith('/chat/completions')) return base;
  return base + pathPart;
}

/** data:audio/wav;base64,xxx -> { mime, buffer, ext } */
function parseDataUrl(dataUrl) {
  const m = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(String(dataUrl || ''));
  if (!m) throw new Error('附件格式不对，请重新上传');
  const mime = m[1].toLowerCase();
  const ext = ({ 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mpeg': 'mp3',
    'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac' })[mime]
    || (mime.startsWith('image/') ? mime.slice(6).replace('jpeg', 'jpg') : 'bin');
  return { mime, ext, buffer: Buffer.from(m[2], 'base64') };
}

function requireKey() {
  const s = readSettings();
  if (!s.apiKey && !isLocalBase(s.baseUrl)) {
    const err = new Error('还没有填写模型 API Key，请点右上角「设置」填入');
    err.code = 'NO_KEY';
    throw err;
  }
  return s;
}

/** 把底层网络错误翻译成人能看懂的话 */
function friendlyError(err, baseUrl) {
  const code = err?.cause?.code || err?.code || '';
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') {
    if (isLocalBase(baseUrl)) {
      const e = new Error('连不上本地模型服务，请确认 Ollama 正在运行（托盘图标），或点右上角切换回云端模型');
      e.code = 'LOCAL_DOWN';
      return e;
    }
    const e = new Error(`连不上模型接口 ${baseUrl}：${code}。如果你开了系统代理，这个服务可能不会自动走代理`);
    e.code = 'NET';
    return e;
  }
  if (err?.name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT') {
    const e = new Error('模型接口响应超时，网络可能不通');
    e.code = 'TIMEOUT';
    return e;
  }
  return err;
}

/**
 * 流式对话。onDelta(text) 逐段回调；返回完整文本。
 */
async function chatStream({ messages, temperature = 0.6, maxTokens = 3000, onDelta, signal }) {
  const s = requireKey();
  let res;
  const body = {
    model: s.model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: true,
  };
  // Ollama 思考型模型（qwen3.5 等）默认先输出 reasoning，正文 content 在后面。
  // 思考一旦吃满 max_tokens，正文就是空的，前端只剩“参考手册”一行——表现为“问一次不回，再问才回”。
  // 问答走直答模式：快，且不会把 token 预算耗在思考上。
  if (s.provider === 'ollama' || isLocalBase(s.baseUrl)) body.reasoning_effort = 'none';
  try {
    res = await fetch(endpoint(s.baseUrl, '/chat/completions'), {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s.apiKey || 'ollama'}`,
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw friendlyError(e, s.baseUrl);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    let msg = `模型接口返回 ${res.status}`;
    try {
      const j = JSON.parse(body);
      msg += `：${j.error?.message || j.message || ''}`;
    } catch {
      if (body) msg += `：${body.slice(0, 200)}`;
    }
    throw new Error(msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  let full = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload);
        const delta = json.choices?.[0]?.delta?.content || '';
        if (delta) {
          full += delta;
          if (onDelta) onDelta(delta);
        }
      } catch {
        /* 忽略不完整分片 */
      }
    }
  }
  if (!full.trim()) {
    throw new Error('模型没有返回正文（思考可能占满了 token 预算），请重试');
  }
  return full;
}

/** 非流式，用于结构化输出（生成讲义这种重活） */
async function chat({ messages, temperature = 0.3, maxTokens = 4000 }) {
  const s = requireKey();
  // 本地小模型生成整章讲义又慢又容易跑偏；如果云端有 Key，重活自动走云端
  let active = s;
  if (s.provider === 'ollama') {
    const cloud = s.profiles?.deepseek;
    if (cloud && cloud.apiKey) {
      active = { ...s, baseUrl: cloud.baseUrl, apiKey: cloud.apiKey, model: cloud.model };
    }
  }
  let res;
  try {
    res = await fetch(endpoint(active.baseUrl, '/chat/completions'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${active.apiKey || 'ollama'}`,
      },
      body: JSON.stringify({
        model: active.model,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: false,
      }),
    });
  } catch (e) {
    throw friendlyError(e, active.baseUrl);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`模型接口返回 ${res.status}：${body.slice(0, 200)}`);
  }
  const json = await res.json();
  return json.choices?.[0]?.message?.content || '';
}

function extractJSON(text) {
  if (!text) throw new Error('模型没有返回内容');
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) t = t.slice(start, end + 1);
  return JSON.parse(t);
}

/**
 * 把音频转成文字。走 Ollama 的 OpenAI 兼容 /v1/audio/transcriptions，
 * 这样即使聊天模型本身不支持音频输入，也能把课堂录音变成可提问的文字。
 */
async function transcribeAudio({ dataUrl, language = 'zh' }) {
  const s = requireKey();
  const { mime, ext, buffer } = parseDataUrl(dataUrl);
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), `audio.${ext}`);
  form.append('model', s.model);
  form.append('language', language);
  form.append('response_format', 'json');
  let res;
  try {
    res = await fetch(endpoint(s.baseUrl, '/audio/transcriptions'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.apiKey || 'ollama'}` },
      body: form,
    });
  } catch (e) {
    throw friendlyError(e, s.baseUrl);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`音频转写失败 ${res.status}：${body.slice(0, 200)}`);
  }
  const raw = await res.text();
  try {
    const j = JSON.parse(raw);
    return String(j.text || '').trim();
  } catch {
    return raw.trim();
  }
}

module.exports = { chat, chatStream, transcribeAudio, extractJSON };
