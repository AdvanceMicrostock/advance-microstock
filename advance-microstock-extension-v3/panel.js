import { DEFAULT_MODELS, Pool, loadConfig, saveKeys, saveModels, saveSettings, testKey, blobToPayload, fetchBlob,
  detectProvider, detectModelProvider, normalizeModelId, addHistory, getHistory, clearHistory } from './engine.js';
import { grabFromTab } from './grab.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mask = k => k.length > 12 ? k.slice(0, 6) + '…' + k.slice(-4) : '••••';
let cfg, items = [], uid = 0, running = false, ctl = null;
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2400); }

/* settings + icon toggle */
function bindSettings() {
  const s = cfg.settings;
  $('style').value = s.style; $('words').value = s.words; $('wordsV').textContent = s.words; $('extra').value = s.extra;
  $('banned').value = s.banned; $('concurrency').value = s.concurrency; $('autoRetry').checked = s.autoRetry; $('mjAr').checked = s.mjAr; $('mjExtra').value = s.mjExtra; $('breakdown').checked = s.breakdown;
  const upd = () => { s.style = $('style').value; s.words = +$('words').value; s.extra = $('extra').value; s.banned = $('banned').value;
    s.concurrency = +$('concurrency').value; s.autoRetry = $('autoRetry').checked; s.mjAr = $('mjAr').checked; s.mjExtra = $('mjExtra').value; s.breakdown = $('breakdown').checked; $('wordsV').textContent = s.words; saveSettings(s); };
  ['style', 'words', 'extra', 'banned', 'concurrency', 'autoRetry', 'mjAr', 'mjExtra', 'breakdown'].forEach(id => { $(id).addEventListener('input', upd); $(id).addEventListener('change', upd); });
  const hints = { auto: 'Gemini first → Mistral if it fails', gemini: 'Gemini only', mistral: 'Mistral only' };
  const paintMode = () => { document.querySelectorAll('#modeGroup button').forEach(b => b.classList.toggle('on', b.dataset.val === s.providerMode)); $('modeHint').textContent = hints[s.providerMode]; };
  paintMode();
  document.querySelectorAll('#modeGroup button').forEach(b => b.onclick = () => { s.providerMode = b.dataset.val; saveSettings(s); paintMode(); toast('Provider: ' + b.textContent + ' — ' + hints[s.providerMode]); });
  chrome.storage.local.get('ms_badge', d => { $('badge').checked = d.ms_badge !== false; });
  $('badge').onchange = () => { chrome.storage.local.set({ ms_badge: $('badge').checked }); toast($('badge').checked ? 'Image icon ON' : 'Image icon OFF'); };
}

/* items */
const wc = t => t.trim() ? t.trim().split(/\s+/).length : 0;
function addItem(o) { items.push({ id: ++uid, status: 'pending', prompt: '', error: '', ...o }); }
function addFiles(files) { let n = 0; for (const f of files) if (f.type.startsWith('image/')) { addItem({ name: f.name, blob: f, preview: URL.createObjectURL(f) }); n++; } renderList(); toast(n ? `${n} image(s) added` : 'No images found'); }
function addUrls(urls) {
  let n = 0;
  for (const u of urls) {
    if (items.some(i => i.url === u)) continue;
    let name = 'image-' + (uid + 1); try { if (!u.startsWith('data:')) name = decodeURIComponent(new URL(u).pathname.split('/').pop()) || name; } catch {}
    addItem({ name, url: u, preview: u }); n++;
  }
  renderList(); toast(n ? `${n} image(s) grabbed` : 'No new images found');
}
const partsHtml = pt => { const L = { subject: 'Subject', style: 'Style', lighting: 'Lighting', camera: 'Camera', colors: 'Colors' };
  const r = Object.keys(L).filter(k => pt?.[k]).map(k => `<div><b>${L[k]}:</b> ${esc(pt[k])}</div>`).join(''); return r ? `<details class="bk"><summary>Breakdown</summary>${r}</details>` : ''; };
function cardHtml(it) {
  const c = { pending: ['Pending', ''], working: ['Working…', 'working'], done: ['Done', 'done'], error: ['Failed', 'error'] }[it.status];
  return `<article class="card" data-id="${it.id}"><img src="${esc(it.preview)}" referrerpolicy="no-referrer" alt="">
    <div><div class="ch"><b>${esc(it.name)}</b><span class="chip ${c[1]}">${c[0]}</span></div>${it.error ? `<div class="err">${esc(it.error)}</div>` : it.used ? `<div class="used">🔑 Key #${it.used.key} · ${esc(it.used.model)}${it.used.tries ? ` · ${it.used.tries} retr${it.used.tries > 1 ? 'ies' : 'y'}` : ''}</div>` : '<div class="note" style="margin:0">Prompt appears below</div>'}</div>
    <textarea data-act="edit" placeholder="Prompt…">${esc(it.prompt)}</textarea>
    ${it.negative ? `<div class="lb2">Negative prompt</div><textarea class="neg" data-act="editneg">${esc(it.negative)}</textarea>` : ''}${partsHtml(it.parts)}
    <div class="ca"><em>${wc(it.prompt)} words</em><button class="mini" data-act="regen">↻</button><button class="mini" data-act="copy">Copy</button>${it.negative ? '<button class="mini" data-act="copyneg">Copy neg.</button>' : ''}<button class="mini danger" data-act="del">✕</button></div></article>`;
}
function renderList() {
  $('list').innerHTML = items.length ? items.map(cardHtml).join('') :
    '<div class="empty">No images yet.<br>Tap <b>Grab page images</b>, add files, or just hover any image on a website and tap the logo.</div>';
  refresh();
}
function updateCard(it) { const el = document.querySelector(`[data-id="${it.id}"]`); if (el) el.outerHTML = cardHtml(it); refresh(); }
function refresh() {
  const d = items.filter(i => i.status === 'done').length, e = items.filter(i => i.status === 'error').length;
  $('stats').textContent = `${d} done · ${e} failed`; $('genCount').textContent = items.length - d;
  $('bar').style.width = (items.length ? d / items.length * 100 : 0) + '%';
  const c = pv => `${cfg.keys.filter(k => k.provider === pv).length} key(s) / ${cfg.models.filter(m => m.provider === pv).length} model(s)`;
  $('apiStatus').textContent = `Gemini: ${c('gemini')} · Mistral: ${c('mistral')}. Each key uses only models of its own provider.`;
}
$('list').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const it = items.find(i => i.id === +b.closest('.card').dataset.id); if (!it) return;
  if (b.dataset.act === 'del') { items = items.filter(i => i !== it); renderList(); }
  if (b.dataset.act === 'copy') { await navigator.clipboard.writeText(it.prompt); toast('Copied'); }
  if (b.dataset.act === 'copyneg') { await navigator.clipboard.writeText(it.negative); toast('Negative prompt copied'); }
  if (b.dataset.act === 'regen') { it.status = 'pending'; runAll([it]); }
});
$('list').addEventListener('input', e => { const a = e.target.dataset.act; if (a !== 'edit' && a !== 'editneg') return; const it = items.find(i => i.id === +e.target.closest('.card').dataset.id); if (it) it[a === 'edit' ? 'prompt' : 'negative'] = e.target.value; });

/* generate */
async function runAll(only) {
  if (running) return toast('Already running');
  if (!cfg.keys.length) { toast('Add an API key first'); return openApi('k'); }
  const queue = (only || items).filter(i => i.status !== 'done');
  if (!queue.length) return toast('Nothing to generate');
  running = true; ctl = new AbortController(); $('generate').disabled = true; $('stop').disabled = false;
  const pool = new Pool(cfg.keys, cfg.models), s = cfg.settings;
  const worker = async () => {
    while (queue.length && !ctl.signal.aborted) {
      const it = queue.shift(); it.status = 'working'; it.error = ''; it.used = null; it.negative = ''; it.parts = null; updateCard(it);
      try {
        it.payload ||= await blobToPayload(it.blob || await fetchBlob(it.url));
        const r = await pool.run(it.payload, s, { signal: ctl.signal, onStatus: t => $('nowStat').textContent = t, onUsed: u => it.used = u });
        it.prompt = r.prompt; it.negative = r.negative; it.parts = r.parts; it.status = 'done';
        addHistory({ name: it.name, src: /^https?:/.test(it.url || '') ? it.url : '', prompt: r.prompt, negative: r.negative, tool: s.style });
      } catch (e) {
        it.status = e.message === 'Stopped' ? 'pending' : 'error'; it.error = e.message === 'Stopped' ? '' : e.message;
        if (e.dailyDone) { ctl.abort(); toast('Daily limit finished for all keys/models.'); }
      }
      updateCard(it);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, s.concurrency) }, worker));
  running = false; $('generate').disabled = false; $('stop').disabled = true; $('nowStat').textContent = 'Idle'; refresh();
  const f = items.filter(i => i.status === 'error').length; toast(f ? `${f} failed — tap ↻ or Generate again` : 'All prompts ready ✓');
}
$('generate').onclick = () => runAll(); $('stop').onclick = () => ctl?.abort();
$('clear').onclick = () => { ctl?.abort(); items = []; renderList(); };

/* export */
const done = () => items.filter(i => i.status === 'done' && i.prompt);
$('copyAll').onclick = async () => { const d = done(); if (!d.length) return toast('No prompts yet'); await navigator.clipboard.writeText(d.map(i => i.prompt).join('\n\n')); toast(`${d.length} prompts copied`); };
$('dlCsv').onclick = () => {
  const d = done(); if (!d.length) return toast('No prompts yet');
  const q = s => `"${String(s).replace(/"/g, '""')}"`;
  const a = document.createElement('a'); a.download = 'prompts.csv';
  a.href = URL.createObjectURL(new Blob(['\uFEFF' + [['filename', 'prompt', 'negative'], ...d.map(i => [i.name, i.prompt, i.negative || ''])].map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' })); a.click();
};

/* inputs */
$('grab').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  try { addUrls(await grabFromTab(tab.id)); } catch { toast("This page can't be scanned"); }
};
$('addFiles').onclick = () => $('files').click();
$('files').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
async function consumeGrab() {
  const { pendingGrab } = await chrome.storage.local.get('pendingGrab'); if (!pendingGrab) return;
  await chrome.storage.local.remove('pendingGrab'); addUrls(pendingGrab.urls || []);
}
chrome.storage.onChanged.addListener((c, a) => { if (a === 'local' && c.pendingGrab?.newValue) consumeGrab(); });

/* API & Models modal (same as the HTML tool) */
function renderApi() {
  $('keyList').innerHTML = cfg.keys.map((k, i) => {
    const st = k.state === 'invalid' ? ['bad', 'invalid'] : k.state === 'ok' ? ['ok', 'valid'] : ['ok', 'saved'];
    return `<div class="row"><span class="grow">#${i + 1} ${esc(mask(k.key))}</span><button class="tp" data-tp="${i}" title="Tap to switch provider">${k.provider}</button><span class="tag ${st[0]}">${st[1]}</span><button data-dk="${i}" title="Delete">✕</button></div>`;
  }).join('') || '<div class="note">No keys saved.</div>';
  $('modelList').innerHTML = cfg.models.map((m, i) =>
    `<div class="row"><span class="grow">${i + 1}. ${esc(m.id)}</span><span class="tag">${m.provider}</span><button class="mv" data-up="${i}">↑</button><button class="mv" data-dn="${i}">↓</button><button data-dm="${i}">✕</button></div>`
  ).join('') || '<div class="note">No models. Add one above.</div>';
  refresh();
}
function openApi(t) { $('ov').classList.add('show'); setTab(t || 'k'); renderApi(); }
function setTab(t) { $('paneK').style.display = t === 'k' ? '' : 'none'; $('paneM').style.display = t === 'm' ? '' : 'none'; $('tabK').classList.toggle('on', t === 'k'); $('tabM').classList.toggle('on', t === 'm'); }
$('openApi').onclick = () => openApi('k'); $('openApi2').onclick = () => openApi('k');
$('closeApi').onclick = () => $('ov').classList.remove('show'); $('ov').onclick = e => { if (e.target.id === 'ov') $('ov').classList.remove('show'); };
$('tabK').onclick = () => setTab('k'); $('tabM').onclick = () => setTab('m');
$('saveKey').onclick = async () => {
  const prov = $('keyProvider').value; let n = 0;
  const list = $('keyBox').value.split(/[\s,]+/).filter(Boolean);
  if (list.length) toast('Detecting key type…');
  for (const key of list) { if (cfg.keys.some(k => k.key === key)) continue; cfg.keys.push({ key, provider: prov === 'auto' ? await detectProvider(key) : prov }); n++; }
  await saveKeys(cfg.keys); $('keyBox').value = ''; renderApi(); toast(n ? `${n} key(s) added` : 'No new keys');
};
$('importKeys').onclick = () => $('keyFile').click();
$('keyFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; $('keyBox').value = await f.text(); e.target.value = ''; $('saveKey').click(); };
$('testKey').onclick = async () => { toast('Testing keys…'); let fixed = 0;
  for (const k of cfg.keys) {
    let r = await testKey(k.provider, k.key);
    if (r === 'invalid') { const o = k.provider === 'gemini' ? 'mistral' : 'gemini'; if (await testKey(o, k.key) === 'ok') { k.provider = o; r = 'ok'; fixed++; } }
    k.state = r; renderApi();
  }
  await saveKeys(cfg.keys); toast(fixed ? `Done — fixed provider of ${fixed} key(s)` : 'Key test finished'); };
$('clearKey').onclick = async () => { if (!cfg.keys.length || !confirm('Remove all API keys?')) return; cfg.keys = []; await saveKeys(cfg.keys); renderApi(); };
$('keyList').onclick = async e => {
  const t = e.target.closest('[data-tp]'), b = e.target.closest('[data-dk]');
  if (t) { const k = cfg.keys[+t.dataset.tp]; k.provider = k.provider === 'gemini' ? 'mistral' : 'gemini'; k.state = ''; }
  else if (b) cfg.keys.splice(+b.dataset.dk, 1); else return;
  await saveKeys(cfg.keys); renderApi();
};
$('addModel').onclick = async () => {
  const id = normalizeModelId($('customModelInput').value); if (!id) return toast('Type a model ID');
  if (cfg.models.some(m => m.id === id)) return toast('Model already in list');
  const p = $('modelProvider').value; cfg.models.unshift({ id, provider: p === 'auto' ? detectModelProvider(id) : p });
  await saveModels(cfg.models); $('customModelInput').value = ''; renderApi(); toast(`Model ${id} added at the top (first priority)`);
};
$('resetModels').onclick = async () => { cfg.models = DEFAULT_MODELS.map(m => ({ ...m })); await saveModels(cfg.models); renderApi(); };
$('modelList').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return; const m = cfg.models;
  if (b.dataset.dm != null) m.splice(+b.dataset.dm, 1);
  else if (b.dataset.up != null && +b.dataset.up > 0) { const i = +b.dataset.up; [m[i - 1], m[i]] = [m[i], m[i - 1]]; }
  else if (b.dataset.dn != null && +b.dataset.dn < m.length - 1) { const i = +b.dataset.dn; [m[i + 1], m[i]] = [m[i], m[i + 1]]; }
  await saveModels(m); renderApi();
};

$('exportBk').onclick = () => {
  const a = document.createElement('a'); a.download = 'advance-microstock-backup.json';
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ keys: cfg.keys.map(k => ({ key: k.key, provider: k.provider })), models: cfg.models, settings: cfg.settings }, null, 2)], { type: 'application/json' })); a.click();
};
$('importBk').onclick = () => $('bkFile').click();
$('bkFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (Array.isArray(d.keys)) cfg.keys = d.keys.map(k => ({ key: k.key, provider: k.provider || 'gemini' }));
    if (Array.isArray(d.models)) cfg.models = d.models;
    if (d.settings) Object.assign(cfg.settings, d.settings);
    await Promise.all([saveKeys(cfg.keys), saveModels(cfg.models), saveSettings(cfg.settings)]);
    bindSettings(); renderApi(); toast('Backup restored ✓');
  } catch { toast('Invalid backup file'); }
};
let hist = [];
async function loadHist() {
  hist = await getHistory(); $('histCount').textContent = hist.length;
  $('histList').innerHTML = hist.map((h, i) => `<div class="hrow"><div class="ht" title="${esc(h.prompt)}">${esc(h.prompt.slice(0, 170))}</div><button class="mini" data-hc="${i}">Copy</button></div>`).join('') || '<div class="note">Nothing yet.</div>';
}
$('histList').onclick = async e => { const b = e.target.closest('[data-hc]'); if (!b) return; await navigator.clipboard.writeText(hist[+b.dataset.hc].prompt); toast('Copied'); };
$('histClear').onclick = async () => { await clearHistory(); loadHist(); };
chrome.storage.onChanged.addListener((c, a) => { if (a === 'local' && c.ms_history) loadHist(); });
(async () => { cfg = await loadConfig(); loadHist(); bindSettings(); renderList(); renderApi(); await consumeGrab(); })();
