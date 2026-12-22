// Advance Microstock — Public Analytics Dashboard API
//
// Md's decision (2026-12-22): this dashboard is public and read-only.
// There is deliberately NO login, password, setup, session, recovery, or
// secret configuration. Anyone may view the aggregate statistics.
//
// Privacy boundary:
// - Raw IP addresses are never read for storage and never returned.
// - A random first-party visitor cookie is used only to count unique
//   visitors. Visitor IDs and individual histories are never returned.
// - Country comes only from Cloudflare's CF-IPCountry header / request.cf.
// - Public responses contain aggregates only. Country groups with fewer
//   than 3 visitors are combined into "Other".
//
// Routes:
//   POST /api/events             public analytics ingest
//   GET  /api/public/stats       aggregate dashboard statistics
//   GET  /api/public/export.csv  aggregate CSV export
//   /api/auth/* and /api/admin/* removed; they return 410 Gone.
//
// Optional environment variable:
//   KNOWN_TOOLS=pro-metadata,all-in-one,video,master-prompt
// This is a plain variable, not a secret. It only enables unused-tool labels.

const VISITOR_COOKIE = "ams_vid";
const VISITOR_COOKIE_MAX_AGE = 365 * 24 * 3600;
const EVENT_RETENTION_SECONDS = 180 * 24 * 3600;
const VISITOR_RETENTION_SECONDS = 365 * 24 * 3600;
const RATE_LIMIT_EVENTS_PER_MINUTE = 120;
const MAX_EVENT_BODY_BYTES = 2048;

const EVENT_ALIASES = new Map([
  ["page_view", "page_view"],
  ["tool_open", "tool_open"],
  ["workspace_open", "tool_open"],
  ["tool_action", "tool_action"],
  ["download_click", "download_click"],
  ["heartbeat", "heartbeat"],
  ["tool_heartbeat", "heartbeat"],
  ["session_end", "session_end"],
]);

const now = () => Math.floor(Date.now() / 1000);

function securityHeaders(extra = {}) {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    ...extra,
  };
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: securityHeaders({
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    }),
  });
}

function fail(status, error, message) {
  return json({ error, message }, status, { "Cache-Control": "no-store" });
}

function parseCookies(request) {
  const header = request.headers.get("Cookie") || "";
  const cookies = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name) cookies[name] = value;
  }
  return cookies;
}

function randomVisitorId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function visitorCookie(visitorId) {
  return `${VISITOR_COOKIE}=${visitorId}; Path=/; Max-Age=${VISITOR_COOKIE_MAX_AGE}; Secure; HttpOnly; SameSite=Lax`;
}

function clientCountry(request) {
  const fromHeader = request.headers.get("CF-IPCountry");
  const fromCf = request.cf && typeof request.cf.country === "string"
    ? request.cf.country
    : null;
  const country = String(fromHeader || fromCf || "").trim().toUpperCase();
  // Cloudflare uses XX for unknown and T1 for Tor; neither is a country.
  if (!/^[A-Z]{2}$/.test(country) || country === "XX" || country === "T1") {
    return null;
  }
  return country;
}

function cleanTool(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 80) return undefined;
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 _.-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .slice(0, 60);
  return cleaned || undefined;
}

function cleanPath(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 500) return undefined;
  const path = value.split("?")[0].split("#")[0];
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    /[\u0000-\u001f\u007f\s]/.test(path)
  ) {
    return undefined;
  }
  return path.slice(0, 200);
}

async function readEventBody(request) {
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_EVENT_BODY_BYTES) {
    return { error: fail(413, "payload_too_large", "Event payload is too large.") };
  }
  let text;
  try {
    text = await request.text();
  } catch {
    return { error: fail(400, "bad_request", "Could not read event payload.") };
  }
  if (new TextEncoder().encode(text).length > MAX_EVENT_BODY_BYTES) {
    return { error: fail(413, "payload_too_large", "Event payload is too large.") };
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return { error: fail(400, "bad_request", "Event payload must be JSON.") };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: fail(400, "bad_request", "Event payload must be an object.") };
  }
  return { body };
}

async function handleEvents(env, request) {
  const { body, error } = await readEventBody(request);
  if (error) return error;

  const eventType = typeof body.type === "string"
    ? EVENT_ALIASES.get(body.type.trim())
    : undefined;
  if (!eventType) return fail(400, "bad_request", "Unknown event type.");

  const tool = cleanTool(body.tool);
  if (tool === undefined) return fail(400, "bad_request", "Invalid tool name.");
  const path = cleanPath(body.path);
  if (path === undefined) return fail(400, "bad_request", "Invalid page path.");

  const cookies = parseCookies(request);
  let visitorId = cookies[VISITOR_COOKIE];
  const isNewVisitor = !visitorId || !/^[a-f0-9]{32}$/.test(visitorId);
  if (isNewVisitor) visitorId = randomVisitorId();

  const currentTime = now();
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM analytics_events WHERE visitor_id = ? AND created_at >= ?",
  ).bind(visitorId, currentTime - 60).first();
  if (recent && Number(recent.n) >= RATE_LIMIT_EVENTS_PER_MINUTE) {
    return fail(429, "rate_limited", "Too many events. Try again shortly.");
  }

  const country = clientCountry(request);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO visitor_sessions (visitor_id, first_seen_at, last_seen_at, country)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(visitor_id) DO UPDATE SET
         last_seen_at = excluded.last_seen_at,
         country = COALESCE(excluded.country, visitor_sessions.country)`,
    ).bind(visitorId, currentTime, currentTime, country),
    env.DB.prepare(
      `INSERT INTO analytics_events
         (visitor_id, event_type, tool, path, country, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(visitorId, eventType, tool, path, country, currentTime),
  ]);

  // The visitor ID is only in the first-party cookie needed for unique
  // counting; it is not included in the response body or public reports.
  const headers = { "Cache-Control": "no-store" };
  if (isNewVisitor) headers["Set-Cookie"] = visitorCookie(visitorId);
  return json({ ok: true }, 202, headers);
}

async function retentionCleanup(env) {
  const currentTime = now();
  try {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM analytics_events WHERE created_at < ?")
        .bind(currentTime - EVENT_RETENTION_SECONDS),
      env.DB.prepare("DELETE FROM visitor_sessions WHERE last_seen_at < ?")
        .bind(currentTime - VISITOR_RETENTION_SECONDS),
    ]);
  } catch {
    // Cleanup is opportunistic; a cleanup failure must not break reporting.
  }
}

async function uniqueVisitors(db, since) {
  const row = await db.prepare(
    "SELECT COUNT(DISTINCT visitor_id) AS n FROM analytics_events WHERE created_at >= ?",
  ).bind(since).first();
  return row ? Number(row.n) : 0;
}

async function countEvents(db, type, since) {
  const row = type
    ? await db.prepare(
      "SELECT COUNT(*) AS n FROM analytics_events WHERE event_type = ? AND created_at >= ?",
    ).bind(type, since).first()
    : await db.prepare(
      "SELECT COUNT(*) AS n FROM analytics_events WHERE created_at >= ?",
    ).bind(since).first();
  return row ? Number(row.n) : 0;
}

function groupCountries(rows) {
  const grouped = new Map();
  for (const row of rows || []) {
    const visitors = Number(row.visitors) || 0;
    const country = visitors >= 3 && row.country ? String(row.country) : "Other";
    grouped.set(country, (grouped.get(country) || 0) + visitors);
  }
  return [...grouped.entries()]
    .map(([country, visitors]) => ({ country, visitors }))
    .sort((a, b) => {
      if (a.country === "Other") return 1;
      if (b.country === "Other") return -1;
      return b.visitors - a.visitors || a.country.localeCompare(b.country);
    });
}

async function countrySummary(db) {
  const rows = await db.prepare(
    `SELECT COALESCE(country, 'Unknown') AS country, COUNT(*) AS visitors
     FROM visitor_sessions
     GROUP BY country
     ORDER BY visitors DESC`,
  ).all();
  return groupCountries(rows.results || []);
}

async function toolSummary(env) {
  const rows = await env.DB.prepare(
    `SELECT tool,
            SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
            SUM(CASE WHEN event_type = 'tool_open' THEN 1 ELSE 0 END) AS opens,
            SUM(CASE WHEN event_type = 'tool_action' THEN 1 ELSE 0 END) AS actions,
            SUM(CASE WHEN event_type = 'download_click' THEN 1 ELSE 0 END) AS downloads,
            SUM(CASE WHEN event_type = 'heartbeat' THEN 1 ELSE 0 END) AS heartbeats,
            COUNT(DISTINCT visitor_id) AS visitors,
            COUNT(*) AS events
     FROM analytics_events
     WHERE tool IS NOT NULL
     GROUP BY tool
     ORDER BY opens DESC, actions DESC, downloads DESC, tool ASC`,
  ).all();

  const tools = (rows.results || []).map((row) => ({
    tool: row.tool,
    pageviews: Number(row.pageviews) || 0,
    opens: Number(row.opens) || 0,
    actions: Number(row.actions) || 0,
    downloads: Number(row.downloads) || 0,
    visitors: Number(row.visitors) || 0,
    events: Number(row.events) || 0,
    activeSecondsEstimate: (Number(row.heartbeats) || 0) * 60,
  }));

  const knownTools = String(env.KNOWN_TOOLS || "")
    .split(",")
    .map((value) => cleanTool(value))
    .filter(Boolean);
  const usedTools = new Set(
    tools
      .filter((tool) => tool.opens > 0 || tool.actions > 0 || tool.downloads > 0)
      .map((tool) => tool.tool),
  );
  const unusedTools = [...new Set(knownTools)].filter((tool) => !usedTools.has(tool));

  return { tools, unusedTools, knownToolsConfigured: knownTools.length > 0 };
}

function utcDayStart(timestamp) {
  const date = new Date(timestamp * 1000);
  return Math.floor(Date.UTC(
    date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(),
  ) / 1000);
}

function dayLabel(timestamp) {
  return new Date(timestamp * 1000).toISOString().slice(0, 10);
}

async function dailySeries(db, days) {
  const day = 24 * 3600;
  const start = utcDayStart(now()) - (days - 1) * day;
  const rows = await db.prepare(
    `SELECT date(created_at, 'unixepoch') AS day,
            COUNT(DISTINCT visitor_id) AS visitors,
            SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
            SUM(CASE WHEN event_type = 'tool_open' THEN 1 ELSE 0 END) AS tool_opens,
            SUM(CASE WHEN event_type = 'tool_action' THEN 1 ELSE 0 END) AS tool_actions,
            SUM(CASE WHEN event_type = 'download_click' THEN 1 ELSE 0 END) AS downloads,
            SUM(CASE WHEN event_type = 'heartbeat' THEN 1 ELSE 0 END) AS heartbeats,
            COUNT(*) AS events
     FROM analytics_events
     WHERE created_at >= ?
     GROUP BY day
     ORDER BY day ASC`,
  ).bind(start).all();

  const byDay = new Map((rows.results || []).map((row) => [row.day, row]));
  return Array.from({ length: days }, (_, index) => {
    const label = dayLabel(start + index * day);
    const row = byDay.get(label) || {};
    return {
      day: label,
      visitors: Number(row.visitors) || 0,
      pageviews: Number(row.pageviews) || 0,
      toolOpens: Number(row.tool_opens) || 0,
      toolActions: Number(row.tool_actions) || 0,
      downloads: Number(row.downloads) || 0,
      activeSecondsEstimate: (Number(row.heartbeats) || 0) * 60,
      events: Number(row.events) || 0,
    };
  });
}

async function handlePublicStats(env) {
  await retentionCleanup(env);
  const db = env.DB;
  const currentTime = now();
  const day = 24 * 3600;

  const [
    totalVisitorsRow, liveRow, dailyVisitors, weeklyVisitors, monthlyVisitors,
    pageviewsDaily, pageviewsTotal, downloadsDaily, downloadsTotal,
    eventsDaily, eventsTotal, heartbeatTotal, last14Days, byCountry, toolData,
  ] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM visitor_sessions").first(),
    db.prepare("SELECT COUNT(*) AS n FROM visitor_sessions WHERE last_seen_at >= ?")
      .bind(currentTime - 1800).first(),
    uniqueVisitors(db, currentTime - day),
    uniqueVisitors(db, currentTime - 7 * day),
    uniqueVisitors(db, currentTime - 30 * day),
    countEvents(db, "page_view", currentTime - day),
    countEvents(db, "page_view", 0),
    countEvents(db, "download_click", currentTime - day),
    countEvents(db, "download_click", 0),
    countEvents(db, null, currentTime - day),
    countEvents(db, null, 0),
    countEvents(db, "heartbeat", 0),
    dailySeries(db, 14),
    countrySummary(db),
    toolSummary(env),
  ]);

  return json({
    ok: true,
    generatedAt: currentTime,
    visitors: {
      total: totalVisitorsRow ? Number(totalVisitorsRow.n) : 0,
      live30min: liveRow ? Number(liveRow.n) : 0,
      daily: dailyVisitors,
      weekly: weeklyVisitors,
      monthly: monthlyVisitors,
    },
    pageviews: { daily: pageviewsDaily, total: pageviewsTotal },
    downloads: { daily: downloadsDaily, total: downloadsTotal },
    events: { daily: eventsDaily, total: eventsTotal },
    activeSecondsEstimate: heartbeatTotal * 60,
    last14Days,
    byCountry,
    tools: toolData.tools,
    unusedTools: toolData.unusedTools,
    knownToolsConfigured: toolData.knownToolsConfigured,
    notes: [
      "Public aggregate statistics only; no IP addresses or individual visitor history are returned.",
      "Daily, weekly, and monthly visitors are unique visitors in the trailing 24 hours, 7 days, and 30 days.",
      "Downloads count download clicks, not confirmed completed downloads.",
      "Active time is estimated from 60-second visible-tab heartbeats.",
      "Country groups with fewer than 3 visitors are combined as Other.",
      "Counts are approximate because public event endpoints can receive fake or duplicate events.",
    ],
  }, 200, { "Cache-Control": "public, max-age=60, s-maxage=60" });
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

async function handlePublicExport(env) {
  await retentionCleanup(env);
  const [daily, countries, toolData] = await Promise.all([
    dailySeries(env.DB, 180),
    countrySummary(env.DB),
    toolSummary(env),
  ]);

  const lines = [[
    "section", "name", "date_utc", "visitors", "pageviews", "tool_opens",
    "tool_actions", "downloads", "active_seconds_estimate", "events",
  ].join(",")];

  for (const row of daily) {
    lines.push([
      "daily", "", row.day, row.visitors, row.pageviews, row.toolOpens,
      row.toolActions, row.downloads, row.activeSecondsEstimate, row.events,
    ].map(csvCell).join(","));
  }
  for (const row of countries) {
    lines.push(["country", row.country, "", row.visitors, "", "", "", "", "", ""]
      .map(csvCell).join(","));
  }
  for (const row of toolData.tools) {
    lines.push([
      "tool", row.tool, "", row.visitors, row.pageviews, row.opens,
      row.actions, row.downloads, row.activeSecondsEstimate, row.events,
    ].map(csvCell).join(","));
  }
  for (const tool of toolData.unusedTools) {
    lines.push(["unused_tool", tool, "", 0, 0, 0, 0, 0, 0, 0]
      .map(csvCell).join(","));
  }

  return new Response(`${lines.join("\n")}\n`, {
    status: 200,
    headers: securityHeaders({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="advance-microstock-public-analytics.csv"',
      "Cache-Control": "public, max-age=60, s-maxage=60",
    }),
  });
}

export async function handleRequest(request, env) {
  const { pathname } = new URL(request.url);
  const method = request.method.toUpperCase();

  if (
    pathname === "/api/auth" || pathname.startsWith("/api/auth/") ||
    pathname === "/api/admin" || pathname.startsWith("/api/admin/")
  ) {
    return fail(
      410, "gone",
      "This endpoint was removed. The analytics dashboard is public and has no login.",
    );
  }

  if (!env || !env.DB) {
    return fail(503, "not_configured",
      "Database binding DB is not configured in Cloudflare yet.");
  }

  try {
    if (pathname === "/api/events") {
      if (method !== "POST") return fail(405, "method_not_allowed", "Method not allowed.");
      return handleEvents(env, request);
    }
    if (pathname === "/api/public/stats") {
      if (method !== "GET") return fail(405, "method_not_allowed", "Method not allowed.");
      return handlePublicStats(env);
    }
    if (pathname === "/api/public/export.csv") {
      if (method !== "GET") return fail(405, "method_not_allowed", "Method not allowed.");
      return handlePublicExport(env);
    }
    return fail(404, "not_found", "Not found.");
  } catch (err) {
    console.error("public analytics api error", err && err.message);
    return fail(500, "server_error", "Something went wrong. Try again.");
  }
}

export async function onRequest(context) {
  return handleRequest(context.request, context.env);
}
