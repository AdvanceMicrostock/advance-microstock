import { loadConfig, Pool, fetchBlob, blobToPayload, addHistory } from './engine.js';

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'ams-image', title: 'Generate Prompt with AI', contexts: ['image'] });
    chrome.contextMenus.create({ id: 'ams-grab', title: 'Grab Image', contexts: ['image'] });
  });
});

let pool, sig = '';
function getPool(cfg) {
  const s = JSON.stringify([cfg.keys, cfg.models]);
  if (s !== sig) { pool = new Pool(cfg.keys, cfg.models); sig = s; }
  return pool;
}
async function gen({ url, dataUrl }) {  // returns {ok,text,negative,parts,used}
  try {
    const cfg = await loadConfig();
    if (!cfg.keys.length) return { ok: false, error: 'No API key yet. Click the extension icon → My API → add your key.' };
    const payload = await blobToPayload(await fetchBlob(dataUrl || url));
    let used; const r = await getPool(cfg).run(payload, cfg.settings, { maxRounds: 3, onUsed: u => used = u });
    let name = 'image'; try { if (!url.startsWith('data:')) name = decodeURIComponent(new URL(url).pathname.split('/').pop()) || name; } catch {}
    addHistory({ name, src: /^https?:/.test(url) ? url : '', prompt: r.prompt, negative: r.negative, tool: cfg.settings.style });
    return { ok: true, text: r.prompt, negative: r.negative, parts: r.parts, used: used ? `Key #${used.key} · ${used.model}` : '' };
  } catch (e) { return { ok: false, error: e.message || String(e) }; }
}
chrome.runtime.onMessage.addListener((m, _s, send) => {
  if (m?.type === 'gen') { gen(m).then(send); return true; }
});

async function show(tabId, msg) {
  msg = { type: 'show', ...msg };
  try { await chrome.tabs.sendMessage(tabId, msg); }
  catch { try { await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }); await chrome.tabs.sendMessage(tabId, msg); } catch {} }
}

async function usableSrc(tabId, src) {
  if (!src.startsWith('blob:')) return src;
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, args: [src],
      func: async u => { const b = await (await fetch(u)).blob(); return await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); } });
    return result || src;
  } catch { return src; }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || !info.srcUrl) return;
  if (info.menuItemId === 'ams-grab') {
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});   // must run first (user gesture)
    const url = await usableSrc(tab.id, info.srcUrl);
    const { pendingGrab } = await chrome.storage.local.get('pendingGrab');
    const urls = [...new Set([...(pendingGrab?.urls || []), url])];
    await chrome.storage.local.set({ pendingGrab: { urls, t: Date.now() } });
  }
  if (info.menuItemId === 'ams-image') {
    await show(tab.id, { state: 'loading', text: 'Generating prompt…' });
    const dataUrl = info.srcUrl.startsWith('blob:') ? await usableSrc(tab.id, info.srcUrl) : undefined;
    const r = await gen({ url: info.srcUrl, dataUrl });
    await show(tab.id, r.ok ? { state: 'done', text: r.text, negative: r.negative, parts: r.parts, used: r.used } : { state: 'error', text: 'Failed: ' + r.error });
  }
});
