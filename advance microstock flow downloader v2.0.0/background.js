// Icon click: Flow tab e panel khule/choto kore, onno tab e Flow khule
chrome.action.onClicked.addListener(async tab => {
  try { await chrome.tabs.sendMessage(tab.id, { type: 'toggle' }); }
  catch { chrome.tabs.create({ url: 'https://flow.google.com/' }); }
});

// Flow real mouse/keyboard event chay, tai debugger diye pathano hoy
async function handle(m, tabId) {
  const target = { tabId };
  const send = (method, p) => chrome.debugger.sendCommand(target, method, p);
  if (m.type === 'attach') {
    try { await chrome.debugger.attach(target, '1.3'); }
    catch (e) { if (!/already attached/i.test(e.message)) throw e; }
  } else if (m.type === 'detach') {
    await chrome.debugger.detach(target).catch(() => {});
  } else if (m.type === 'mouse') {
    const base = { x: m.x, y: m.y };
    await send('Input.dispatchMouseEvent', { ...base, type: 'mouseMoved' });
    if (m.button) {
      const b = { ...base, button: m.button, clickCount: 1 };
      await new Promise(r => setTimeout(r, 150));
      await send('Input.dispatchMouseEvent', { ...b, type: 'mousePressed', buttons: m.button === 'left' ? 1 : 2 });
      await new Promise(r => setTimeout(r, 100));
      await send('Input.dispatchMouseEvent', { ...b, type: 'mouseReleased' });
    }
  } else if (m.type === 'escape') {
    const k = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
    await send('Input.dispatchKeyEvent', { ...k, type: 'keyDown' });
    await send('Input.dispatchKeyEvent', { ...k, type: 'keyUp' });
  } else if (m.type === 'enter') {
    const k = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
    await send('Input.dispatchKeyEvent', { ...k, type: 'keyDown', text: '\r' });
    await send('Input.dispatchKeyEvent', { ...k, type: 'keyUp' });
  } else if (m.type === 'downloaded') {
    const items = await chrome.downloads.search({ startedAfter: new Date(m.since).toISOString() });
    return items.length;
  }
  return true;
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m.bg || !sender.tab) return;
  handle(m, sender.tab.id).then(v => reply({ v }), e => reply({ error: e.message }));
  return true;
});
