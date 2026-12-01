// Advance Microstock Batch BG Eraser - service worker: routes Canva's own downloads into a subfolder of Chrome's
// Downloads directory and tells the content script when each one finishes.

const KEY = "expectedDownload";

function sanitize(s) {
  return String(s || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 100);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "attention") {
    // Human verification needs the user: system notification + flash the window.
    try {
      chrome.notifications.create("bbe-verify", {
        type: "basic",
        iconUrl: "icons/icon128.png",
        title: msg.title || "Advance Microstock Batch BG Eraser",
        message: msg.message || "Action needed on the page.",
        priority: 2,
        requireInteraction: false
      });
    } catch (_) {}
    if (sender.tab && sender.tab.windowId) {
      chrome.windows.update(sender.tab.windowId, { drawAttention: true }).catch(() => {});
    }
    sendResponse({ ok: true });
    return;
  }
  if (msg.type === "expect-download") {
    chrome.storage.session
      .set({
        [KEY]: {
          base: sanitize(msg.base) || "image",
          subfolder: sanitize(msg.subfolder),
          tabId: sender.tab ? sender.tab.id : null,
          downloadId: null
        }
      })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "clear-expect") {
    chrome.storage.session.remove(KEY).then(() => sendResponse({ ok: true }));
    return true;
  }
});

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  chrome.storage.session.get(KEY).then(async (data) => {
    const exp = data[KEY];
    if (!exp || exp.downloadId !== null) {
      suggest();
      return;
    }
    const m = /\.([a-z0-9]{2,5})$/i.exec(item.filename || "");
    const ext = m ? m[1].toLowerCase() : "png";
    const name = `${exp.base}.${ext}`;
    exp.downloadId = item.id;
    await chrome.storage.session.set({ [KEY]: exp });
    suggest({
      filename: exp.subfolder ? `${exp.subfolder}/${name}` : name,
      conflictAction: "uniquify"
    });
  });
  return true; // async suggest
});

chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta.state) return;
  const data = await chrome.storage.session.get(KEY);
  const exp = data[KEY];
  if (!exp || exp.downloadId !== delta.id) return;
  if (delta.state.current === "complete" || delta.state.current === "interrupted") {
    await chrome.storage.session.remove(KEY);
    if (exp.tabId !== null) {
      chrome.tabs
        .sendMessage(exp.tabId, {
          type: "download-finished",
          ok: delta.state.current === "complete"
        })
        .catch(() => {});
    }
  }
});

chrome.notifications.onClicked.addListener(async () => {
  try {
    const tabs = await chrome.tabs.query({
      url: ["https://www.photoroom.com/*", "https://www.canva.com/*"]
    });
    if (tabs[0]) {
      await chrome.tabs.update(tabs[0].id, { active: true });
      await chrome.windows.update(tabs[0].windowId, { focused: true });
    }
  } catch (_) {}
});

// Toolbar icon: on a Canva/Photoroom tab it toggles (minimize / reopen) the panel instead of opening the site chooser.
const SITE_RE = /^https:\/\/(www\.canva\.com|www\.photoroom\.com)\//;
function updatePopup(tabId, url) {
  chrome.action.setPopup({ tabId, popup: SITE_RE.test(url || "") ? "" : "popup.html" }).catch(() => {});
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => updatePopup(tabId, tab.url));
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try { updatePopup(tabId, (await chrome.tabs.get(tabId)).url); } catch (_) {}
});
chrome.action.onClicked.addListener(async (tab) => {
  let mounted = false;
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: "toggle-panel" });
    mounted = !!(r && r.mounted);
  } catch (_) {}
  if (!mounted) {
    const photoroom = /photoroom\.com/.test(tab.url || "");
    chrome.tabs.update(tab.id, {
      url: photoroom
        ? "https://www.photoroom.com/tools/background-remover"
        : "https://www.canva.com/features/background-remover/"
    });
  }
});
