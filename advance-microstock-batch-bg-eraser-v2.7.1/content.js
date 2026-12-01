// Advance Microstock Batch BG Eraser - content script
// Shows a queue panel on Canva's Background Remover page and feeds images
// one by one into Canva's own background remover.
//
// NOTE: Canva can change its page markup at any time. All the page-specific
// guesses live in the CONFIG block below, so if something stops working,
// that is the first place to adjust.

(() => {
  "use strict";
  if (window.__advMicrostockBgEraserLoaded) return;
  window.__advMicrostockBgEraserLoaded = true;

  /* ------------------------------------------------------------------ */
  /* CONFIG                                                              */
  /* ------------------------------------------------------------------ */
  // Per-site settings. Add a new site here (and in manifest.json / popup.js).
  const SITES = {
    "canva.com": {
      pagePathMatch: /background-remover/i // panel only shows on matching URLs
    },
    "photoroom.com": {
      pagePathMatch: /(tools\/background-remover|\/editor|\/tools\/)/i
    }
  };
  const siteKey = Object.keys(SITES).find(
    (k) => location.hostname === k || location.hostname.endsWith("." + k)
  );
  if (!siteKey) return;
  const QKEY = "bbeQueue:" + siteKey;

  const CONFIG = {
    ...SITES[siteKey],
    fileInputSelector: 'input[type="file"]',
    downloadButtonText: /^\s*download( image| photo)?\s*$/i,
    // Buttons that take the page back to the "upload" state between images.
    resetButtonText:
      /(upload (another|new|a new)( (photo|image))?|start over|try another|new (image|photo)|another (image|photo)|remove (image|photo)|delete (image|photo)|^\s*(clear|reset)\s*$)/i,
    errorText: /(something went wrong|couldn.t remove|failed to|try again later|unsupported)/i,
    // Human-verification (captcha / Cloudflare Turnstile) detection.
    verifyText:
      /(verify (that )?you('| a)re (a )?human|are you (a )?human|human verification|verifying you are human|confirm you are (a )?human|i'm not a robot|captcha|security check)/i,
    verifyFrameSrc: /(challenges\.cloudflare\.com|turnstile|recaptcha|hcaptcha|captcha)/i,
    processTimeoutMs: 120000,
    downloadTimeoutMs: 30000,
    minResultImagePx: 150,
    acceptedTypes: /^image\/(png|jpe?g|webp|heic|heif)$/i
  };

  /* ------------------------------------------------------------------ */
  /* i18n                                                                */
  /* ------------------------------------------------------------------ */
  const I18N = {
    en: {
      title: "Advance Microstock Batch BG Eraser",
      drop: "Drop images here",
      addImages: "Add images",
      addFolder: "Add folder",
      outFolder: "Output folder",
      outFolderSet: "Saving to: ",
      outFolderDownloads: "Saving to Chrome Downloads / ",
      subfolder: "Downloads subfolder",
      settle: "Extra wait (sec)",
      estTitle: "Time estimate",
      estPer: "Per image",
      estRemain: "Time left",
      estFinish: "Finish at",
      estImages: "Images left",
      estSettle: "Extra wait: at least {n}s after upload (not added on top if the site is slower)",
      estRefresh: "Wait after refresh: {n}s + ~3s page load = ~{m}s per image",
      estNoRefresh: "Page refresh is OFF: ~1.5s between images",
      estRetry: "Retry rounds: {n} → up to {m} tries per failed image (1st + {n} retries)",
      estRetryOff: "Auto-retry is OFF: failed images are not retried",
      estGuess: "Estimated (no data yet)",
      estMeasured: "Based on your last images",
      estIdle: "Add images to see the estimate",
      estDone: "All done",
      stLeft: "left",
      stFinish: "Finish",
      stPer: "per image",
      stExtra: "Extra wait",
      stRefresh: "Refresh wait",
      stRetry: "Retry",
      stRoundsN: "{n} rounds",
      stRoundNow: "Round {a}/{n}",
      phReady: "Ready",
      phUpload: "Uploading image",
      phSettle: "Extra wait",
      phProcess: "Site is removing background",
      phDownload: "Saving result",
      phRefresh: "Refreshing page",
      phRwait: "Waiting after refresh",
      phVerify: "Human verification needed",
      phPaused: "Paused",
      phIdleDone: "Finished",
      start: "Start",
      pause: "Pause",
      resume: "Resume",
      stop: "Stop",
      retry: "Retry failed",
      clear: "Clear",
      pending: "Pending",
      processing: "Processing",
      done: "Done",
      failed: "Failed",
      stopped: "Stopped",
      empty: "No images yet",
      progress: "Progress",
      wrongPage: "Open the Background Remover tool page (Canva or Photoroom) to use this panel.",
      noInput: "Could not find the site's upload input. Open the Background Remover tool page.",
      timeout: "Timed out waiting for the site",
      noImage: "Could not read the result image",
      noDownload: "Download did not finish",
      folderDenied: "Folder permission denied",
      refreshBetween: "Refresh page between images",
      refreshWait: "Wait after refresh (sec)",
      autoRetryEnd: "Auto-retry failed ones at the end",
      retryRounds: "Retry rounds",
      resetDefaults: "↺ Default",
      settingsTitle: "Settings",
      now: "Processing now",
      verifyMsg: "Human verification detected. Please complete it on the page; the queue continues automatically afterwards.",
      afterRefresh: "Page refreshed, waiting",
      retrying: "Retrying failed images…",
      folderPerm: "The output folder needs permission again after the refresh.",
      folderPermBtn: "Allow folder & continue",
      siteError: "The site reported an error"
    },
    bn: {
      title: "অ্যাডভান্স মাইক্রোস্টক ব্যাচ বিজি ইরেজার",
      drop: "ছবি এখানে ড্রপ করুন",
      addImages: "ছবি যোগ করুন",
      addFolder: "ফোল্ডার যোগ করুন",
      outFolder: "আউটপুট ফোল্ডার",
      outFolderSet: "সেভ হবে: ",
      outFolderDownloads: "Chrome Downloads / ",
      subfolder: "Downloads সাবফোল্ডার",
      settle: "অতিরিক্ত অপেক্ষা (সেকেন্ড)",
      estTitle: "সময়ের হিসাব",
      estPer: "প্রতি ছবি",
      estRemain: "বাকি সময়",
      estFinish: "শেষ হবে",
      estImages: "বাকি ছবি",
      estSettle: "অতিরিক্ত অপেক্ষা: আপলোডের পর কমপক্ষে {n} সেকেন্ড (সাইট ধীর হলে আলাদা করে যোগ হয় না)",
      estRefresh: "রিফ্রেশের পর অপেক্ষা: {n}s + ~৩s পেজ লোড = প্রতি ছবিতে ~{m}s",
      estNoRefresh: "পেজ রিফ্রেশ বন্ধ: ছবির মাঝে ~১.৫ সেকেন্ড",
      estRetry: "আবার চেষ্টা: {n} রাউন্ড → ব্যর্থ ছবি সর্বোচ্চ {m} বার চেষ্টা হবে (প্রথমবার + {n} বার)",
      estRetryOff: "অটো-রিট্রাই বন্ধ: ব্যর্থ ছবি আবার চেষ্টা হবে না",
      estGuess: "আনুমানিক (এখনো ডেটা নেই)",
      estMeasured: "আপনার শেষ কয়েকটি ছবির হিসাবে",
      estIdle: "হিসাব দেখতে ছবি যোগ করুন",
      estDone: "সব শেষ",
      stLeft: "বাকি",
      stFinish: "শেষ হবে",
      stPer: "প্রতি ছবি",
      stExtra: "অতিরিক্ত অপেক্ষা",
      stRefresh: "রিফ্রেশ অপেক্ষা",
      stRetry: "রিট্রাই",
      stRoundsN: "{n} রাউন্ড",
      stRoundNow: "রাউন্ড {a}/{n}",
      phReady: "প্রস্তুত",
      phUpload: "ছবি আপলোড হচ্ছে",
      phSettle: "অতিরিক্ত অপেক্ষা",
      phProcess: "সাইট ব্যাকগ্রাউন্ড মুছছে",
      phDownload: "রেজাল্ট সেভ হচ্ছে",
      phRefresh: "পেজ রিফ্রেশ হচ্ছে",
      phRwait: "রিফ্রেশের পর অপেক্ষা",
      phVerify: "হিউম্যান ভেরিফিকেশন দরকার",
      phPaused: "বিরতিতে আছে",
      phIdleDone: "শেষ হয়েছে",
      start: "শুরু",
      pause: "বিরতি",
      resume: "চালু",
      stop: "থামান",
      retry: "ব্যর্থগুলো আবার",
      clear: "মুছুন",
      pending: "অপেক্ষায়",
      processing: "প্রসেসিং",
      done: "সম্পন্ন",
      failed: "ব্যর্থ",
      stopped: "থামানো",
      empty: "এখনও কোনো ছবি নেই",
      progress: "অগ্রগতি",
      wrongPage: "এই প্যানেল ব্যবহার করতে Background Remover টুল পেজ (Canva বা Photoroom) খুলুন।",
      noInput: "সাইটের আপলোড ইনপুট পাওয়া যায়নি। Background Remover টুল পেজ খুলুন।",
      timeout: "সাইটের জন্য অপেক্ষা করতে করতে সময় শেষ",
      noImage: "রেজাল্ট ছবি পড়া যায়নি",
      noDownload: "ডাউনলোড সম্পন্ন হয়নি",
      folderDenied: "ফোল্ডারের অনুমতি পাওয়া যায়নি",
      refreshBetween: "প্রতিটি ছবির পর পেজ রিফ্রেশ",
      refreshWait: "রিফ্রেশের পর অপেক্ষা (সেকেন্ড)",
      autoRetryEnd: "ব্যর্থগুলো শেষে নিজে থেকে আবার চেষ্টা",
      retryRounds: "আবার চেষ্টার সংখ্যা",
      resetDefaults: "↺ ডিফল্ট",
      settingsTitle: "সেটিংস",
      now: "এখন প্রসেস হচ্ছে",
      verifyMsg: "হিউম্যান ভেরিফিকেশন এসেছে। পেজে ভেরিফাই করুন, তারপর কিউ নিজে থেকেই চলবে।",
      afterRefresh: "পেজ রিফ্রেশ হয়েছে, অপেক্ষা",
      retrying: "ব্যর্থ ছবিগুলো আবার চেষ্টা হচ্ছে…",
      folderPerm: "রিফ্রেশের পর আউটপুট ফোল্ডারের অনুমতি আবার লাগবে।",
      folderPermBtn: "ফোল্ডার অনুমতি দিন ও চালু করুন",
      siteError: "সাইট একটি এরর দেখিয়েছে"
    }
  };

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */
  const state = {
    queue: [],
    running: false,
    paused: false,
    stopRequested: false,
    lang: "en",
    dirHandle: null,
    subfolder: "BG-Removed",
    settleSec: 3,
    nextId: 1,
    refreshBetween: true,
    refreshWaitSec: 6,
    autoRetry: true,
    retryRounds: 3,
    verifying: false,
    needFolderPerm: false,
    idbFailed: false,
    phase: { k: "", until: 0 },
    curAttempt: 0,
    durs: [], // processing time (ms) of the last finished images
    note: ""
  };

  const t = (k) => I18N[state.lang][k] || I18N.en[k] || k;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let verifyTotalMs = 0; // time spent waiting for the user to pass a verification
  async function waitFor(fn, timeoutMs, intervalMs = 400) {
    const start = Date.now();
    const v0 = verifyTotalMs;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - start - (verifyTotalMs - v0) > timeoutMs) return null;
      await sleep(intervalMs);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Page helpers                                                        */
  /* ------------------------------------------------------------------ */
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  }
  function isDisabled(el) {
    return el.disabled || el.getAttribute("aria-disabled") === "true";
  }
  function labelOf(el) {
    return (el.innerText || el.textContent || el.getAttribute("aria-label") || "").trim();
  }
  function findButton(regex, root = document) {
    const els = root.querySelectorAll('button, [role="button"], a');
    for (const el of els) {
      if (el.closest("#bbe-host")) continue;
      if (!isVisible(el)) continue;
      const txt = labelOf(el);
      const aria = el.getAttribute("aria-label") || "";
      if (regex.test(txt) || (aria && regex.test(aria))) return el;
    }
    return null;
  }
  function findDownloadButton(root = document) {
    return findButton(CONFIG.downloadButtonText, root);
  }
  function pageImages() {
    return Array.from(document.images).filter(
      (img) => !img.closest("#bbe-host") && img.complete && isVisible(img)
    );
  }
  function bigImages(exclude) {
    return pageImages().filter(
      (img) =>
        img.naturalWidth >= CONFIG.minResultImagePx &&
        img.naturalHeight >= CONFIG.minResultImagePx &&
        !(exclude && exclude.has(img.currentSrc || img.src))
    );
  }
  function findFileInput() {
    const inputs = Array.from(document.querySelectorAll(CONFIG.fileInputSelector));
    // prefer one that accepts images
    return (
      inputs.find((i) => !i.accept || /image/i.test(i.accept)) || inputs[0] || null
    );
  }
  function setFile(input, file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function pageHasError() {
    const nodes = document.querySelectorAll('[role="alert"], [role="status"]');
    for (const n of nodes) {
      if (n.closest("#bbe-host")) continue;
      if (CONFIG.errorText.test(n.textContent || "")) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Processing one image                                                */
  /* ------------------------------------------------------------------ */
  async function waitForResult(beforeSrcs) {
    let lastSig = "";
    let stableSince = 0;
    const settleMs = Math.max(0, state.settleSec) * 1000;
    let started = Date.now();
    setPhase("process", started + settleMs);
    return waitFor(
      async () => {
        if (state.stopRequested) return "stopped";
        if (verificationPresent()) {
          started += await waitWhileVerifying();
          setPhase("process", started + settleMs);
          lastSig = "";
          stableSince = 0;
          return null;
        }
        if (pageHasError()) return "error";
        const btn = findDownloadButton();
        let imgs = bigImages(beforeSrcs);
        // If the result swapped into the same src as the preview, don't hang forever.
        if (imgs.length === 0 && Date.now() - started > 10000) imgs = bigImages(null);
        if (!btn || isDisabled(btn) || imgs.length === 0) {
          lastSig = "";
          stableSince = 0;
          return null;
        }
        const sig = imgs.map((i) => i.currentSrc || i.src).join("|");
        if (sig !== lastSig) {
          lastSig = sig;
          stableSince = Date.now();
          return null;
        }
        if (
          Date.now() - stableSince >= 1500 &&
          Date.now() - started >= settleMs
        ) {
          return "ok";
        }
        return null;
      },
      CONFIG.processTimeoutMs,
      400
    );
  }

  async function captureResultBlob(beforeSrcs) {
    const imgs = bigImages(beforeSrcs);
    const pool = imgs.length ? imgs : bigImages(null);
    if (!pool.length) return null;
    pool.sort(
      (a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight
    );
    const img = pool[0];
    try {
      const res = await fetch(img.currentSrc || img.src);
      const blob = await res.blob();
      if (blob && blob.size > 0) return blob;
    } catch (_) {
      /* fall through to canvas */
    }
    try {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0);
      return await new Promise((r) => c.toBlob(r, "image/png"));
    } catch (_) {
      return null; // tainted canvas
    }
  }

  async function saveToFolder(blob, baseName) {
    const perm = await state.dirHandle.requestPermission({ mode: "readwrite" });
    if (perm !== "granted") throw new Error(t("folderDenied"));
    const ext = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : "png";
    const safe = baseName.replace(/[\\/:*?"<>|]/g, "_");
    let name = `${safe}.${ext}`;
    // avoid overwriting
    let n = 1;
    for (;;) {
      try {
        await state.dirHandle.getFileHandle(name);
        name = `${safe}_${n++}.${ext}`;
      } catch (_) {
        break;
      }
    }
    const fh = await state.dirHandle.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(blob);
    await w.close();
  }

  function sendBg(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => resolve(r));
      } catch (_) {
        resolve(null);
      }
    });
  }

  let downloadWaiter = null;
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "download-finished" && downloadWaiter) {
      downloadWaiter(!!msg.ok);
      downloadWaiter = null;
    }
  });

  async function saveViaDownloadButton(baseName) {
    await waitWhileVerifying();
    const btn = findDownloadButton();
    if (!btn) throw new Error(t("noDownload"));
    await sendBg({
      type: "expect-download",
      base: baseName,
      subfolder: state.subfolder
    });
    const finished = new Promise((resolve) => {
      downloadWaiter = resolve;
      const arm = () =>
        setTimeout(() => {
          if (downloadWaiter !== resolve) return;
          if (verificationPresent()) {
            arm();
            return;
          }
          downloadWaiter = null;
          resolve(false);
        }, CONFIG.downloadTimeoutMs);
      arm();
    });
    btn.click();
    // Some layouts open a dialog / dropdown with a second "Download" button.
    await sleep(1500);
    const dlg = document.querySelector('[role="dialog"], [role="menu"]');
    if (dlg) {
      const inner = findDownloadButton(dlg);
      if (inner && !isDisabled(inner)) inner.click();
    }
    const ok = await finished;
    if (!ok) {
      await sendBg({ type: "clear-expect" });
      throw new Error(t("noDownload"));
    }
  }

  async function resetForNext() {
    const reset = findButton(CONFIG.resetButtonText);
    if (reset) {
      reset.click();
      await sleep(900);
    }
    const input = await waitFor(() => findFileInput(), 8000);
    if (!input) throw new Error(t("noInput"));
  }

  /* ------------------------------------------------------------------ */
  /* Human verification (captcha / Turnstile)                            */
  /* ------------------------------------------------------------------ */
  function verificationPresent() {
    for (const f of document.querySelectorAll("iframe")) {
      if (f.closest("#bbe-host")) continue;
      if (!CONFIG.verifyFrameSrc.test(f.src || "")) continue;
      if (!isVisible(f)) continue;
      const r = f.getBoundingClientRect();
      if (r.width >= 40 && r.height >= 40) return true;
    }
    const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]');
    for (const d of dialogs) {
      if (d.closest("#bbe-host")) continue;
      if (isVisible(d) && CONFIG.verifyText.test(d.innerText || "")) return true;
    }
    // Full-page challenge screens have very little text.
    const txt = (document.body && document.body.innerText) || "";
    return txt.length < 1200 && CONFIG.verifyText.test(txt);
  }
  function beep() {
    try {
      const C = new (window.AudioContext || window.webkitAudioContext)();
      const o = C.createOscillator();
      const g = C.createGain();
      g.gain.value = 0.05;
      o.frequency.value = 880;
      o.connect(g);
      g.connect(C.destination);
      o.start();
      setTimeout(() => { o.stop(); C.close(); }, 350);
    } catch (_) {}
  }
  // Waits (no timeout) until the user has passed the verification. Returns ms waited.
  async function waitWhileVerifying() {
    if (!verificationPresent()) return 0;
    const t0 = Date.now();
    state.verifying = true;
    render();
    beep();
    sendBg({
      type: "attention",
      title: "Verification needed",
      message: "Photoroom/Canva is asking 'Verify you are human'. Tick it once; the queue continues automatically."
    });
    const origTitle = document.title;
    let tick = 0;
    while (verificationPresent() && !state.stopRequested) {
      document.title = tick++ % 2 ? origTitle : "⚠ VERIFY NOW – " + origTitle;
      if (tick % 60 === 0) {
        beep();
        sendBg({ type: "attention", title: "Still waiting for verification", message: "Queue is paused until you verify on the page." });
      }
      await sleep(1000);
    }
    document.title = origTitle;
    state.verifying = false;
    render();
    if (!state.stopRequested) await sleep(2000);
    const ms = Date.now() - t0;
    verifyTotalMs += ms;
    return ms;
  }

  /* ------------------------------------------------------------------ */
  /* Persistence (queue survives page refreshes)                         */
  /* ------------------------------------------------------------------ */
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("bbe-files", 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("files");
        r.result.createObjectStore("meta");
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idbRun(store, mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
  }
  const idbPut = (store, key, val) => idbRun(store, "readwrite", (o) => o.put(val, key));
  const idbGet = (store, key) => idbRun(store, "readonly", (o) => o.get(key));
  const idbClear = (store) => idbRun(store, "readwrite", (o) => o.clear());

  async function persist() {
    try {
      await chrome.storage.local.set({
        [QKEY]: {
          nextId: state.nextId,
          items: state.queue.map((q) => ({
            id: q.id, name: q.name, status: q.status, error: q.error, attempts: q.attempts || 0
          }))
        }
      });
    } catch (_) {}
  }
  function saveSetting(o) {
    try { chrome.storage.local.set(o); } catch (_) {}
  }
  async function restore() {
    try {
      const v = await chrome.storage.local.get([
        "lang", "subfolder", "settleSec", "refreshBetween", "refreshWaitSec", "autoRetry", "retryRounds", "procDurs:" + siteKey, QKEY
      ]);
      state.lang = "en";
      if (typeof v.subfolder === "string") state.subfolder = v.subfolder;
      if (typeof v.settleSec === "number") state.settleSec = v.settleSec;
      if (typeof v.refreshBetween === "boolean") state.refreshBetween = v.refreshBetween;
      if (typeof v.refreshWaitSec === "number") state.refreshWaitSec = v.refreshWaitSec;
      if (typeof v.autoRetry === "boolean") state.autoRetry = v.autoRetry;
      if (typeof v.retryRounds === "number") state.retryRounds = v.retryRounds;
      if (Array.isArray(v["procDurs:" + siteKey])) state.durs = v["procDurs:" + siteKey].filter((x) => typeof x === "number");
      const q = v[QKEY];
      if (q && Array.isArray(q.items)) {
        state.nextId = q.nextId || 1;
        for (const it of q.items) {
          let file = null;
          try { file = await idbGet("files", it.id); } catch (_) {}
          if (!file) continue;
          const wasProcessing = it.status === "processing";
          state.queue.push({
            id: it.id,
            name: it.name,
            file,
            thumb: URL.createObjectURL(file),
            status: wasProcessing ? "pending" : it.status,
            error: it.error || "",
            attempts: Math.max(0, (it.attempts || 0) - (wasProcessing ? 1 : 0))
          });
        }
      }
      try { state.dirHandle = (await idbGet("meta", "dir")) || null; } catch (_) {}
    } catch (_) {}
  }
  async function ensureFolderPerm(interactive) {
    if (!state.dirHandle) return true;
    try {
      let p = await state.dirHandle.queryPermission({ mode: "readwrite" });
      if (p === "granted") return true;
      if (interactive) {
        p = await state.dirHandle.requestPermission({ mode: "readwrite" });
        return p === "granted";
      }
    } catch (_) {}
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Processing one image                                                */
  /* ------------------------------------------------------------------ */
  async function processItem(item) {
    const baseName = item.name.replace(/\.[^.]+$/, "");
    await waitWhileVerifying();
    const input = await waitFor(async () => {
      await waitWhileVerifying();
      return findFileInput();
    }, 15000);
    if (!input) throw new Error(t("noInput"));

    const beforeSrcs = new Set(pageImages().map((i) => i.currentSrc || i.src));
    setPhase("upload");
    setFile(input, item.file);
    await sleep(1200);
    // the uploaded preview shows up as a new image: remember it as "original"
    pageImages().forEach((i) => beforeSrcs.add(i.currentSrc || i.src));
    // ...but the result may swap in later, so only keep truly early ones
    await sleep(300);

    const outcome = await waitForResult(beforeSrcs);
    if (outcome === "stopped") return "stopped";
    if (outcome === "error") throw new Error(t("siteError"));
    if (!outcome) throw new Error(t("timeout"));

    setPhase("download");
    if (state.dirHandle) {
      const blob = await captureResultBlob(beforeSrcs);
      if (!blob) throw new Error(t("noImage"));
      await saveToFolder(blob, baseName);
    } else {
      await saveViaDownloadButton(baseName);
    }
    return "ok";
  }

  /* ------------------------------------------------------------------ */
  /* Queue runner                                                        */
  /* ------------------------------------------------------------------ */
  const retryCandidates = () =>
    state.queue.filter((q) => q.status === "failed" && (q.attempts || 0) <= state.retryRounds);
  const hasMoreWork = () =>
    state.queue.some((q) => q.status === "pending") ||
    (state.autoRetry && retryCandidates().length > 0);

  let releaseLock = null;
  function holdKeepAlive() {
    // A held Web Lock keeps Chrome from heavily throttling this tab's timers,
    // so the queue keeps moving while you work in another tab.
    try {
      if (navigator.locks && !releaseLock) {
        navigator.locks.request("advms-bg-eraser-run", () => new Promise((res) => { releaseLock = res; }));
      }
    } catch (_) {}
  }
  function dropKeepAlive() {
    if (releaseLock) { releaseLock(); releaseLock = null; }
  }

  async function runQueue(resumed = false) {
    if (state.running) return;
    holdKeepAlive();
    state.running = true;
    state.paused = false;
    state.stopRequested = false;
    state.note = "";
    render();

    if (resumed) {
      // wait a little after the refresh so the site can settle
      setPhase("rwait", Date.now() + Math.max(0, state.refreshWaitSec) * 1000);
      for (let s = Math.max(0, state.refreshWaitSec); s > 0 && !state.stopRequested; s--) {
        state.note = `${t("afterRefresh")} ${s}s`;
        render();
        await sleep(1000);
      }
      state.note = "";
    }

    for (;;) {
      while (state.paused && !state.stopRequested) await sleep(300);
      if (state.stopRequested) break;

      let item = state.queue.find((q) => q.status === "pending");
      if (!item) {
        // everything else is finished: re-queue the failed ones (auto-retry at the end)
        const again = state.autoRetry ? retryCandidates() : [];
        if (!again.length) break;
        again.forEach((q) => (q.status = "pending"));
        state.note = t("retrying");
        item = state.queue.find((q) => q.status === "pending");
      }

      item.status = "processing";
      item.error = "";
      item.attempts = (item.attempts || 0) + 1;
      state.curAttempt = item.attempts;
      await persist();
      render();
      const procT0 = Date.now();
      const procV0 = verifyTotalMs;
      try {
        const res = await processItem(item);
        if (res === "stopped") {
          item.status = "pending";
          item.attempts = Math.max(0, item.attempts - 1);
          await persist();
          break;
        }
        item.status = "done";
        state.note = "";
        const ms = Date.now() - procT0 - (verifyTotalMs - procV0);
        state.durs = state.durs.concat(ms).slice(-8);
        try { chrome.storage.local.set({ ["procDurs:" + siteKey]: state.durs }); } catch (_) {}
      } catch (e) {
        item.status = "failed";
        item.error = (e && e.message) || String(e);
      }
      await persist();
      render();

      while (state.paused && !state.stopRequested) await sleep(300);
      if (state.stopRequested) break;
      if (!hasMoreWork()) break;

      if (state.refreshBetween && !state.idbFailed) {
        // reload the page before the next upload; the queue resumes by itself afterwards
        try { sessionStorage.setItem("bbe_resume", String(Date.now())); } catch (_) {}
        setPhase("refresh");
        location.reload();
        await new Promise(() => {}); // page is going away
      }
      try {
        await resetForNext();
      } catch (e) {
        // can't get back to upload state: stop cleanly
        item.error = item.error || e.message;
        break;
      }
      await sleep(500);
    }

    state.running = false;
    state.paused = false;
    state.verifying = false;
    state.note = "";
    state.curAttempt = 0;
    setPhase("");
    dropKeepAlive();
    await persist();
    render();
  }

  async function autoResume() {
    let ts = 0;
    try {
      ts = Number(sessionStorage.getItem("bbe_resume") || 0);
      sessionStorage.removeItem("bbe_resume");
    } catch (_) {}
    if (!ts || Date.now() - ts > 120000) return;
    if (!CONFIG.pagePathMatch.test(location.pathname)) return;
    if (!hasMoreWork()) return;
    if (!(await ensureFolderPerm(false))) {
      state.needFolderPerm = true;
      render();
      return;
    }
    runQueue(true);
  }

  /* ------------------------------------------------------------------ */
  /* UI (shadow DOM so Canva's CSS can't interfere)                      */
  /* ------------------------------------------------------------------ */
  let host = null;
  let root = null;
  let collapsed = false;
  try { collapsed = localStorage.getItem("bbe_collapsed") === "1"; } catch (_) {}
  function setCollapsed(v) {
    collapsed = !!v;
    try { localStorage.setItem("bbe_collapsed", collapsed ? "1" : "0"); } catch (_) {}
    render();
  }
  // Toolbar icon click (from background.js) toggles the panel.
  try {
    chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
      if (msg && msg.type === "toggle-panel") {
        if (!host) { sendResponse({ mounted: false }); return; }
        setCollapsed(!collapsed);
        sendResponse({ mounted: true });
      }
    });
  } catch (_) {}

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: Inter, system-ui, -apple-system, "Segoe UI", "Noto Sans Bengali", sans-serif; }
    .panel { position: fixed; top: 0; right: 0; width: 308px; height: 100vh; background: #070b13; color: #f6f3ec;
      border-left: 1px solid rgba(214,168,90,.35); box-shadow: -6px 0 24px rgba(0,0,0,.45); display: flex; flex-direction: column; z-index: 2147483000; }
    .handle { position: fixed; top: 50%; right: 0; transform: translateY(-50%); width: 36px; padding: 7px 0; display: flex; flex-direction: column;
      align-items: center; gap: 5px; background: #070b13; color: #f0cf8e; border: 1px solid rgba(214,168,90,.55); border-right: 0;
      border-radius: 12px 0 0 12px; box-shadow: -4px 0 18px rgba(0,0,0,.45); cursor: pointer; z-index: 2147483000; user-select: none; }
    .handle:hover { background: #121a2b; border-color: #f0cf8e; }
    .handle img { width: 24px; height: 24px; border-radius: 50%; }
    .handle .arr { font-size: 16px; font-weight: 900; line-height: 1; }
    .handle .pc { font-size: 9.5px; font-weight: 800; color: #e3e8f1; }
    .handle.run { animation: bbeglow 1.4s ease-in-out infinite; }
    @keyframes bbeglow { 50% { box-shadow: -4px 0 18px rgba(214,168,90,.7); } }

    header { flex: none; display: flex; align-items: center; gap: 8px; padding: 6px 9px; border-bottom: 1px solid rgba(214,168,90,.25); background: #0a101c; }
    .logo { width: 26px; height: 26px; border-radius: 50%; flex: none; box-shadow: 0 0 0 1px rgba(214,168,90,.45); }
    .brandtxt { flex: 1; min-width: 0; line-height: 1.1; }
    .brandtxt .l1 { font: 900 13px "Space Grotesk", Inter, sans-serif; white-space: nowrap; }
    .brandtxt .l1 b { background: linear-gradient(90deg,#f0cf8e,#d6a85a); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
    .brandtxt .l2 { margin-top: 2px; font-size: 8.5px; font-weight: 800; letter-spacing: .14em; color: #8793ad; text-transform: uppercase; }
    .sitebadge { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; line-height: 1.1; }
    .sitebadge .sb1 { display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 800; color: #f6f3ec; }
    .sitebadge .sdot { width: 8px; height: 8px; border-radius: 50%; background: var(--c); box-shadow: 0 0 6px var(--c); }
    .sitebadge.pr { --c: #9b5cff; } .sitebadge.cv { --c: #00c4cc; }
    .sitebadge .sb2 { font-size: 8.5px; font-weight: 900; letter-spacing: .04em; color: #f0cf8e; text-decoration: none; }
    .sitebadge .sb2.best { padding: 0 6px; border: 1px solid rgba(214,168,90,.6); border-radius: 99px; background: rgba(214,168,90,.14); }
    .sitebadge .sb2.go { padding: 1px 6px; border-radius: 99px; background: linear-gradient(120deg,#f6dca0,#d6a85a); color: #1a1204; cursor: pointer; }
    .sitebadge .sb2.go:hover { filter: brightness(1.1); }
    .iconbtn { border: 1px solid #35446b; background: #141c2c; color: #e3e8f1; border-radius: 7px; padding: 1px 8px; cursor: pointer; font-size: 13px; font-weight: 700; line-height: 18px; }
    .iconbtn:hover { border-color: #f0cf8e; background: #1a2538; }

    /* always-visible top area: time, tools, progress */
    .fixed { flex: none; display: flex; flex-direction: column; gap: 6px; padding: 7px 9px 8px; background: #080d17; border-bottom: 1px solid #1d2b47; box-shadow: 0 4px 12px rgba(0,0,0,.35); z-index: 2; }
    .body { display: flex; flex-direction: column; flex: 1; min-height: 0; padding: 8px 9px; gap: 6px; overflow-y: auto; }

    button.b { border: 1px solid #35446b; background: #141c2c; color: #e3e8f1; padding: 5px 4px; border-radius: 8px; font-size: 10.5px; font-weight: 800; cursor: pointer; transition: .15s;
      text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    button.b:hover { border-color: #f0cf8e; background: #1a2538; }
    button.b.primary { background: linear-gradient(120deg,#f6dca0,#d6a85a); border: 0; color: #1a1204; font-weight: 900; font-size: 11.5px; }
    button.b.primary:hover { filter: brightness(1.08); }
    button.b:disabled { opacity: .38; cursor: not-allowed; }
    .g3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; }
    .controls { display: grid; grid-template-columns: 1.15fr 1fr .9fr 1.45fr .9fr; gap: 4px; }
    .controls button.b { padding: 6px 2px; }

    .card { display: flex; flex-direction: column; gap: 5px; padding: 6px 8px; border-radius: 10px; background: #0b1220; border: 1px solid #1d2b47; }
    .chead { display: flex; align-items: center; justify-content: space-between; font-size: 9.5px; font-weight: 900; letter-spacing: .14em; text-transform: uppercase; color: #f0cf8e; cursor: pointer; user-select: none; }
    .chead .car { display: inline-block; width: 10px; font-size: 9px; }
    button.b.reset { width: auto; padding: 1px 7px; font-size: 10px; letter-spacing: 0; text-transform: none; background: transparent; border-color: rgba(214,168,90,.45); color: #f0cf8e; }
    button.b.reset:hover { background: rgba(214,168,90,.12); }

    /* time estimate (compact) */
    .est { gap: 4px; padding: 6px 8px; border-color: #2a3858; background: linear-gradient(180deg,#0f1729,#0a101d); }
    .est .esttop { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
    .est .bigt b { font: 900 17px "Space Grotesk", Inter, sans-serif; color: #f0cf8e; letter-spacing: -.01em; }
    .est .bigt span { font-size: 10px; color: #8793ad; font-weight: 700; }
    .est .eta { display: flex; align-items: baseline; gap: 5px; }
    .est .eta span { font-size: 8.5px; letter-spacing: .12em; text-transform: uppercase; color: #8793ad; font-weight: 800; }
    .est .eta b { font-size: 12px; color: #f6f3ec; font-weight: 800; }
    .est .estsub { display: flex; justify-content: space-between; gap: 8px; font-size: 9.5px; color: #8793ad; line-height: 1.2; }
    .est .estsub .e-left { color: #aab4c9; font-weight: 800; flex: none; }
    .est .estsub .e-per { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .est .chips { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; }
    .est .chip { display: flex; flex-direction: column; gap: 0; padding: 3px 6px; border-radius: 7px; background: #0e1423; border: 1px solid #1d2b47; transition: .15s; min-width: 0; }
    .est .chip .cl { font-size: 7.5px; letter-spacing: .08em; text-transform: uppercase; color: #8793ad; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .est .chip .cv { font-size: 10.5px; color: #e3e8f1; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .est .chip.on { border-color: #d6a85a; background: rgba(214,168,90,.14); box-shadow: 0 0 0 1px rgba(214,168,90,.35) inset; }
    .est .chip.on .cv { color: #f0cf8e; }
    .est .nowline { display: flex; align-items: center; gap: 6px; padding: 3px 7px; border-radius: 7px; background: #0e1423; border: 1px solid #1d2b47; font-size: 10.5px; font-weight: 700; color: #f6f3ec; }
    .est .nowline .e-now { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .est .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: #4b5878; }
    .est .dot.run { background: #3ddc97; box-shadow: 0 0 0 0 rgba(61,220,151,.6); animation: bbepulse 1.3s infinite; }
    .est .dot.warn { background: #f0b429; }
    @keyframes bbepulse { 70% { box-shadow: 0 0 0 6px rgba(61,220,151,0); } 100% { box-shadow: 0 0 0 0 rgba(61,220,151,0); } }

    /* progress */
    .progress { display: flex; flex-direction: column; gap: 3px; }
    .bar { height: 5px; background: #05090e; border: 1px solid #1d2938; border-radius: 99px; overflow: hidden; }
    .bar > div { height: 100%; background: linear-gradient(90deg,#f0cf8e,#d6a85a); width: 0; transition: width .3s; }
    .stat { font-size: 10px; display: flex; justify-content: space-between; color: #aab4c9; font-weight: 600; }
    .stat b { font-weight: 800; }
    .stat .ok { color: #5ff0b4; } .stat .bad { color: #ff9db0; }

    /* drop + settings */
    .drop { border: 1.5px dashed #35446b; border-radius: 9px; padding: 6px; text-align: center; font-size: 11px; color: #aab4c9; background: #0e1423; }
    .drop.over { border-color: #f0cf8e; background: rgba(214,168,90,.08); color: #f0cf8e; }
    .hint { font-size: 9.5px; color: #8793ad; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    label.f { display: flex; flex-direction: column; font-size: 9.5px; color: #aab4c9; gap: 2px; flex: 1; font-weight: 700; }
    label.f.inl { flex-direction: row; align-items: center; gap: 8px; white-space: nowrap; }
    label.f.inl input.t { flex: 1; min-width: 0; }
    input.t { border: 1px solid #35446b; border-radius: 7px; padding: 4px 6px; font-size: 11px; width: 100%; background: #0b1220; color: #f6f3ec; outline: none; }
    input.t:focus { border-color: #f0cf8e; box-shadow: 0 0 0 2px rgba(214,168,90,.2); }
    input.t:disabled { opacity: .5; }
    input[type=checkbox] { accent-color: #d6a85a; margin: 0; width: 12px; height: 12px; }
    .g3n { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; align-items: end; }
    .g3n label.f { min-width: 0; font-size: 9px; line-height: 1.15; justify-content: flex-end; }
    .g3n input.t { text-align: center; }
    .card label.chk { align-items: center; padding: 4px 7px; border-radius: 7px; background: #0e1423; border: 1px solid #1d2b47; font-size: 10.5px; }
    label.chk { display: flex; gap: 6px; font-size: 10.5px; color: #e3e8f1; font-weight: 600; }

    /* queue list */
    .list { flex: 1; overflow-y: auto; border: 1px solid #252f4b; border-radius: 10px; background: #0e1423; min-height: 120px; position: relative; }
    .item { display: flex; align-items: center; gap: 7px; padding: 4px 8px; border-bottom: 1px solid #1b2440; }
    .item:last-child { border-bottom: 0; }
    .th { width: 28px; height: 28px; border-radius: 6px; object-fit: cover; background: #070b13; flex: none; }
    .nm { flex: 1; min-width: 0; font-size: 11px; }
    .nm .n { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #e3e8f1; }
    .nm .e { color: #ff7a93; font-size: 9.5px; }
    .badge { font-size: 9px; font-weight: 800; padding: 1px 7px; border-radius: 99px; flex: none; border: 1px solid #35446b; }
    .pending { background: #141c2c; color: #aab4c9; }
    .processing { background: rgba(214,168,90,.16); color: #ffe9b8; border-color: rgba(214,168,90,.55); }
    .done { background: rgba(61,220,156,.12); color: #5ff0b4; border-color: rgba(61,220,156,.5); }
    .failed { background: rgba(255,122,147,.12); color: #ff9db0; border-color: rgba(255,122,147,.5); }
    .empty { padding: 14px; text-align: center; font-size: 11px; color: #8793ad; }
    .item.cur { background: rgba(214,168,90,.14); outline: 1.5px solid #d6a85a; outline-offset: -1.5px; }
    .warn { font-size: 11px; color: #ffd27a; background: rgba(255,210,122,.1); border: 1px solid rgba(255,210,122,.35); padding: 6px 8px; border-radius: 8px; }
    .alert { font-size: 11px; font-weight: 800; color: #fff; background: #d92d20; padding: 7px 9px; border-radius: 8px; animation: pulse 1.2s infinite; }
    @keyframes pulse { 50% { opacity: .65; } }
    .note { color: #ffd27a; }
    .nowcard { display: flex; align-items: center; gap: 7px; padding: 4px 8px; border: 1.5px solid #d6a85a; background: rgba(214,168,90,.12); border-radius: 9px; }
    .nowcard .e2 { font-size: 8.5px; color: #f0cf8e; font-weight: 900; text-transform: uppercase; letter-spacing: .08em; }
    .nowcard .n { font-size: 11px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #f6f3ec; }
    ::-webkit-scrollbar { width: 6px; } ::-webkit-scrollbar-thumb { background: #35446b; border-radius: 99px; }
  `;



  function logoUrl() {
    try { return chrome.runtime.getURL("icons/logo.png"); } catch (_) { return ""; }
  }

  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v);
    });
    kids.flat().forEach((c) => { if (c !== null && c !== undefined && c !== false) e.append(c); });
    return e;
  }

  /* ------------------------------------------------------------------ */
  /* Time estimate                                                       */
  /* ------------------------------------------------------------------ */
  function fmtDur(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m ${r}s`;
    return `${r}s`;
  }
  function estimate() {
    const measured = state.durs.length >= 2;
    let proc;
    if (measured) {
      const a = state.durs.slice().sort((x, y) => x - y);
      proc = a[Math.floor(a.length / 2)];
    } else {
      proc = Math.max(12000, Math.max(0, state.settleSec) * 1000 + 6000);
    }
    const overhead = state.refreshBetween ? Math.max(0, state.refreshWaitSec) * 1000 + 3000 : 1500;
    const per = proc + overhead;
    const pending = state.queue.filter((q) => q.status === "pending").length;
    const processing = state.queue.some((q) => q.status === "processing") ? 0.5 : 0;
    const failed = state.queue.filter((q) => q.status === "failed").length;
    const left = pending + processing;
    const retryExtra = state.autoRetry ? failed * per : 0;
    return { measured, per, left, pending, remainMs: left * per + retryExtra, total: state.queue.length };
  }
  function setPhase(k, until = 0) {
    state.phase = { k, until };
    updateEstimate();
  }
  function buildEstimateCard() {
    const chip = (cls, label) =>
      el("div", { class: "chip " + cls }, el("span", { class: "cl" }, label), el("b", { class: "cv" }, "–"));
    return el(
      "div",
      { class: "card est" },
      el(
        "div",
        { class: "esttop" },
        el("div", { class: "bigt" }, el("b", { class: "e-remain" }, "–"), el("span", { class: "e-lbl" }, "")),
        el("div", { class: "eta" }, el("span", { class: "e-etal" }, ""), el("b", { class: "e-eta" }, "–"))
      ),
      el("div", { class: "estsub" }, el("span", { class: "e-left" }, ""), el("span", { class: "e-per" }, "")),
      el(
        "div",
        { class: "chips" },
        chip("c-settle", t("stExtra")),
        chip("c-refresh", t("stRefresh")),
        chip("c-retry", t("stRetry"))
      ),
      el("div", { class: "nowline" }, el("i", { class: "dot" }), el("span", { class: "e-now" }, ""))
    );
  }
  function updateEstimate() {
    if (!root) return;
    const c = root.querySelector(".est");
    if (!c) return;
    const e = estimate();
    const set = (cls, txt) => { const n = c.querySelector("." + cls); if (n) n.textContent = txt; };
    const fill = (str, o) => str.replace(/\{(\w+)\}/g, (_, k) => o[k]);
    const now = Date.now();
    const secLeft = (u) => Math.max(0, Math.ceil((u - now) / 1000));
    const refreshSec = Math.max(0, state.refreshWaitSec);

    // headline
    if (!e.total) {
      set("e-remain", "–"); set("e-lbl", ""); set("e-etal", ""); set("e-eta", "");
    } else if (e.left === 0) {
      set("e-remain", t("estDone")); set("e-lbl", ""); set("e-etal", ""); set("e-eta", "");
    } else {
      set("e-remain", "~" + fmtDur(e.remainMs));
      set("e-lbl", " " + t("stLeft"));
      set("e-etal", t("stFinish"));
      set("e-eta", new Date(now + e.remainMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    }
    set("e-left", e.total ? `${Math.ceil(e.left)} / ${e.total}` : t("estIdle"));
    set("e-per", e.total ? `~${fmtDur(e.per)} ${t("stPer")} · ${e.measured ? t("estMeasured") : t("estGuess")}` : "");

    // live phase
    const ph = state.phase || { k: "" };
    let k = ph.k;
    if (state.verifying) k = "verify";
    else if (state.running && state.paused) k = "paused";
    else if (!state.running) k = e.total && e.left === 0 ? "done" : "ready";
    let nowTxt = "";
    let active = "";
    if (k === "process") {
      const r = secLeft(ph.until);
      if (r > 0) { nowTxt = `${t("phSettle")} · ${r}s`; active = "c-settle"; }
      else nowTxt = t("phProcess");
    } else if (k === "rwait") { nowTxt = `${t("phRwait")} · ${secLeft(ph.until)}s`; active = "c-refresh"; }
    else if (k === "refresh") { nowTxt = t("phRefresh"); active = "c-refresh"; }
    else if (k === "upload") nowTxt = t("phUpload");
    else if (k === "download") nowTxt = t("phDownload");
    else if (k === "verify") nowTxt = t("phVerify");
    else if (k === "paused") nowTxt = t("phPaused");
    else if (k === "done") nowTxt = t("phIdleDone");
    else nowTxt = t("phReady");
    const inRetry = state.running && state.curAttempt > 1;
    if (inRetry && k !== "verify" && k !== "paused") {
      nowTxt += ` · ${fill(t("stRoundNow"), { a: state.curAttempt - 1, n: state.retryRounds })}`;
      if (!active) active = "c-retry"; else active += " c-retry";
    }
    set("e-now", nowTxt);
    const dot = c.querySelector(".dot");
    if (dot) dot.className = "dot " + (state.running && !state.paused && k !== "verify" ? "run" : k === "verify" || k === "paused" ? "warn" : "idle");

    // chips
    c.querySelectorAll(".chip").forEach((n) => n.classList.remove("on"));
    active.split(" ").filter(Boolean).forEach((cl) => { const n = c.querySelector("." + cl); if (n) n.classList.add("on"); });
    const chipSet = (cls, val, tip) => {
      const n = c.querySelector("." + cls);
      if (!n) return;
      n.querySelector(".cv").textContent = val;
      n.title = tip;
    };
    const settleLive = k === "process" && secLeft(ph.until) > 0 ? ` (${secLeft(ph.until)}s)` : "";
    chipSet("c-settle", `${Math.max(0, state.settleSec)}s${settleLive}`, fill(t("estSettle"), { n: Math.max(0, state.settleSec) }));
    const rLive = k === "rwait" ? ` (${secLeft(ph.until)}s)` : "";
    chipSet(
      "c-refresh",
      state.refreshBetween ? `${refreshSec}s${rLive}` : "OFF",
      state.refreshBetween ? fill(t("estRefresh"), { n: refreshSec, m: refreshSec + 3 }) : t("estNoRefresh")
    );
    chipSet(
      "c-retry",
      !state.autoRetry ? "OFF" : inRetry ? fill(t("stRoundNow"), { a: state.curAttempt - 1, n: state.retryRounds }) : fill(t("stRoundsN"), { n: state.retryRounds }),
      state.autoRetry ? fill(t("estRetry"), { n: state.retryRounds, m: state.retryRounds + 1 }) : t("estRetryOff")
    );
  }
  setInterval(updateEstimate, 500);

  function addFiles(fileList) {
    const files = Array.from(fileList).filter(
      (f) => CONFIG.acceptedTypes.test(f.type) || /\.(png|jpe?g|webp|heic|heif)$/i.test(f.name)
    );
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const f of files) {
      const id = state.nextId++;
      idbPut("files", id, f).catch(() => { state.idbFailed = true; });
      state.queue.push({
        id,
        name: f.name,
        file: f,
        thumb: URL.createObjectURL(f),
        status: "pending",
        error: "",
        attempts: 0
      });
    }
    persist();
    render();
  }

  async function chooseOutputFolder() {
    if (!window.showDirectoryPicker) {
      alert("This browser doesn't support the folder picker. Use the Downloads subfolder instead.");
      return;
    }
    try {
      state.dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
      idbPut("meta", "dir", state.dirHandle).catch(() => {});
      state.needFolderPerm = false;
    } catch (_) {
      return; // cancelled
    }
    render();
  }

  function pickFiles(directory) {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "image/*";
    if (directory) inp.webkitdirectory = true;
    else inp.multiple = true;
    inp.style.display = "none";
    inp.addEventListener("change", () => {
      addFiles(inp.files);
      inp.remove();
    });
    document.body.append(inp);
    inp.click();
  }

  let settingsOpen = true;
  // Shows which site is in use; Photoroom is always the recommended one.
  function siteBadge() {
    const isPR = /photoroom/.test(location.hostname);
    const box = el("div", { class: "sitebadge " + (isPR ? "pr" : "cv") });
    box.append(el("div", { class: "sb1" }, el("i", { class: "sdot" }), isPR ? "Photoroom" : "Canva"));
    if (isPR) {
      box.append(el("div", { class: "sb2 best" }, "★ Best choice"));
    } else {
      box.append(el("a", {
        class: "sb2 go", href: "https://www.photoroom.com/tools/background-remover", target: "_blank", rel: "noopener",
        title: "Photoroom gives the best results - open it"
      }, "★ Use Photoroom"));
    }
    return box;
  }
  function render() {
    if (!root) return;
    const total = state.queue.length;
    const done = state.queue.filter((q) => q.status === "done").length;
    const failed = state.queue.filter((q) => q.status === "failed").length;
    const pending = state.queue.filter((q) => q.status === "pending").length;
    const pct = total ? Math.round(((done + failed) / total) * 100) : 0;

    if (collapsed) {
      const h = el(
        "div",
        { class: "handle" + (state.running ? " run" : ""), title: "Advance Microstock - open panel", onclick: () => setCollapsed(false) },
        el("span", { class: "arr" }, "«"),
        el("img", { src: logoUrl() }),
        total ? el("span", { class: "pc" }, pct + "%") : null
      );
      root.replaceChildren(el("style", {}, CSS), h);
      return;
    }
    const panel = el("div", { class: "panel" });

    const header = el(
      "header",
      {},
      el("img", { class: "logo", src: logoUrl() }),
      el(
        "div",
        { class: "brandtxt" },
        el("div", { class: "l1" }, "Advance ", el("b", {}, "Microstock")),
        el("div", { class: "l2" }, "Batch BG Eraser")
      ),
      siteBadge(),
      el(
        "button",
        {
          class: "iconbtn",
          title: "Minimize (work keeps running)",
          onclick: () => setCollapsed(true)
        },
        "»"
      )
    );

    const drop = el("div", { class: "drop" }, t("drop"));
    ["dragenter", "dragover"].forEach((ev) =>
      drop.addEventListener(ev, (e) => {
        e.preventDefault();
        drop.classList.add("over");
      })
    );
    ["dragleave", "drop"].forEach((ev) =>
      drop.addEventListener(ev, (e) => {
        e.preventDefault();
        drop.classList.remove("over");
      })
    );
    drop.addEventListener("drop", (e) => {
      if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });

    const addRow = el(
      "div",
      { class: "g3" },
      el("button", { class: "b", onclick: () => pickFiles(false) }, t("addImages")),
      el("button", { class: "b", onclick: () => pickFiles(true) }, t("addFolder")),
      el("button", { class: "b", onclick: chooseOutputFolder }, t("outFolder"))
    );

    const outHint = el(
      "div",
      { class: "hint" },
      state.dirHandle
        ? t("outFolderSet") + state.dirHandle.name
        : t("outFolderDownloads") + (state.subfolder || "")
    );

    const subInput = el("input", {
      class: "t",
      type: "text",
      value: state.subfolder,
      disabled: !!state.dirHandle
    });
    subInput.addEventListener("input", () => {
      state.subfolder = subInput.value;
      try { chrome.storage.local.set({ subfolder: state.subfolder }); } catch (_) {}
    });
    const settleInput = el("input", {
      class: "t",
      type: "number",
      min: "0",
      max: "30",
      value: String(state.settleSec)
    });
    settleInput.addEventListener("input", () => {
      state.settleSec = Math.max(0, Number(settleInput.value) || 0);
      try { chrome.storage.local.set({ settleSec: state.settleSec }); } catch (_) {}
    });
    const settings = el(
      "div",
      { class: "row" , style: "display:none"},
      el("label", { class: "f" }, t("subfolder"), subInput),
      el("label", { class: "f" }, t("settle"), settleInput)
    );

    const controls = el(
      "div",
      { class: "controls" },
      el(
        "button",
        {
          class: "b primary",
          disabled: state.running || pending === 0,
          onclick: () => runQueue()
        },
        t("start")
      ),
      el(
        "button",
        {
          class: "b",
          disabled: !state.running,
          onclick: () => {
            state.paused = !state.paused;
            render();
          }
        },
        state.paused ? t("resume") : t("pause")
      ),
      el(
        "button",
        {
          class: "b",
          disabled: !state.running,
          onclick: () => {
            state.stopRequested = true;
            state.paused = false;
          }
        },
        t("stop")
      ),
      el(
        "button",
        {
          class: "b",
          disabled: failed === 0 || state.running,
          onclick: () => {
            state.queue.forEach((q) => {
              if (q.status === "failed") {
                q.status = "pending";
                q.error = "";
                q.attempts = 0;
              }
            });
            persist();
            render();
            runQueue();
          }
        },
        t("retry")
      ),
      el(
        "button",
        {
          class: "b",
          disabled: state.running || total === 0,
          onclick: () => {
            state.queue.forEach((q) => URL.revokeObjectURL(q.thumb));
            state.queue = [];
            idbClear("files").catch(() => {});
            persist();
            render();
          }
        },
        t("clear")
      )
    );

    const progress = el(
      "div",
      { class: "progress" },
      el("div", { class: "bar" }, el("div", { style: `width:${pct}%` })),
      el(
        "div",
        { class: "stat" },
        el("span", {}, `${t("progress")}: `, el("b", {}, `${done + failed}/${total}`), ` · ${pct}%`),
        el("span", {}, el("b", { class: "ok" }, `${t("done")} ${done}`), " · ", el("b", { class: "bad" }, `${t("failed")} ${failed}`))
      )
    );

    const list = el("div", { class: "list" });
    if (!total) list.append(el("div", { class: "empty" }, t("empty")));
    state.queue.forEach((q) => {
      list.append(
        el(
          "div",
          { class: "item" + (q.status === "processing" ? " cur" : "") },
          el("img", { class: "th", src: q.thumb }),
          el(
            "div",
            { class: "nm" },
            el("div", { class: "n", title: q.name }, q.name),
            q.error ? el("div", { class: "e" }, q.error) : ""
          ),
          el("span", { class: "badge " + q.status }, t(q.status))
        )
      );
    });

    const body = el("div", { class: "body" });
    const wrongPage = !CONFIG.pagePathMatch.test(location.pathname);
    const chk = (label, checked, onchange) => {
      const i = el("input", { type: "checkbox", checked });
      i.addEventListener("change", () => onchange(i.checked));
      return el("label", { class: "chk" }, i, label);
    };
    const num = (label, val, min, max, onchange) => {
      const i = el("input", { class: "t", type: "number", min: String(min), max: String(max), value: String(val) });
      i.addEventListener("input", () => onchange(Math.max(min, Math.min(max, Number(i.value) || 0))));
      return el("label", { class: "f" }, label, i);
    };
    const subLabel = el("label", { class: "f inl" }, t("subfolder"), subInput);
    const opts = el(
      "div",
      { class: "card" },
      el("div", { class: "chead", onclick: () => { settingsOpen = !settingsOpen; render(); } }, el("span", {}, el("i", { class: "car" }, settingsOpen ? "▾" : "▸"), t("settingsTitle"))),
      settingsOpen ? subLabel : null,
      settingsOpen ? el(
        "div",
        { class: "g3n" },
        el("label", { class: "f" }, t("settle"), settleInput),
        num(t("refreshWait"), state.refreshWaitSec, 0, 120, (v) => { state.refreshWaitSec = v; saveSetting({ refreshWaitSec: v }); }),
        num(t("retryRounds"), state.retryRounds, 1, 10, (v) => { state.retryRounds = v; saveSetting({ retryRounds: v }); })
      ) : null,
      settingsOpen ? chk(t("refreshBetween"), state.refreshBetween, (v) => { state.refreshBetween = v; saveSetting({ refreshBetween: v }); }) : null,
      settingsOpen ? chk(t("autoRetryEnd"), state.autoRetry, (v) => { state.autoRetry = v; saveSetting({ autoRetry: v }); }) : null
    );

    const DEFAULTS = { subfolder: "BG-Removed", settleSec: 3, refreshBetween: true, refreshWaitSec: 6, autoRetry: true, retryRounds: 3 };
    const resetBtn = el(
      "button",
      {
        class: "b reset",
        disabled: state.running,
        title: "BG-Removed · 3s · refresh ON · 6s · auto-retry ON · 3 rounds",
        onclick: (ev) => {
          ev.stopPropagation();
          Object.assign(state, DEFAULTS);
          saveSetting(DEFAULTS);
          render();
        }
      },
      t("resetDefaults")
    );

    opts.querySelector(".chead").append(resetBtn);

    const banners = [];
    if (wrongPage) banners.push(el("div", { class: "warn" }, t("wrongPage")));
    if (state.verifying) banners.push(el("div", { class: "alert" }, t("verifyMsg")));
    if (state.needFolderPerm) {
      banners.push(
        el(
          "div",
          { class: "warn" },
          t("folderPerm"),
          el(
            "button",
            {
              class: "b primary",
              style: "display:block;margin-top:6px",
              onclick: async () => {
                if (await ensureFolderPerm(true)) {
                  state.needFolderPerm = false;
                  runQueue(true);
                } else render();
              }
            },
            t("folderPermBtn")
          )
        )
      );
    }
    if (state.note) banners.push(el("div", { class: "hint note" }, state.note));

    const cur = state.queue.find((q) => q.status === "processing");
    const nowCard = cur
      ? el(
          "div",
          { class: "nowcard" },
          el("img", { class: "th", src: cur.thumb }),
          el("div", { class: "nm" }, el("div", { class: "e2" }, t("now")), el("div", { class: "n", title: cur.name }, cur.name))
        )
      : "";

    const fixedTop = el("div", { class: "fixed" }, ...banners, buildEstimateCard(), addRow, controls, progress);
    body.append(drop, outHint, opts, nowCard, list);
    panel.append(header, fixedTop, body);

    const prevBody = root.querySelector(".body");
    const prevBodyScroll = prevBody ? prevBody.scrollTop : 0;
    const prevList = root.querySelector(".list");
    const prevScroll = prevList ? prevList.scrollTop : 0;
    root.replaceChildren(el("style", {}, CSS), panel);
    updateEstimate();
    const newBody = root.querySelector(".body");
    if (newBody) newBody.scrollTop = prevBodyScroll;
    const newList = root.querySelector(".list");
    if (newList) {
      const curEl = newList.querySelector(".item.cur");
      if (curEl && state.running) {
        newList.scrollTop = Math.max(0, curEl.offsetTop - newList.clientHeight / 2 + curEl.offsetHeight / 2);
      } else {
        newList.scrollTop = prevScroll;
      }
    }
  }

  function mount() {
    if (host) return;
    host = document.createElement("div");
    host.id = "bbe-host";
    root = host.attachShadow({ mode: "open" });
    document.documentElement.append(host);
    render();
  }
  function unmount() {
    if (!host || state.running) return;
    host.remove();
    host = null;
    root = null;
  }
  function sync() {
    if (CONFIG.pagePathMatch.test(location.pathname)) mount();
    else unmount();
  }

  (async () => {
    await restore();
    sync();
    // Canva / Photoroom are single-page apps, so watch for URL changes.
    setInterval(sync, 1500);
    await autoResume();
  })();
})();
