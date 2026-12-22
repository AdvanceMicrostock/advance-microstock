# Advance Microstock Analytics — public dashboard setup

Updated 2026-12-22 after Md changed the design.

The dashboard is **public and read-only**. There is no login, password,
setup token, recovery code, session, or secret to configure. Anyone who
opens the dashboard can see aggregate visitor, tool, country, and download
statistics. That is intentional.

It runs on the existing Cloudflare Pages site:

- Dashboard: `/admin/` (the settings-gear triple-tap shortcut can still open it)
- Statistics API: `GET /api/public/stats`
- Aggregate CSV: `GET /api/public/export.csv`
- Event ingest: `POST /api/events`
- Removed private routes: `/api/auth/*` and `/api/admin/*` return `410 Gone`

The public homepage, tool catalogue, ZIP downloads, GitHub Pages site, and
catalogue workflow are not changed by these files. Work stays on the
`feature/admin-panel` branch and is merged to `main` only with Md's explicit
permission after preview testing.

## Files

| File | Purpose |
|---|---|
| `functions/api/[[path]].js` | Public event ingest + aggregate stats/CSV API |
| `admin/index.html` | Public read-only dashboard UI, no CDN |
| `analytics.js` | Tracker for homepage/tool pages |
| `_routes.json` | Only `/api/*` invokes Pages Functions |
| `migrations/0001_admin.sql` | Historical first schema; do not use alone for the public design |
| `migrations/0002_public_dashboard.sql` | Removes auth tables and stored-IP columns from an existing 0001 database |
| `test/mock-test.mjs` | Local mock test; not deployed |

The existing Cloudflare build command deletes two oversized files and
generates `_redirects`. This package contains no `_redirects` and does not
change that build command.

## Privacy design

- Raw IP addresses are **never stored or returned**.
- Country comes only from Cloudflare's `CF-IPCountry` header /
  `request.cf.country`.
- A random first-party visitor cookie (`ams_vid`) is used only to count
  unique visitors. Visitor IDs and individual visitor histories are never
  returned by the API, dashboard, or CSV.
- Country groups with fewer than 3 visitors are combined as `Other`.
- Events store only event type, sanitized tool slug, sanitized page path
  without query string, country, visitor cookie ID, and timestamp.
- Prompts, file names, API keys, uploaded content, and other user content
  are never sent by `analytics.js` or stored by the API.
- Event records are retained for 180 days. Inactive visitor records are
  retained for 365 days. Cleanup runs opportunistically during stats/CSV
  requests, so totals describe the retained data.

## Setup: existing D1 database

Use this path for the already-created `advance-microstock-admin` database
that ran `0001_admin.sql`.

1. Keep working on branch `feature/admin-panel`; do not merge yet.
2. In Cloudflare, open **Workers & Pages → D1 SQL Database →
   advance-microstock-admin → Console**.
3. Paste and run `migrations/0002_public_dashboard.sql` **once**.
   - It drops `admin_settings`, `admin_sessions`, `recovery_codes`,
     `login_attempts`, and `audit_logs` if they exist.
   - It drops `visitor_sessions.ip_encrypted` and
     `visitor_sessions.ip_updated_at`.
   - Do not run it again: SQLite/D1 has no `DROP COLUMN IF EXISTS`, so a
     second run will fail on the already-removed IP columns.
4. Confirm the Pages project binding exists for Preview and Production:
   - Variable name: `DB`
   - Database: `advance-microstock-admin`
5. Optional plain variable for unused-tool reporting:
   - `KNOWN_TOOLS=pro-metadata,all-in-one,video,master-prompt`
   - This is not a secret.
6. Delete any previously created admin/bootstrap/session/IP secrets if they
   exist. The public code does not read them.
7. Redeploy the preview branch and test it before asking Md about merging.

## Setup: fresh D1 database

For a brand-new database, do **not** run 0001 followed by guesswork, and do
not run 0002 by itself. Create only the two public-analytics tables:

```sql
CREATE TABLE visitor_sessions (
  visitor_id TEXT PRIMARY KEY,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  country TEXT
);
CREATE INDEX idx_visitor_last_seen
  ON visitor_sessions (last_seen_at);

CREATE TABLE analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  tool TEXT,
  path TEXT,
  country TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_events_created
  ON analytics_events (created_at);
CREATE INDEX idx_events_tool
  ON analytics_events (tool, event_type);
CREATE INDEX idx_events_visitor
  ON analytics_events (visitor_id, created_at);
```

Then bind it to the Pages project as `DB` for Preview and Production.
No secrets are needed.

## Tracker installation

Homepage:

```html
<script src="/analytics.js" defer></script>
```

Tool page:

```html
<script src="/analytics.js" data-tool="pro-metadata" defer></script>
```

Use a stable slug for each tool and include the same slugs in
`KNOWN_TOOLS`. Tool pages may call `window.amsTrack("tool_action")` after a
meaningful action, such as generating metadata. The tracker sends only the
event type, tool slug, and page path.

Accepted event names:

- `page_view`
- `tool_open` or `workspace_open`
- `tool_action`
- `download_click`
- `heartbeat` or `tool_heartbeat`
- `session_end`

Aliases are normalized before storage (`workspace_open` → `tool_open`,
`tool_heartbeat` → `heartbeat`).

## What the numbers mean

- **Live visitors:** visitor records seen in the last 30 minutes.
- **Daily / weekly / monthly visitors:** unique visitors in the trailing
  24 hours / 7 days / 30 days.
- **Total visitors:** retained visitor records, subject to the 365-day
  inactive-record cleanup.
- **Downloads:** download-link clicks, not confirmed completed downloads.
- **Active time:** estimate from one heartbeat per visible minute.
- **Unused tools:** `KNOWN_TOOLS` entries with no recorded opens, actions,
  or download clicks in retained events.
- **Country:** Cloudflare country code; groups under 3 visitors are shown
  as `Other`.

Counts are approximate. Because `/api/events` is public, anyone can send
fake or duplicate events. The API validates event names, sanitizes tool/path
values, limits payload size, and rate-limits each visitor cookie to 120
events per minute, but a determined person can rotate cookies. Treat the
dashboard as a useful trend view, not billing-grade or security-grade data.

## Preview test checklist

On the preview deployment:

1. Homepage loads; catalogue and ZIP download links still work.
2. Settings gear: 1–2 taps do nothing, exactly 3 taps in the 1.6-second
   window opens `/admin/`, and 4 taps does not.
3. `/admin/` opens directly with no login/setup/recovery form.
4. Dashboard cards, 14-day table, country table, tool table, unused tools,
   and CSV button render on desktop and mobile.
5. `GET /api/public/stats` returns aggregate JSON and
   `Cache-Control: public, max-age=60, s-maxage=60`.
6. Stats, dashboard, and CSV contain no IP address, visitor ID, or
   individual visitor history.
7. A country with 1–2 visitors appears only inside `Other`.
8. `GET /api/admin/summary` and `POST /api/auth/login` return `410 Gone`.
9. Posting a valid event returns `202`; an unknown event returns `400`.
10. GitHub Pages and the catalogue workflow remain unchanged.

Only after these pass and Md explicitly approves should
`feature/admin-panel` be merged into `main`. After production deployment,
repeat the checklist on `advancemicrostock.pages.dev`.

## Local test

From `admin-panel-build/`:

```bash
node --check 'functions/api/[[path]].js'
node --check analytics.js
node --check test/mock-test.mjs
node test/mock-test.mjs
```

The mock test applies 0001 then 0002 to in-memory SQLite, verifies the auth
tables/IP columns are gone, and exercises public events, aggregate stats,
country grouping, CSV, removed routes, validation, rate limiting, and
retention cleanup. It does not prove the real Cloudflare D1 binding,
preview deployment, browser rendering, or production behaviour.
