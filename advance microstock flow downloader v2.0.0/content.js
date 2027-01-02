(() => {
  if (window.__flowDl) return;
  window.__flowDl = true;
  let running = false, stop = false;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const bg = async (type, data = {}) => {
    const r = await chrome.runtime.sendMessage({ bg: true, type, ...data });
    if (r?.error) throw new Error(r.error);
    return r?.v;
  };
  // Log o count storage e thake, tai panel bondho korle-o harabe na
  let logs = [], saving = Promise.resolve();
  const tell = (text, extra = {}) => {
    logs = [text, ...logs].slice(0, 60);
    const data = { log: logs, ...(extra.ok !== undefined && { stats: { ok: extra.ok, failed: extra.failed } }), alert: extra.alert ? text : '' };
    saving = saving.then(() => chrome.storage.local.set(data)).catch(() => {});
  };

  // History duita jaygay: extension storage + Flow page er localStorage (backup)
  async function loadHistory() {
    const s = await chrome.storage.local.get(['done', 'pending']);
    let b = {};
    try { b = JSON.parse(localStorage.getItem('flowDlHistory')) || {}; } catch {}
    return { done: new Set([...(s.done || []), ...(b.done || [])]), pending: new Set([...(s.pending || []), ...(b.pending || [])]) };
  }
  async function saveHistory(h) {
    const data = { done: [...h.done], pending: [...h.pending].filter(k => !h.done.has(k)) };
    await chrome.storage.local.set(data);
    try { localStorage.setItem('flowDlHistory', JSON.stringify(data)); } catch {}
  }

  // Menu animation thama porjonto opekkha
  async function settle(el) {
    let last = '';
    await waitFor(() => { const r = box(el), now = r.left + ',' + r.top; const same = now === last; last = now; return same; }, 2000);
  }
  // Click er jaygay sotti oi button ta ache kina (Copy / Move to bin e jeno na pore)
  function onTop(el) {
    const r = box(el), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const row = el.closest('[role="menuitem"],button') || el.parentElement;
    return !!hit && row.contains(hit);
  }
  const box = el => el.getBoundingClientRect();
  const shown = el => { const r = box(el); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const at = (el, button) => { const r = box(el); return bg('mouse', { x: r.left + r.width / 2, y: r.top + r.height / 2, button }); };

  async function waitFor(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end && !stop) {
      const v = await fn();
      if (v) return v;
      await sleep(200);
    }
    return null;
  }

  // Thik ei lekha ta jei element e ache (icon er naam alada line e thake)
  function byText(text) {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      if (n.nodeValue.trim() === text && shown(n.parentElement)) return n.parentElement;
    }
    return null;
  }

  // Image er sthayi porichoy: page reload ba extension bondho holeo bodlay na
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
  const ids = new WeakMap();
  async function keyOf(img) {
    const src = img.currentSrc || img.src;
    if (ids.get(img)?.src === src) return ids.get(img).key;
    const project = location.pathname.match(UUID)?.[0];
    const find = t => (t.match(UUID) || []).filter(x => x !== project).pop();
    let key = src.startsWith('http') && find(decodeURIComponent(src.split('#')[0].split(/[?&](?:sig|signature|token|expires|x-goog)/i)[0]));
    for (let el = img, n = 0; !key && el && n < 6; el = el.parentElement, n++) {
      if (el.querySelectorAll('img').length > 1) break;
      key = find([...el.attributes].filter(a => /^(href|data-.*id.*)$/i.test(a.name)).map(a => a.value).join(' '));
    }
    if (!key) {
      try {
        const buf = await (await fetch(src)).arrayBuffer();
        key = [...new Uint8Array(await crypto.subtle.digest('SHA-1', buf))].map(x => x.toString(16).padStart(2, '0')).join('');
      } catch { key = src.split('?')[0]; }
    }
    ids.set(img, { src, key });
    return key;
  }

  // Age namano image e sobuj border
  const mark = img => { img.style.outline = '4px solid #34a853'; img.style.outlineOffset = '-4px'; };

  const tiles = () => [...document.images].filter(i => shown(i) && box(i).width >= 150 && box(i).height >= 90)
    .sort((a, b) => box(a).top - box(b).top || box(a).left - box(b).left);

  function scroller() {
    let el = tiles()[0]?.parentElement;
    while (el && !(el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    return el || document.scrollingElement;
  }

  async function closeMenus() { await bg('escape'); await sleep(250); await bg('escape'); await sleep(250); }

  async function openMenu(img) {
    await at(img);
    await sleep(500);
    const r = box(img);
    const inTile = [...document.querySelectorAll('button,[role="button"]')].filter(b => {
      const q = box(b), x = q.left + q.width / 2, y = q.top + q.height / 2;
      return shown(b) && q.width < 80 && x > r.left && x < r.right && y > r.top && y < r.top + 70;
    });
    const more = inTile.find(b => /more_vert|more|option/i.test(b.textContent + ' ' + (b.getAttribute('aria-label') || '')));
    if (more) await at(more, 'left');
    let item = await waitFor(() => byText('Download'), 2500);
    if (!item) {            // bikolpo: right click
      await at(img, 'right');
      item = await waitFor(() => byText('Download'), 2500);
    }
    return item;
  }

  // 4K line er pashe 'Upgrade' button thakle locked
  function locked(label) {
    const up = byText('Upgrade');
    const el = label.closest('[role="menuitem"],button');
    if (el && (el.disabled || el.getAttribute('aria-disabled') === 'true')) return true;
    return !!up && Math.abs(box(up).top - box(label).top) < 30;
  }

  // Click na dhorle (menu khola thakle) onno upay e abar cheshta
  async function pick(quality, opt, since, alone) {
    const started = async () => alone && await bg('downloaded', { since }) > 0;
    const item = () => opt.closest('[role="menuitem"],button,li,[tabindex]') || opt.parentElement;
    const ways = [
      ['mouse click', () => onTop(opt) && at(opt, 'left')],
      ['direct click', () => opt.click()],
      ['Enter key', async () => { item().focus(); await bg('enter'); }],
    ];
    for (const [name, go] of ways) {
      if (stop) return;
      tell(`${quality}: ${name}`);
      await go();
      // download shuru holo, ba menu bondho holo = click dhoreche
      if (await waitFor(async () => await started() || !opt.isConnected || !shown(opt), 4000)) return;
    }
    throw new Error(quality + ' click Flow nicche na');
  }

  async function downloadOne(img, quality, fallback, since, alone) {
    const item = await openMenu(img);
    if (!item) throw new Error('Menu/Download button paoa jayni');
    await settle(item);
    await at(item);
    let opt = await waitFor(() => byText(quality), 2000);
    if (!opt && onTop(item)) { await at(item, 'left'); opt = await waitFor(() => byText(quality), 3000); }
    if (!opt) throw new Error(quality + ' option paoa jayni');
    await settle(opt);
    let used = quality;
    if (locked(opt)) {
      if (quality !== '4K' || !fallback) return 'LOCKED';
      used = '2K';
      opt = byText('2K');
      if (!opt) throw new Error('2K option paoa jayni');
    }
    // mouse age pashe, tarpor option e, jate submenu bondho na hoy
    const a = box(item), b = box(opt);
    await bg('mouse', { x: b.left + b.width / 2, y: a.top + a.height / 2 });
    await at(opt);
    await sleep(300);
    opt = byText(used);
    if (!opt || !onTop(opt)) throw new Error('RETRY');
    await pick(used, opt, since, alone);
    return used;
  }

  async function run({ quality, fallback, delay, parallel, retry }) {
    running = true; stop = false; view();
    let ok = 0, failed = 0, end = 0, num = 0;
    let batch = [], since = 0;
    const tried = new Set();
    logs = (await chrome.storage.local.get('log')).log || [];
    try {
      const h = await loadHistory();
      if (retry) h.pending.clear();
      await saveHistory(h);

      const slow = () => { if (parallel > 1) { parallel = 1; tell('Somossa hoyeche, ekhon theke ekta ekta kore namabe.', { ok, failed }); } };

      // Batch er sob download shuru howa porjonto opekkha, tarpor history te save
      const flush = async () => {
        if (!batch.length) return;
        tell(`${batch.length} ta download er opekkha...`);
        const all = await waitFor(async () => await bg('downloaded', { since }) >= batch.length, 180000);
        if (all) {
          ok += batch.length;
          batch.forEach(b => { h.done.add(b.key); if (b.img.isConnected) mark(b.img); });
          await saveHistory(h);
          tell(`Image ${batch.map(b => b.num).join(', ')}: OK (history te save holo)`, { ok, failed });
        } else {
          failed += batch.length;
          tell(`Image ${batch.map(b => b.num).join(', ')}: download nishchit hoyni. Downloads folder dekhun.`, { ok, failed });
          slow();
        }
        batch = [];
      };

      await bg('attach');
      await sleep(800);
      scroller().scrollTop = 0;
      await sleep(1200);
      while (!stop) {
        let img, key;
        for (const i of tiles()) {
          const k = await keyOf(i) + '|' + quality;
          if (h.done.has(k)) { mark(i); continue; }
          if (h.pending.has(k)) { i.style.outline = '4px solid #ff9800'; continue; }
          i.style.outline = '';
          if (!tried.has(k)) { img = i; key = k; break; }
        }
        if (!img) {
          const s = scroller(), before = s.scrollTop;
          s.scrollTop += s.clientHeight * 0.7;
          await sleep(1500);
          end = s.scrollTop <= before + 2 ? end + 1 : 0;
          if (end >= 2) break;
          continue;
        }
        tried.add(key);
        num++;
        img.scrollIntoView({ block: 'center' });
        await sleep(600);
        tell(`Image ${num}: ${quality} click hocche...`, { ok, failed });
        try {
          if (!batch.length) since = Date.now() - 500;
          let used;
          for (let n = 1; ; n++) {
            try { used = await downloadOne(img, quality, fallback, since, !batch.length); break; }
            catch (e) {
              if (e.message !== 'RETRY') throw e;
              if (n === 3) throw new Error('Thik jaygay click kora gelo na');
              await closeMenus();
            }
          }
          if (used === 'LOCKED') {
            tell(`${quality} apnar plan e nei. Flow te "Upgrade" korun, ba 2K select korun.`, { alert: true });
            break;
          }
          batch.push({ key, img, num });
          h.pending.add(key);          // click holei sathe sathe save
          await saveHistory(h);
        } catch (e) {
          failed++;
          tell(`Image ${num}: ${e.message}`, { ok, failed });
          slow();
        }
        await closeMenus();
        if (batch.length >= parallel) await flush();
        await sleep(delay * 1000);
      }
      await closeMenus();
      if (!stop) await flush();
    } catch (e) {
      tell('Error: ' + e.message, { alert: true });
    }
    await bg('detach').catch(() => {});
    running = false; view();
    tell(`Shesh. Download: ${ok}, fail: ${failed}`, { ok, failed, finished: true });
  }

  // ---------- Page er bhetorer panel (shudhu ei Flow tab e) ----------
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
  *{box-sizing:border-box;font-family:Inter,system-ui,"Segoe UI",sans-serif}
  [hidden]{display:none!important}
  .box{position:fixed;z-index:2147483647;color:#f6f3ec;background:#070b13;border:1px solid rgba(214,168,90,.4);box-shadow:0 8px 30px rgba(0,0,0,.6);font-size:12px}
  #panel{top:0;right:0;bottom:0;width:290px;display:flex;flex-direction:column}
  header{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid rgba(214,168,90,.25);background:#0a101c}
  header img,#handle img{width:28px;height:28px;border-radius:50%}
  .bt{flex:1;line-height:1.15}.l1{font-weight:900;font-size:14px}.l1 b{color:#e6bd74}
  .l2{font-size:9px;font-weight:800;letter-spacing:.12em;color:#aab4c9}
  .body{display:flex;flex-direction:column;gap:8px;padding:10px;min-height:0;flex:1}
  .card{display:flex;flex-direction:column;gap:7px;padding:8px;border-radius:10px;background:#0b1220;border:1px solid #1d2b47}
  label{display:flex;align-items:center;justify-content:space-between;gap:8px}
  select,input[type=number]{background:#0b1220;color:#f6f3ec;border:1px solid #35446b;border-radius:7px;padding:4px 6px;width:130px}
  input[type=checkbox]{accent-color:#d6a85a}
  button{border:1px solid #35446b;background:#141c2c;color:#e3e8f1;border-radius:8px;padding:7px 10px;cursor:pointer;font-weight:700;font-size:12px}
  button:hover{border-color:#f0cf8e}
  #start{background:linear-gradient(120deg,#f6dca0,#d6a85a);color:#1a1204;border:0;font-weight:900}
  .row{display:flex;gap:6px}.row button{flex:1}
  #alert{color:#f0b429;font-weight:700}
  #log{flex:1;overflow:auto;white-space:pre-wrap;color:#aab4c9;font-size:11px;background:#0e1423;border:1px solid #252f4b;border-radius:10px;padding:8px}
  #mini{left:10px;bottom:10px;width:215px;border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:6px}
  #handle{right:0;top:40%;border-radius:12px 0 0 12px;padding:8px;cursor:pointer;display:flex;gap:4px;align-items:center}
  </style>
  <div class="box" id="panel">
    <header><img alt=""><div class="bt"><div class="l1">Advance <b>Microstock</b></div><div class="l2">FLOW DOWNLOADER</div></div><button id="min">»</button></header>
    <div class="body">
      <div class="card">
        <label>Quality<select id="quality"><option value="1K">1K (Original)</option><option value="2K" selected>2K (default)</option><option value="4K">4K (Upgrade)</option></select></label>
        <label>Ek sathe koyta<select id="parallel"><option>1</option><option selected>2</option><option>3</option></select></label>
        <label>Gap (second)<input type="number" id="delay" value="2" min="1" max="60"></label>
        <label>4K locked hole 2K namao<input type="checkbox" id="fallback"></label>
      </div>
      <button id="start">▶ Download All</button>
      <div class="row"><button id="retry">Komla abar</button><button id="reset">History mucho</button></div>
      <div id="saved"></div><div id="count"></div><div id="alert"></div><div id="log"></div>
    </div>
  </div>
  <div class="box" id="mini" hidden><b>Advance Microstock</b><div id="mcount"></div><div id="mlog"></div><button id="stop">■ Stop</button></div>
  <div class="box" id="handle" hidden><img alt="">«</div>`;
  const $ = id => root.getElementById(id);
  root.querySelectorAll('img').forEach(i => i.src = chrome.runtime.getURL('icons/logo.png'));
  document.documentElement.append(host);

  let minimized = false;
  function view() {
    $('panel').hidden = running || minimized;
    $('mini').hidden = !running;
    $('handle').hidden = running || !minimized;
  }
  const minimize = v => { minimized = v; chrome.storage.local.set({ minimized: v }); view(); };

  async function render() {
    const s = await chrome.storage.local.get(['done', 'pending', 'log', 'stats', 'alert']);
    $('saved').textContent = `History: ${s.done?.length || 0} namano, ${s.pending?.length || 0} komla`;
    $('count').textContent = $('mcount').textContent = s.stats ? `Download: ${s.stats.ok} | Fail: ${s.stats.failed}` : '';
    $('log').textContent = (s.log || []).join('\n');
    $('mlog').textContent = s.log?.[0] || '';
    $('alert').textContent = s.alert || '';
  }

  function start(retry) {
    if (running) return;
    const settings = { quality: $('quality').value, fallback: $('fallback').checked, delay: Math.max(1, +$('delay').value || 2), parallel: +$('parallel').value };
    chrome.storage.local.set({ settings, alert: '' });
    run({ ...settings, retry });
  }
  $('start').onclick = () => start(false);
  $('retry').onclick = () => start(true);
  $('stop').onclick = () => { stop = true; };
  $('min').onclick = () => minimize(true);
  $('handle').onclick = () => minimize(false);
  $('reset').onclick = async () => {
    if (!confirm('Sob history muche jabe. Nishchit?')) return;
    localStorage.removeItem('flowDlHistory');
    logs = [];
    await chrome.storage.local.remove(['done', 'pending', 'log', 'stats', 'alert']);
  };

  chrome.storage.local.get(['settings', 'minimized']).then(({ settings, minimized: m }) => {
    if (settings) {
      for (const k of ['quality', 'delay', 'parallel']) if (settings[k]) $(k).value = settings[k];
      $('fallback').checked = !!settings.fallback;
    }
    minimized = !!m;
    view();
  });
  chrome.storage.onChanged.addListener(render);
  render();
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (m.type === 'toggle' && !running) minimize(!minimized);
    reply({ ok: true });
  });
})();
