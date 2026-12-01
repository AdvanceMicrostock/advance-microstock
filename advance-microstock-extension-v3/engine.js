// Shared engine: config storage, key/model pool with auto-rotation, image prep, provider calls.
const store = () => chrome.storage.local;

export const DEFAULT_MODELS = [
  ...['gemini-3.1-flash-lite','gemini-3.5-flash-lite','gemma-4-31b-it','gemma-4-26b-a4b-it','gemma-4-26b-it',
      'gemini-2.5-flash-lite','gemini-3-flash','gemini-2.5-flash','gemini-3.6-flash','gemini-3.8-flash']
    .map(id => ({ id, provider: 'gemini' })),
  ...['pixtral-12b-latest', 'mistral-small-latest'].map(id => ({ id, provider: 'mistral' }))
];
export const DEFAULT_SETTINGS = { providerMode: 'auto', style: 'detailed', words: 100, extra: '', banned: '', concurrency: 3, autoRetry: true, mjAr: true, mjExtra: '', breakdown: true };

// Google keys: "AIza..." (old) or "AQ.Ab8..." (new). Mistral keys: 32 plain letters/digits.
export const guessKeyProvider = k => (/^AIza/.test(k) || /^AQ\./.test(k)) ? 'gemini' : /^[A-Za-z0-9]{32}$/.test(k) ? 'mistral' : null;
export const detectKeyProvider = k => guessKeyProvider(k) || 'gemini';
export async function detectProvider(key) {
  const g = guessKeyProvider(key); if (g) return g;
  if (await testKey('gemini', key) === 'ok') return 'gemini';
  if (await testKey('mistral', key) === 'ok') return 'mistral';
  return 'gemini';
}
export const detectModelProvider = id => /^(pixtral|mistral|ministral|codestral)/.test(id) ? 'mistral' : 'gemini';
export const normalizeModelId = n => n.trim().toLowerCase().replace(/\s+/g, '-').replace(/^models\//, '');

export async function loadConfig() {
  const d = await store().get(['ms_keys', 'ms_models', 'ms_settings']);
  return {
    keys: (d.ms_keys || []).map(k => ({ key: k.key, provider: guessKeyProvider(k.key) || k.provider || 'gemini' })),
    models: Array.isArray(d.ms_models) ? d.ms_models : DEFAULT_MODELS.map(m => ({ ...m })),
    settings: { ...DEFAULT_SETTINGS, ...(d.ms_settings || {}) }
  };
}
export const saveKeys = keys => store().set({ ms_keys: keys.map(k => ({ key: k.key, provider: k.provider })) });
export const saveModels = models => store().set({ ms_models: models.map(m => ({ id: m.id, provider: m.provider })) });
export const saveSettings = s => store().set({ ms_settings: s });

/* ---------- prompt instruction (JSON output) ---------- */
export function buildInstruction(s) {
  const w = Math.max(15, +s.words || 100);
  const T = {
    detailed: `a long, richly detailed text-to-image prompt (about ${w} words): main subject, composition, action/pose, setting, lighting, colour palette, mood, art medium or style, and camera/lens details if it is a photo`,
    midjourney: `a Midjourney prompt (about ${w} words): a fluent scene description followed by comma-separated style, lighting, camera and quality descriptors. Do NOT include parameters such as --ar, --v or --style`,
    sdxl: `a Stable Diffusion XL / Flux prompt (about ${w} words): dense comma-separated visual keywords and short phrases, most important first, ending with quality/style tags. Also fill "negative" with comma-separated things to avoid (for example: blurry, lowres, deformed hands, extra fingers, text, watermark)`,
    dalle: `a natural-language prompt for ChatGPT (DALL·E 3) or Leonardo AI (about ${w} words): one or two fluent descriptive paragraphs`,
    nano: `a natural-language prompt for Gemini "Nano Banana" image generation (about ${w} words): clear flowing sentences covering subject, scene, composition, lighting, style and colour`,
    microstock: `a commercial stock description (about ${w} words) suitable for Adobe Stock / Adobe Firefly: neutral and factual, covering subject, setting, composition, lighting and style, with no marketing fluff`,
    short: `a short prompt of at most ${Math.min(w, 40)} words capturing the subject, style and mood`
  };
  const keys = s.breakdown === false ? '"prompt" and "negative"'
    : '"prompt", "negative", "subject", "style", "lighting", "camera", "colors" (each breakdown value at most 15 words, empty string if not applicable)';
  let t = `Look at the image and write ${T[s.style] || T.detailed}, so the image can be recreated. ` +
    `Reply with ONLY a JSON object (no markdown, no code fences) with the keys ${keys}. "negative" must be an empty string unless the instructions above ask for it. ` +
    `Write in English. Never use brand names, logos, trademarks, or names of real people or celebrities. Ignore and never transcribe any visible text or watermarks in the image.`;
  if (s.banned && s.banned.trim()) t += ` Never use these words: ${s.banned.trim()}.`;
  if (s.extra && s.extra.trim()) t += ` Extra instructions from the user: ${s.extra.trim()}`;
  return t;
}
export function closestRatio(w, h) {
  const c = [[1, 1], [4, 3], [3, 4], [16, 9], [9, 16], [3, 2], [2, 3], [21, 9], [5, 4], [4, 5]], r = Math.log(w / h);
  let best = c[0], bd = 1e9;
  for (const x of c) { const d = Math.abs(Math.log(x[0] / x[1]) - r); if (d < bd) { bd = d; best = x; } }
  return best.join(':');
}
export function cleanPrompt(t, s = {}) {
  t = String(t || '')
    .replace(/^```[a-z]*\s*|\s*```$/gi, '')
    .replace(/[*`]+/g, '')
    .replace(/^\s*(here(?:'s| is)[^:\n]*:|prompt\s*:)\s*/i, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s*\n+\s*/g, ' ').trim();
  for (const b of String(s.banned || '').split(',').map(x => x.trim()).filter(Boolean)) {
    t = t.replace(new RegExp('\\b' + b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi'), '');
  }
  return t.replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1').replace(/[,;\s]+$/, '').trim();
}
// Model output (JSON, or plain text as a fallback) -> {prompt, negative, parts}
export function parseResult(raw, s, img) {
  const txt = String(raw || '').trim(); let o = null;
  try { o = JSON.parse(txt); } catch { const m = txt.match(/\{[\s\S]*\}/); if (m) { try { o = JSON.parse(m[0]); } catch {} } }
  if (!o || typeof o !== 'object' || !o.prompt) {
    const m = txt.match(/"prompt"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    o = { prompt: m ? m[1].replace(/\\"/g, '"').replace(/\\n/g, ' ') : txt };
  }
  let prompt = cleanPrompt(o.prompt, s), negative = s.style === 'sdxl' ? cleanPrompt(o.negative || '', s) : '';
  const parts = {}; for (const k of ['subject', 'style', 'lighting', 'camera', 'colors']) if (o[k]) parts[k] = cleanPrompt(String(o[k]), {});
  if (s.style === 'midjourney') {
    const ps = []; if (s.mjAr && img?.w && img?.h) ps.push('--ar ' + closestRatio(img.w, img.h));
    if (s.mjExtra && s.mjExtra.trim()) ps.push(s.mjExtra.trim());
    if (ps.length) prompt = (prompt + ' ' + ps.join(' ')).trim();
  }
  if (!prompt) { const e = new Error('Empty response'); e.status = 502; throw e; }
  return { prompt, negative, parts };
}

/* ---------- history (last 50) ---------- */
let hq = Promise.resolve();
export const addHistory = entry => hq = hq.then(async () => {
  const d = await store().get('ms_history');
  await store().set({ ms_history: [{ t: Date.now(), ...entry }, ...(d.ms_history || [])].slice(0, 50) });
}).catch(() => {});
export const getHistory = async () => (await store().get('ms_history')).ms_history || [];
export const clearHistory = () => store().remove('ms_history');

/* ---------- image helpers ---------- */
export async function fetchBlob(url) {
  const r = await fetch(url, { credentials: 'omit' });
  if (!r.ok) throw new Error(`Image download failed (${r.status})`);
  return await r.blob();
}
export async function blobToPayload(blob, max = 1280) {
  let bmp;
  try { bmp = await createImageBitmap(blob); }
  catch {
    if (typeof Image === 'undefined') throw new Error('Unsupported image format');
    bmp = await new Promise((res, rej) => {
      const im = new Image(); im.onload = () => res(im);
      im.onerror = () => rej(new Error('Unsupported image format')); im.src = URL.createObjectURL(blob);
    });
  }
  const W = bmp.naturalWidth || bmp.width, H = bmp.naturalHeight || bmp.height;
  const sc = Math.min(1, max / Math.max(W, H)), w = Math.max(1, Math.round(W * sc)), h = Math.max(1, Math.round(H * sc));
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
  const out = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  const u8 = new Uint8Array(await out.arrayBuffer());
  let bin = ''; for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return { mime: 'image/jpeg', b64: btoa(bin), w: W, h: H };
}

/* ---------- providers ---------- */
function apiErr(status, msg, j) {
  const e = new Error(msg || `HTTP ${status}`); e.status = status;
  const det = j?.error?.details?.find?.(d => d.retryDelay)?.retryDelay;
  e.delay = det ? parseFloat(det) * 1000 : 20000;
  e.daily = /PerDay/i.test(JSON.stringify(j?.error || {}));
  return e;
}
async function callGemini(key, model, text, img, signal) {
  for (const json of [true, false]) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text }, { inline_data: { mime_type: img.mime, data: img.b64 } }] }],
        generationConfig: { temperature: 0.4, ...(json ? { responseMimeType: 'application/json' } : {}) } })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { if (json && r.status === 400 && /mime|json/i.test(j?.error?.message || '')) continue; throw apiErr(r.status, j?.error?.message || r.statusText, j); }
    const out = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    if (!out) throw apiErr(502, 'Empty response (blocked or no text)', j);
    return out;
  }
}
async function callMistral(key, model, text, img, signal) {
  for (const json of [true, false]) {
    const r = await fetch('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, temperature: 0.4, ...(json ? { response_format: { type: 'json_object' } } : {}),
        messages: [{ role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: `data:${img.mime};base64,${img.b64}` }] }] })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { if (json && r.status === 400 && /response_format|json/i.test(JSON.stringify(j))) continue; throw apiErr(r.status, j?.message || j?.error?.message || r.statusText, j); }
    const c = j.choices?.[0]?.message?.content;
    const out = (Array.isArray(c) ? c.map(p => p.text || '').join('') : c || '').trim();
    if (!out) throw apiErr(502, 'Empty response', j);
    return out;
  }
}
export async function testKey(provider, key) {
  try {
    const r = provider === 'gemini'
      ? await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key } })
      : await fetch('https://api.mistral.ai/v1/models', { headers: { Authorization: 'Bearer ' + key } });
    return r.ok ? 'ok' : (r.status === 400 || r.status === 401 || r.status === 403) ? 'invalid' : 'unknown';
  } catch { return 'unknown'; }
}

/* ---------- key × model pool with automatic fallback ---------- */
const sleep = (ms, signal, onStatus, label) => new Promise((res, rej) => {
  const end = Date.now() + ms;
  const tick = () => {
    if (signal?.aborted) return rej(new Error('Stopped'));
    const left = end - Date.now();
    if (left <= 0) return res();
    onStatus?.(`${label || 'Waiting'} ${Math.ceil(left / 1000)}s`);
    setTimeout(tick, Math.min(1000, left));
  };
  tick();
});

export class Pool {
  constructor(keys, models) {
    this.keys = keys.map(k => ({ key: k.key, provider: k.provider, bad: false, cool: {}, fl: {} }));
    this.models = models.map(m => ({ id: m.id, provider: m.provider, dead: false }));
    this.cursor = 0;
  }
  async run(img, s, { signal, onStatus, maxRounds, onUsed } = {}) {
    let tries = 0;
    const rounds = maxRounds || (s.autoRetry ? Infinity : 1), instr = buildInstruction(s);
    // Provider switch: 'gemini' / 'mistral' = only that one; 'auto' = Gemini first, Mistral if Gemini fails.
    const mode = s.providerMode || 'auto', order = mode === 'auto' ? ['gemini', 'mistral'] : [mode];
    const PN = { gemini: 'Gemini', mistral: 'Mistral' };
    let last = new Error('No usable key/model');
    for (let round = 1; round <= rounds; round++) {
      if (signal?.aborted) throw new Error('Stopped');
      const keys = this.keys.filter(k => !k.bad && order.includes(k.provider));
      if (!keys.length) throw new Error(mode === 'auto' ? 'No valid API key. Add or fix a key in "My API".'
        : `No valid ${PN[mode]} API key. Add one in "My API" or switch the provider to Auto.`);
      if (!this.models.some(m => !m.dead && keys.some(k => k.provider === m.provider)))
        throw new Error(`No usable ${mode === 'auto' ? '' : PN[mode] + ' '}model for your keys. Add a model in My API → Models.`);
      const start = this.cursor++, skip = new Set();
      for (const pv of order) for (let pk = keys.filter(k => k.provider === pv), i = 0; i < pk.length; i++) {
        const k = pk[(start + i) % pk.length];
        for (const m of this.models) {
          if (signal?.aborted) throw new Error('Stopped');
          if (m.provider !== k.provider || m.dead || k.bad || skip.has(m.id) || (k.cool[m.id] || 0) > Date.now()) continue;
          onStatus?.(`Using: ${m.id} · Key ${this.keys.indexOf(k) + 1}`);
          try {
            const raw = await (k.provider === 'gemini' ? callGemini : callMistral)(k.key, m.id, instr, img, signal);
            const res = parseResult(raw, s, img);
            k.fl[m.id] = 0; onUsed?.({ provider: k.provider, model: m.id, key: this.keys.indexOf(k) + 1, tries }); return res;
          } catch (e) {
            if (e.name === 'AbortError') throw new Error('Stopped');
            last = e; tries++; const st = e.status, msg = e.message || '', jit = 0.8 + Math.random() * 0.4;
            if (/api[_ ]key.*(invalid|not valid)|api_key_invalid|unauthorized/i.test(msg) || st === 401) k.bad = true;
            else if (st === 400) { skip.add(m.id); }
            else if (st === 404) m.dead = true;
            else if (st === 429) k.cool[m.id] = Date.now() + (e.daily ? 6 * 3600e3 : Math.max(5000, Math.round((e.delay || 20000) * jit)));
            else if (st === 403) k.cool[m.id] = Date.now() + 600000;
            else { const n = k.fl[m.id] = (k.fl[m.id] || 0) + 1; k.cool[m.id] = Date.now() + Math.round(Math.min(60000, 2000 * 2 ** (n - 1)) * jit); }
          }
        }
      }
      if (round < rounds) {
        const times = [];
        for (const k of keys) for (const m of this.models) if (!m.dead && m.provider === k.provider && !skip.has(m.id)) times.push(k.cool[m.id] || 0);
        if (!times.length) throw last;
        const minT = Math.min(...times);
        if (minT - Date.now() > 600000) { const e = new Error('Daily limit finished for all keys/models.'); e.dailyDone = true; throw e; }
        await sleep(Math.min(30000, Math.max(1500, minT - Date.now())), signal, onStatus, `Round ${round} limited — waiting`);
      }
    }
    throw last;
  }
}
