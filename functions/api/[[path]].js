// Advance Microstock Admin Panel — Cloudflare Pages Functions API (single router)
// Routes under /api/* only (see _routes.json; static site never hits the Worker).
//
// Secrets (set by Md himself in Cloudflare Pages > Settings > Variables and Secrets):
//   ADMIN_BOOTSTRAP_USERNAME, ADMIN_BOOTSTRAP_PASSWORD, ADMIN_SETUP_TOKEN  (bootstrap only, delete after setup)
//   SESSION_HMAC_KEY   (salts IP hashes), IP_ENCRYPTION_KEY (AES-GCM key material for stored IPs)
//   TURNSTILE_SECRET_KEY (optional), KNOWN_TOOLS (optional, comma-separated tool slugs)
// Binding: DB -> D1 database `advance-microstock-admin`
//
// Password hashing: PBKDF2-HMAC-SHA-256, 100,000 iterations, 16-byte random salt.
// OWASP suggests 600k, but Workers Free has a 10 ms CPU/request budget; 100k via
// async WebCrypto is the documented Cloudflare example value and must be verified
// on the preview deployment. Iteration count is stored per-admin so it can be
// raised later without breaking existing logins. See README-ADMIN.md.

const PBKDF2_ITERATIONS = 100000;
const SESSION_TTL_SECONDS = 7 * 24 * 3600;
const VISITOR_COOKIE = "ams_vid";
const ADMIN_COOKIE = "ams_admin";
const EVENT_TYPES = new Set([
  "page_view", "tool_open", "tool_action", "download_click", "heartbeat", "session_end",
]);
const IP_RETENTION_SECONDS = 7 * 24 * 3600;
const EVENT_RETENTION_SECONDS = 180 * 24 * 3600;

const now = () => Math.floor(Date.now() / 1000);
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function b64url(bytes) {
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function randomBytes(n) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return a;
}
async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Constant-time compare of two hex strings of equal length (hashes).
function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function secretMatches(provided, expected) {
  if (!provided || !expected) return false;
  const [a, b] = await Promise.all([sha256Hex(String(provided)), sha256Hex(String(expected))]);
  return timingSafeEqualHex(a, b);
}

async function hashPassword(password, saltBytes, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations }, key, 256);
  return new Uint8Array(bits);
}
async function makePasswordRecord(password) {
  const salt = randomBytes(16);
  const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
  return { hash: b64(hash), salt: b64(salt), iterations: PBKDF2_ITERATIONS };
}
async function verifyPassword(password, admin) {
  const hash = await hashPassword(password, unb64(admin.password_salt), admin.password_iterations);
  return timingSafeEqualHex(await sha256Hex(b64(hash)), await sha256Hex(admin.password_hash));
}

// Backup recovery codes: XXXX-XXXX-XXXX from an unambiguous alphabet.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function newRecoveryCode() {
  const bytes = randomBytes(12);
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}
const normalizeCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
async function storeRecoveryCodes(db) {
  const codes = [];
  const stmts = [];
  for (let i = 0; i < 10; i++) {
    const code = newRecoveryCode();
    codes.push(code);
    stmts.push(db.prepare("INSERT INTO recovery_codes (code_hash, created_at) VALUES (?, ?)")
      .bind(await sha256Hex(normalizeCode(code)), now()));
  }
  await db.batch(stmts);
  return codes;
}

// IP encryption: AES-GCM, key = SHA-256(IP_ENCRYPTION_KEY). Raw IP is never stored.
async function ipKey(env) {
  if (!env.IP_ENCRYPTION_KEY) return null;
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(env.IP_ENCRYPTION_KEY));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function encryptIp(env, ip) {
  const key = await ipKey(env);
  if (!key || !ip) return null;
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(ip)));
  const packed = new Uint8Array(iv.length + ct.length);
  packed.set(iv); packed.set(ct, iv.length);
  return b64(packed);
}
async function decryptIp(env, stored) {
  const key = await ipKey(env);
  if (!key || !stored) return null;
  try {
    const packed = unb64(stored);
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: packed.slice(0, 12) }, key, packed.slice(12));
    return dec.decode(pt);
  } catch { return null; }
}

function securityHeaders(extra = {}) {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    ...extra,
  };
}
function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: securityHeaders({ "Content-Type": "application/json; charset=utf-8", ...extraHeaders }),
  });
}
const fail = (status, error, message) => json({ error, message }, status);

function parseCookies(request) {
  const out = {};
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const adminCookie = (token, maxAge) =>
  `${ADMIN_COOKIE}=${token}; Path=/api; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`;
const visitorCookie = (id) =>
  `${VISITOR_COOKIE}=${id}; Path=/; Max-Age=${365 * 24 * 3600}; Secure; HttpOnly; SameSite=Lax`;

async function readJson(request) {
  try {
    const text = await request.text();
    if (!text || text.length > 16384) return null;
    return JSON.parse(text);
  } catch { return null; }
}
// CSRF: cookie-authenticated POSTs must carry a custom header a cross-site
// form/fetch cannot set without a CORS preflight (which this API never grants).
const hasCsrfHeader = (request) => request.headers.get("X-AMS-Admin") === "1";

const clientIp = (request) => request.headers.get("CF-Connecting-IP") || "";
const clientCountry = (request) =>
  (request.cf && request.cf.country) || request.headers.get("CF-IPCountry") || null;
async function ipHash(env, request) {
  const ip = clientIp(request);
  return ip ? sha256Hex(`${env.SESSION_HMAC_KEY || ""}:${ip}`) : null;
}
async function audit(db, action, detail = null) {
  try {
    await db.prepare("INSERT INTO audit_logs (action, detail, created_at) VALUES (?, ?, ?)")
      .bind(action, detail ? String(detail).slice(0, 200) : null, now()).run();
  } catch { /* audit must never break the request */ }
}
async function getAdmin(db) {
  return db.prepare("SELECT * FROM admin_settings WHERE id = 1").first();
}
async function currentSession(env, request) {
  const token = parseCookies(request)[ADMIN_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT token_hash, expires_at, last_seen_at FROM admin_sessions WHERE token_hash = ?")
    .bind(tokenHash).first();
  if (!row || row.expires_at <= now()) return null;
  if (now() - row.last_seen_at > 3600) {
    await env.DB.prepare("UPDATE admin_sessions SET last_seen_at = ? WHERE token_hash = ?")
      .bind(now(), tokenHash).run();
  }
  return { tokenHash };
}
async function createSession(env, request) {
  const token = b64url(randomBytes(32));
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare(
    "INSERT INTO admin_sessions (token_hash, created_at, expires_at, last_seen_at, country) VALUES (?, ?, ?, ?, ?)")
    .bind(tokenHash, now(), now() + SESSION_TTL_SECONDS, now(), clientCountry(request)).run();
  return token;
}

// Login / recovery throttling: exponential backoff after 5 failures in 15 min,
// counted per-username and per-IP-hash, whichever trips first.
async function throttleRetryAfter(env, request, username) {
  const since = now() - 900;
  const hash = await ipHash(env, request);
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS fails, MAX(created_at) AS last_fail FROM login_attempts
     WHERE success = 0 AND created_at >= ? AND (username = ? OR (ip_hash IS NOT NULL AND ip_hash = ?))`)
    .bind(since, username, hash).first();
  if (!row || row.fails < 5) return 0;
  const wait = Math.min(60 * 2 ** (row.fails - 5), 1800);
  const retry = row.last_fail + wait - now();
  return retry > 0 ? retry : 0;
}
async function recordAttempt(env, request, username, success) {
  await env.DB.prepare(
    "INSERT INTO login_attempts (username, ip_hash, success, created_at) VALUES (?, ?, ?, ?)")
    .bind(String(username || "").slice(0, 64), await ipHash(env, request), success ? 1 : 0, now()).run();
}
async function verifyTurnstile(env, request, token) {
  if (!env.TURNSTILE_SECRET_KEY) return true; // optional until Md configures it
  if (!token) return false;
  try {
    const body = new FormData();
    body.append("secret", env.TURNSTILE_SECRET_KEY);
    body.append("response", token);
    if (clientIp(request)) body.append("remoteip", clientIp(request));
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",
      { method: "POST", body });
    const data = await res.json();
    return data.success === true;
  } catch { return false; }
}
const validNewPassword = (p) => typeof p === "string" && p.length >= 10 && p.length <= 200;

// ---------- Auth handlers ----------

async function handleSetup(env, request) {
  if (!hasCsrfHeader(request)) return fail(403, "csrf", "Missing request header.");
  const body = await readJson(request);
  if (!body) return fail(400, "bad_request", "Invalid request.");
  if (await getAdmin(env.DB)) return fail(409, "already_setup", "Admin account already exists. Setup is closed.");
  const token = request.headers.get("X-Setup-Token") || body.setupToken;
  if (!env.ADMIN_SETUP_TOKEN || !env.ADMIN_BOOTSTRAP_USERNAME || !env.ADMIN_BOOTSTRAP_PASSWORD) {
    return fail(503, "not_configured", "Bootstrap secrets are not set in Cloudflare yet.");
  }
  if (!(await secretMatches(token, env.ADMIN_SETUP_TOKEN))) {
    await audit(env.DB, "setup_failed", "bad setup token");
    return fail(401, "unauthorized", "Setup token does not match.");
  }
  if (!validNewPassword(env.ADMIN_BOOTSTRAP_PASSWORD)) {
    return fail(503, "weak_bootstrap_password", "Bootstrap password secret must be at least 10 characters.");
  }
  const rec = await makePasswordRecord(env.ADMIN_BOOTSTRAP_PASSWORD);
  await env.DB.prepare(
    `INSERT INTO admin_settings (id, username, password_hash, password_salt, password_iterations, created_at, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?)`)
    .bind(String(env.ADMIN_BOOTSTRAP_USERNAME).slice(0, 64), rec.hash, rec.salt, rec.iterations, now(), now()).run();
  const codes = await storeRecoveryCodes(env.DB);
  await audit(env.DB, "setup", "admin account created");
  return json({
    ok: true,
    username: String(env.ADMIN_BOOTSTRAP_USERNAME),
    backupCodes: codes,
    next: "Save these codes offline now — they are shown only once. Then delete ADMIN_BOOTSTRAP_PASSWORD and ADMIN_SETUP_TOKEN secrets in Cloudflare.",
  }, 201);
}

async function handleLogin(env, request) {
  if (!hasCsrfHeader(request)) return fail(403, "csrf", "Missing request header.");
  const body = await readJson(request);
  if (!body || typeof body.username !== "string" || typeof body.password !== "string") {
    return fail(400, "bad_request", "Username and password are required.");
  }
  const username = body.username.trim().slice(0, 64);
  const retry = await throttleRetryAfter(env, request, username);
  if (retry > 0) {
    return json({ error: "rate_limited", message: "Too many failed attempts. Try again later.", retryAfterSeconds: retry },
      429, { "Retry-After": String(retry) });
  }
  if (!(await verifyTurnstile(env, request, body.turnstileToken))) {
    return fail(401, "turnstile_failed", "Bot check failed. Reload and try again.");
  }
  const admin = await getAdmin(env.DB);
  const ok = admin && admin.username === username && (await verifyPassword(body.password, admin));
  await recordAttempt(env, request, username, !!ok);
  if (!ok) {
    await audit(env.DB, "login_failed", username);
    return fail(401, "invalid_credentials", "Username or password is wrong.");
  }
  const token = await createSession(env, request);
  await audit(env.DB, "login_success", username);
  return json({ ok: true, username: admin.username }, 200,
    { "Set-Cookie": adminCookie(token, SESSION_TTL_SECONDS) });
}

async function handleLogout(env, request) {
  if (!hasCsrfHeader(request)) return fail(403, "csrf", "Missing request header.");
  const session = await currentSession(env, request);
  if (session) {
    await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(session.tokenHash).run();
    await audit(env.DB, "logout");
  }
  return json({ ok: true }, 200, { "Set-Cookie": adminCookie("", 0) });
}

async function handleMe(env, request) {
  const session = await currentSession(env, request);
  if (!session) return fail(401, "unauthorized", "Not logged in.");
  const admin = await getAdmin(env.DB);
  if (!admin) return fail(401, "unauthorized", "Not logged in.");
  const unused = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM recovery_codes WHERE used_at IS NULL").first();
  return json({
    ok: true,
    username: admin.username,
    backupCodesRemaining: unused ? unused.n : 0,
    emailRecovery: "disabled",
    turnstile: !!env.TURNSTILE_SECRET_KEY,
  });
}

async function handleChangePassword(env, request, session) {
  const body = await readJson(request);
  if (!body || typeof body.currentPassword !== "string" || !validNewPassword(body.newPassword)) {
    return fail(400, "bad_request", "Current password and a new password of at least 10 characters are required.");
  }
  const admin = await getAdmin(env.DB);
  if (!(await verifyPassword(body.currentPassword, admin))) {
    return fail(401, "invalid_credentials", "Current password is wrong.");
  }
  const rec = await makePasswordRecord(body.newPassword);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE admin_settings SET password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ? WHERE id = 1")
      .bind(rec.hash, rec.salt, rec.iterations, now()),
    env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash != ?").bind(session.tokenHash),
  ]);
  await audit(env.DB, "change_password");
  return json({ ok: true, message: "Password changed. Other sessions were logged out." });
}

async function handleChangeUsername(env, request) {
  const body = await readJson(request);
  const newUsername = body && typeof body.newUsername === "string" ? body.newUsername.trim() : "";
  if (!body || typeof body.currentPassword !== "string" || !/^[A-Za-z0-9_.-]{3,64}$/.test(newUsername)) {
    return fail(400, "bad_request", "New username (3-64 letters, numbers, _ . -) and current password are required.");
  }
  const admin = await getAdmin(env.DB);
  if (!(await verifyPassword(body.currentPassword, admin))) {
    return fail(401, "invalid_credentials", "Current password is wrong.");
  }
  await env.DB.prepare("UPDATE admin_settings SET username = ?, updated_at = ? WHERE id = 1")
    .bind(newUsername, now()).run();
  await audit(env.DB, "change_username", newUsername);
  return json({ ok: true, username: newUsername });
}

async function handleRecoveryBackup(env, request) {
  if (!hasCsrfHeader(request)) return fail(403, "csrf", "Missing request header.");
  const body = await readJson(request);
  if (!body || typeof body.username !== "string" || !body.code || !validNewPassword(body.newPassword)) {
    return fail(400, "bad_request", "Username, a backup code, and a new password of at least 10 characters are required.");
  }
  const username = body.username.trim().slice(0, 64);
  const retry = await throttleRetryAfter(env, request, username);
  if (retry > 0) {
    return json({ error: "rate_limited", message: "Too many failed attempts. Try again later.", retryAfterSeconds: retry },
      429, { "Retry-After": String(retry) });
  }
  const admin = await getAdmin(env.DB);
  const codeHash = await sha256Hex(normalizeCode(body.code));
  const row = admin && admin.username === username
    ? await env.DB.prepare("SELECT id FROM recovery_codes WHERE code_hash = ? AND used_at IS NULL")
        .bind(codeHash).first()
    : null;
  await recordAttempt(env, request, username, !!row);
  if (!row) {
    await audit(env.DB, "recovery_failed", username);
    return fail(401, "invalid_code", "Username or backup code is wrong, or the code was already used.");
  }
  const rec = await makePasswordRecord(body.newPassword);
  await env.DB.batch([
    env.DB.prepare("UPDATE recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now(), row.id),
    env.DB.prepare(
      "UPDATE admin_settings SET password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ? WHERE id = 1")
      .bind(rec.hash, rec.salt, rec.iterations, now()),
    env.DB.prepare("DELETE FROM admin_sessions"),
  ]);
  await audit(env.DB, "recovery_backup_used", username);
  return json({ ok: true, message: "Password reset with backup code. All sessions were logged out. Log in with the new password." });
}

async function handleRecoveryEmail() {
  // No verified sending domain yet (pages.dev cannot send mail), so there is
  // deliberately no email flow — a fake one would be worse than none.
  return json({
    error: "email_recovery_disabled",
    message: "Email recovery is not enabled yet: it needs a verified sending domain. Use a backup recovery code, or the emergency Cloudflare secret procedure in README-ADMIN.md.",
  }, 501);
}

// ---------- Public analytics ingest ----------

const cleanTool = (t) => {
  if (typeof t !== "string") return null;
  const v = t.trim().toLowerCase().replace(/[^a-z0-9 _.-]/g, "").slice(0, 60);
  return v || null;
};
const cleanPath = (p) => {
  if (typeof p !== "string" || !p.startsWith("/")) return null;
  return p.split("?")[0].split("#")[0].slice(0, 200);
};

async function handleEvents(env, request) {
  // sendBeacon cannot set custom headers, so no CSRF header here; the endpoint
  // only records a whitelisted event and never returns admin data.
  const body = await readJson(request);
  if (!body || !EVENT_TYPES.has(body.type)) {
    return fail(400, "bad_request", "Unknown event type.");
  }
  const cookies = parseCookies(request);
  let visitorId = cookies[VISITOR_COOKIE];
  const isNewVisitor = !visitorId || !/^[a-f0-9]{32}$/.test(visitorId);
  if (isNewVisitor) visitorId = [...randomBytes(16)].map((b) => b.toString(16).padStart(2, "0")).join("");

  // Sane per-visitor rate limit (heartbeat is 1/min; 120/min is generous).
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM analytics_events WHERE visitor_id = ? AND created_at >= ?")
    .bind(visitorId, now() - 60).first();
  if (recent && recent.n >= 120) return fail(429, "rate_limited", "Too many events.");

  const country = clientCountry(request);
  const ipEncrypted = await encryptIp(env, clientIp(request));
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO visitor_sessions (visitor_id, first_seen_at, last_seen_at, country, ip_encrypted, ip_updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(visitor_id) DO UPDATE SET
         last_seen_at = excluded.last_seen_at,
         country = COALESCE(excluded.country, visitor_sessions.country),
         ip_encrypted = COALESCE(excluded.ip_encrypted, visitor_sessions.ip_encrypted),
         ip_updated_at = CASE WHEN excluded.ip_encrypted IS NOT NULL THEN excluded.ip_updated_at ELSE visitor_sessions.ip_updated_at END`)
      .bind(visitorId, now(), now(), country, ipEncrypted, ipEncrypted ? now() : null),
    env.DB.prepare(
      "INSERT INTO analytics_events (visitor_id, event_type, tool, path, country, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(visitorId, body.type, cleanTool(body.tool), cleanPath(body.path), country, now()),
  ]);
  const headers = isNewVisitor ? { "Set-Cookie": visitorCookie(visitorId) } : {};
  return json({ ok: true }, 202, headers);
}

// ---------- Admin-only reports ----------

async function retentionCleanup(env) {
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE visitor_sessions SET ip_encrypted = NULL WHERE ip_encrypted IS NOT NULL AND ip_updated_at < ?")
        .bind(now() - IP_RETENTION_SECONDS),
      env.DB.prepare("DELETE FROM analytics_events WHERE created_at < ?").bind(now() - EVENT_RETENTION_SECONDS),
      env.DB.prepare("DELETE FROM login_attempts WHERE created_at < ?").bind(now() - 30 * 24 * 3600),
      env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now()),
    ]);
  } catch { /* opportunistic only */ }
}

async function uniqueVisitors(db, since) {
  const row = await db.prepare(
    "SELECT COUNT(DISTINCT visitor_id) AS n FROM analytics_events WHERE created_at >= ?").bind(since).first();
  return row ? row.n : 0;
}
async function countEvents(db, type, since) {
  const row = type
    ? await db.prepare("SELECT COUNT(*) AS n FROM analytics_events WHERE event_type = ? AND created_at >= ?")
        .bind(type, since).first()
    : await db.prepare("SELECT COUNT(*) AS n FROM analytics_events WHERE created_at >= ?").bind(since).first();
  return row ? row.n : 0;
}

async function handleSummary(env) {
  await retentionCleanup(env);
  const db = env.DB;
  const day = 24 * 3600;
  const totalVisitors = await db.prepare("SELECT COUNT(*) AS n FROM visitor_sessions").first();
  const live = await db.prepare("SELECT COUNT(*) AS n FROM visitor_sessions WHERE last_seen_at >= ?")
    .bind(now() - 1800).first();
  const [daily, weekly, monthly, pageviewsToday, pageviewsTotal, downloadsToday, downloadsTotal, eventsToday] =
    await Promise.all([
      uniqueVisitors(db, now() - day),
      uniqueVisitors(db, now() - 7 * day),
      uniqueVisitors(db, now() - 30 * day),
      countEvents(db, "page_view", now() - day),
      countEvents(db, "page_view", 0),
      countEvents(db, "download_click", now() - day),
      countEvents(db, "download_click", 0),
      countEvents(db, null, now() - day),
    ]);
  const byDay = await db.prepare(
    `SELECT date(created_at, 'unixepoch') AS day, COUNT(DISTINCT visitor_id) AS visitors,
            SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
            SUM(CASE WHEN event_type = 'download_click' THEN 1 ELSE 0 END) AS downloads
     FROM analytics_events WHERE created_at >= ? GROUP BY day ORDER BY day`)
    .bind(now() - 14 * day).all();
  const byCountry = await db.prepare(
    `SELECT COALESCE(country, 'Unknown') AS country, COUNT(*) AS visitors
     FROM visitor_sessions GROUP BY country ORDER BY visitors DESC LIMIT 15`).all();
  return json({
    ok: true,
    generatedAt: now(),
    visitors: {
      total: totalVisitors ? totalVisitors.n : 0,
      live30min: live ? live.n : 0,
      daily, weekly, monthly,
    },
    pageviews: { today: pageviewsToday, total: pageviewsTotal },
    downloads: { today: downloadsToday, total: downloadsTotal },
    eventsToday,
    last14Days: byDay.results || [],
    byCountry: byCountry.results || [],
    note: "Downloads count clicks, not confirmed completed downloads. Daily/weekly/monthly are unique visitors in the trailing window.",
  });
}

async function handleVisitors(env, request) {
  const url = new URL(request.url);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "50", 10) || 50, 1), 200);
  const rows = await env.DB.prepare(
    `SELECT v.visitor_id, v.first_seen_at, v.last_seen_at, v.country, v.ip_encrypted,
            (SELECT e.tool FROM analytics_events e WHERE e.visitor_id = v.visitor_id AND e.tool IS NOT NULL
             ORDER BY e.created_at DESC LIMIT 1) AS last_tool,
            (SELECT e.path FROM analytics_events e WHERE e.visitor_id = v.visitor_id AND e.path IS NOT NULL
             ORDER BY e.created_at DESC LIMIT 1) AS last_path,
            (SELECT COUNT(*) FROM analytics_events e WHERE e.visitor_id = v.visitor_id) AS events
     FROM visitor_sessions v ORDER BY v.last_seen_at DESC LIMIT ?`).bind(limit).all();
  const visitors = [];
  for (const r of rows.results || []) {
    visitors.push({
      visitorId: r.visitor_id.slice(0, 8),
      firstSeen: r.first_seen_at,
      lastSeen: r.last_seen_at,
      country: r.country,
      ip: await decryptIp(env, r.ip_encrypted), // null if no key, expired by retention, or undecryptable
      lastTool: r.last_tool,
      lastPath: r.last_path,
      events: r.events,
    });
  }
  await audit(env.DB, "view_visitors", `limit=${limit}`);
  return json({ ok: true, visitors, ipRetentionDays: 7 });
}

async function handleTools(env) {
  const rows = await env.DB.prepare(
    `SELECT tool,
            SUM(CASE WHEN event_type = 'tool_open' THEN 1 ELSE 0 END) AS opens,
            SUM(CASE WHEN event_type = 'tool_action' THEN 1 ELSE 0 END) AS actions,
            SUM(CASE WHEN event_type = 'download_click' THEN 1 ELSE 0 END) AS downloads,
            SUM(CASE WHEN event_type = 'heartbeat' THEN 1 ELSE 0 END) AS heartbeats,
            COUNT(DISTINCT visitor_id) AS visitors,
            MAX(created_at) AS last_used
     FROM analytics_events WHERE tool IS NOT NULL GROUP BY tool ORDER BY opens DESC`).all();
  const tools = (rows.results || []).map((r) => ({
    tool: r.tool, opens: r.opens, actions: r.actions, downloads: r.downloads,
    visitors: r.visitors, lastUsed: r.last_used,
    activeSecondsEstimate: r.heartbeats * 60, // 1 heartbeat/min while tab visible
  }));
  const known = String(env.KNOWN_TOOLS || "").split(",").map((s) => cleanTool(s)).filter(Boolean);
  const seen = new Set(tools.map((t) => t.tool));
  const unusedTools = known.filter((t) => !seen.has(t));
  return json({ ok: true, tools, unusedTools,
    note: "Active time is an estimate from 60s heartbeats. Set KNOWN_TOOLS in Cloudflare to list unused tools." });
}

async function handleExport(env) {
  const rows = await env.DB.prepare(
    `SELECT created_at, event_type, tool, path, country, visitor_id FROM analytics_events
     WHERE created_at >= ? ORDER BY created_at DESC LIMIT 10000`)
    .bind(now() - 90 * 24 * 3600).all();
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = ["time_utc,event_type,tool,path,country,visitor_id_short"];
  for (const r of rows.results || []) {
    lines.push([new Date(r.created_at * 1000).toISOString(), r.event_type, r.tool, r.path, r.country,
      r.visitor_id.slice(0, 8)].map(esc).join(","));
  }
  await audit(env.DB, "export_csv", `${(rows.results || []).length} rows`);
  return new Response(lines.join("\n"), {
    status: 200,
    headers: securityHeaders({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="advance-microstock-analytics.csv"',
    }),
  });
}

async function handleAudit(env) {
  const rows = await env.DB.prepare(
    "SELECT action, detail, created_at FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT 100").all();
  return json({ ok: true, audit: rows.results || [] });
}

async function handleRegenerateCodes(env) {
  await env.DB.prepare("DELETE FROM recovery_codes WHERE used_at IS NULL").run();
  const codes = await storeRecoveryCodes(env.DB);
  await audit(env.DB, "recovery_codes_regenerated");
  return json({ ok: true, backupCodes: codes,
    message: "Old unused codes are now invalid. Save these new codes offline — shown only once." });
}

async function handleLogoutAll(env) {
  await env.DB.prepare("DELETE FROM admin_sessions").run();
  await audit(env.DB, "logout_all");
  return json({ ok: true, message: "All sessions logged out, including this one." }, 200,
    { "Set-Cookie": adminCookie("", 0) });
}

// ---------- Router ----------

export async function handleRequest(request, env) {
  if (!env || !env.DB) return fail(503, "not_configured", "Database binding DB is not configured in Cloudflare yet.");
  const { pathname } = new URL(request.url);
  const method = request.method.toUpperCase();
  try {
    // Public / pre-auth
    if (method === "POST" && pathname === "/api/auth/setup") return handleSetup(env, request);
    if (method === "POST" && pathname === "/api/auth/login") return handleLogin(env, request);
    if (method === "POST" && pathname === "/api/auth/logout") return handleLogout(env, request);
    if (method === "POST" && pathname === "/api/auth/recovery/backup") return handleRecoveryBackup(env, request);
    if (method === "POST" && pathname === "/api/auth/recovery/email") return handleRecoveryEmail();
    if (method === "POST" && pathname === "/api/events") return handleEvents(env, request);
    if (method === "GET" && pathname === "/api/auth/me") return handleMe(env, request);

    // Everything below requires a valid admin session.
    const adminRoutes = new Set([
      "/api/auth/change-password", "/api/auth/change-username",
      "/api/admin/summary", "/api/admin/visitors", "/api/admin/tools",
      "/api/admin/export.csv", "/api/admin/audit",
      "/api/admin/recovery/regenerate", "/api/admin/sessions/logout-all",
    ]);
    if (adminRoutes.has(pathname)) {
      const session = await currentSession(env, request);
      if (!session) return fail(401, "unauthorized", "Login required.");
      if (method === "POST" && !hasCsrfHeader(request)) return fail(403, "csrf", "Missing request header.");
      if (method === "POST" && pathname === "/api/auth/change-password") return handleChangePassword(env, request, session);
      if (method === "POST" && pathname === "/api/auth/change-username") return handleChangeUsername(env, request);
      if (method === "GET" && pathname === "/api/admin/summary") return handleSummary(env);
      if (method === "GET" && pathname === "/api/admin/visitors") return handleVisitors(env, request);
      if (method === "GET" && pathname === "/api/admin/tools") return handleTools(env);
      if (method === "GET" && pathname === "/api/admin/export.csv") return handleExport(env);
      if (method === "GET" && pathname === "/api/admin/audit") return handleAudit(env);
      if (method === "POST" && pathname === "/api/admin/recovery/regenerate") return handleRegenerateCodes(env);
      if (method === "POST" && pathname === "/api/admin/sessions/logout-all") return handleLogoutAll(env);
      return fail(405, "method_not_allowed", "Method not allowed.");
    }
    return fail(404, "not_found", "Not found.");
  } catch (err) {
    console.error("admin api error", err && err.message);
    return fail(500, "server_error", "Something went wrong. Try again.");
  }
}

export async function onRequest(context) {
  return handleRequest(context.request, context.env);
}
