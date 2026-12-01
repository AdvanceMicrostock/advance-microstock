// Hover icon on images (incl. CSS backgrounds, shadow DOM, iframes) + result card.
(() => {
  if (window.__amsLoaded) return; window.__amsLoaded = true;
  let enabled = true, cur = null, hideT = null, last = 0;
  const host = document.createElement('div'); host.id = 'ams-root';
  host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647';
  const root = host.attachShadow({ mode: 'open' });
  const logo = chrome.runtime.getURL('icons/icon48.png');
  root.innerHTML = `<style>
    .bd{position:fixed;width:34px;height:34px;padding:0;border-radius:50%;border:2px solid #d6a85a;background:#0a101c;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.5);transition:transform .12s}
    .bd:hover{transform:scale(1.12)}.bd img{width:100%;height:100%;border-radius:50%;display:block}
    .c{position:fixed;font:13px/1.45 system-ui,Inter,sans-serif;color:#f6f3ec;background:#0e1423;border:1px solid #d6a85a;border-radius:14px;box-shadow:0 14px 40px rgba(0,0,0,.5);overflow:hidden;max-height:90vh;overflow-y:auto}
    .h{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#0a101c;border-bottom:1px solid #252f4b;position:sticky;top:0}
    .h img{width:22px;height:22px;border-radius:50%}.h b{flex:1;font-size:13px;color:#f0cf8e}
    .x{border:0;background:none;color:#aab4c9;font-size:16px;cursor:pointer}
    .b{padding:12px}.st{color:#aab4c9;font-size:12px}.st.err{color:#ff9db0}.lb{margin-top:8px;font-size:11px;color:#f0cf8e;font-weight:700}
    textarea{width:100%;min-height:110px;box-sizing:border-box;border:1px solid #35446b;border-radius:9px;background:#0b1220;color:#f6f3ec;padding:9px;font:inherit;resize:vertical;margin-top:6px}
    #neg{min-height:60px}details{margin-top:8px;font-size:12px;color:#aab4c9}summary{cursor:pointer;color:#f0cf8e;font-weight:700}details div{margin-top:4px}details b{color:#e3e8f1}
    .r{display:flex;gap:8px;margin-top:8px}.p{flex:1;border:0;border-radius:9px;padding:8px;font-weight:800;color:#1a1204;background:linear-gradient(120deg,#f6dca0,#d6a85a);cursor:pointer}
    [hidden]{display:none!important}
  </style>
  <button class="bd" id="bd" hidden title="Generate prompt"><img src="${logo}"></button>
  <div class="c" id="c" hidden><div class="h"><img src="${logo}"><b>Advance Microstock</b><button class="x" id="x">✕</button></div>
    <div class="b"><div class="st" id="st"></div><textarea id="ta" hidden></textarea>
      <div id="negw" hidden><div class="lb">Negative prompt</div><textarea id="neg"></textarea></div>
      <details id="bk" hidden><summary>Breakdown</summary><div id="bkc"></div></details>
      <div class="r" id="rw" hidden><button class="p" id="cp">Copy prompt</button><button class="p" id="cn" hidden>Copy negative</button></div></div></div>`;
  document.documentElement.appendChild(host);
  const $ = id => root.getElementById(id), bd = $('bd'), card = $('c');

  try { chrome.storage.local.get('ms_badge', d => { enabled = d.ms_badge !== false; }); } catch {}
  try { chrome.storage.onChanged.addListener(c => { if (c.ms_badge) { enabled = c.ms_badge.newValue !== false; if (!enabled) hideBadge(); } }); } catch {}
  const hideBadge = () => { bd.hidden = true; cur = null; hideT = null; };

  // everything under the cursor, including open shadow roots
  function stack(x, y) {
    const out = [], walk = r => { for (const el of r.elementsFromPoint(x, y)) if (!out.includes(el)) { out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
    walk(document); return out;
  }
  function findImg(x, y) {
    let n = 0;
    for (const el of stack(x, y)) {
      if (el === host) continue;
      const r = el.getBoundingClientRect(); if (r.width < 100 || r.height < 100) continue;
      if (el.tagName === 'IMG') { const u = el.currentSrc || el.src; if (u) return { el, url: u }; continue; }
      if (++n > 8) break;
      const m = /url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(el).backgroundImage || '');
      if (m && !/^data:image\/svg/.test(m[1]) && !/gradient/.test(m[1])) return { el, url: m[1] };
    }
    return null;
  }
  document.addEventListener('mousemove', e => {
    if (!enabled) return;
    const n = Date.now(); if (n - last < 70) return; last = n;
    if (e.composedPath().includes(host)) { clearTimeout(hideT); hideT = null; return; }
    const f = findImg(e.clientX, e.clientY);
    if (f) {
      clearTimeout(hideT); hideT = null; cur = f;
      const r = f.el.getBoundingClientRect();
      bd.style.left = Math.max(4, Math.min(r.right, innerWidth) - 42) + 'px';
      bd.style.top = Math.max(r.top, 0) + 8 + 'px'; bd.hidden = false;
    } else if (!bd.hidden && !hideT) hideT = setTimeout(hideBadge, 400);
  }, true);
  addEventListener('scroll', () => { if (!bd.hidden) hideBadge(); }, true);

  function showCard(a, rect) {
    card.hidden = false;
    const W = Math.min(360, innerWidth - 16); card.style.width = W + 'px';
    const L = rect ? Math.min(Math.max(8, rect.right - W - 8), innerWidth - W - 8) : innerWidth - W - 16;
    card.style.left = Math.max(8, L) + 'px'; card.style.top = (rect ? Math.min(Math.max(8, rect.top + 48), Math.max(8, innerHeight - 300)) : 16) + 'px';
    const st = $('st'), ta = $('ta'), rw = $('rw'), negw = $('negw'), bk = $('bk');
    st.className = 'st' + (a.state === 'error' ? ' err' : '');
    if (a.state !== 'done') { st.textContent = a.text; [ta, rw, negw, bk].forEach(x => x.hidden = true); return; }
    st.textContent = 'Prompt ready' + (a.used ? ' · ' + a.used : '');
    ta.hidden = false; rw.hidden = false; ta.value = a.text; $('cp').textContent = 'Copy prompt';
    negw.hidden = !a.negative; $('cn').hidden = !a.negative; $('neg').value = a.negative || ''; $('cn').textContent = 'Copy negative';
    const L2 = { subject: 'Subject', style: 'Style', lighting: 'Lighting', camera: 'Camera', colors: 'Colors' }, bc = $('bkc'); bc.textContent = '';
    for (const k in L2) if (a.parts?.[k]) { const d = document.createElement('div'), b = document.createElement('b'); b.textContent = L2[k] + ': '; d.append(b, a.parts[k]); bc.appendChild(d); }
    bk.hidden = !bc.childNodes.length;
  }
  const copy = async (id, btn) => { const t = $(id); t.select(); try { await navigator.clipboard.writeText(t.value); } catch { document.execCommand('copy'); } btn.textContent = 'Copied ✓'; };
  $('x').onclick = () => { card.hidden = true; };
  $('cp').onclick = () => copy('ta', $('cp')); $('cn').onclick = () => copy('neg', $('cn'));
  bd.addEventListener('click', async e => {
    e.preventDefault(); e.stopPropagation();
    const f = cur; if (!f) return;
    const rect = f.el.getBoundingClientRect();
    showCard({ state: 'loading', text: 'Generating prompt…' }, rect);
    try {
      const url = f.url; let dataUrl;
      if (url.startsWith('blob:')) dataUrl = await new Promise(async r => { const b = await (await fetch(url)).blob(); const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
      chrome.runtime.sendMessage({ type: 'gen', url, dataUrl }, res => {
        if (chrome.runtime.lastError || !res) return showCard({ state: 'error', text: 'Extension was updated — refresh this page.' }, rect);
        showCard(res.ok ? { state: 'done', text: res.text, negative: res.negative, parts: res.parts, used: res.used } : { state: 'error', text: 'Failed: ' + res.error }, rect);
      });
    } catch { showCard({ state: 'error', text: 'Could not read this image.' }, rect); }
  });
  try { chrome.runtime.onMessage.addListener(m => { if (m?.type === 'show') showCard(m, null); }); } catch {}
})();
