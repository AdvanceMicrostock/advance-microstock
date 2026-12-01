export function collectImages() {
  const out = new Set();
  document.querySelectorAll('img').forEach(i => {
    const w = i.naturalWidth || i.width, h = i.naturalHeight || i.height;
    if (w < 120 || h < 120) return;
    let u = i.currentSrc || i.src; if (!u) return;
    try { u = new URL(u, location.href).href; } catch { return; }
    if (/^https?:/.test(u) || /^data:image\/(png|jpe?g|webp)/.test(u)) out.add(u);
  });
  return [...out];
}
export async function grabFromTab(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: collectImages });
  return result || [];
}
