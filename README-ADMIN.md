# Advance Microstock Admin Panel — setup guide

Built 2026-12-22 from the approved plan (`admin-panel-plan.md`).
Everything runs on the existing Cloudflare Pages site
`advancemicrostock.pages.dev` — same URL, new `/admin/` page, server-side
API under `/api/*`. The public homepage, tool catalogue, ZIP downloads,
GitHub Pages site and the catalogue workflow are untouched by these files.

## Files in this package

| File | Goes to repo as | Purpose |
|---|---|---|
| `functions/api/[[path]].js` | same path | Whole server-side API (auth, analytics, reports) |
| `admin/index.html` | same path | Admin UI at `/admin/` (no external CDN) |
| `analytics.js` | same path (repo root) | Tracker script for homepage/tool pages |
| `_routes.json` | same path (repo root) | Only `/api/*` runs the Worker; static site stays free/unlimited |
| `migrations/0001_admin.sql` | same path | D1 schema v1 |
| `test/mock-test.mjs` | optional, keep out of repo or in `test/` | Local test (not deployed) |

Notes on the existing build command: it deletes the two oversized files and
generates `_redirects` at build time. This package deliberately contains
**no `_redirects`** and does not change the build command. `_routes.json`
only controls which paths invoke Pages Functions; it does not affect
redirects or static serving.

`daily_stats` / `tool_usage` are **not tables** — they are `GROUP BY`
queries over `analytics_events`. One less thing to keep in sync, and D1
free limits (5M rows read/day) are far above this site's traffic.

## Setup order (do not skip steps)

### 1. Branch first
Create branch `feature/admin-panel` in GitHub, add these files there.
Never push admin code straight to `main`. Cloudflare will build a
**preview deployment** for the branch; test everything there first.

### 2. Create the D1 database
Cloudflare dashboard → Workers & Pages → D1 SQL Database → Create database
→ name: `advance-microstock-admin`.

Then open the database → Console → paste the whole of
`migrations/0001_admin.sql` → Execute.
(Or with wrangler: `wrangler d1 execute advance-microstock-admin --remote --file=migrations/0001_admin.sql`)

### 3. Bind D1 to the Pages project
Cloudflare dashboard → Workers & Pages → `advancemicrostock` → Settings →
Bindings → Add → D1 database:
- Variable name: `DB`
- Database: `advance-microstock-admin`

Add it for **both Production and Preview**, then redeploy the preview.

### 4. Secrets — Md sets these himself in Cloudflare, never in chat
Settings → Variables and Secrets → Add, choose **Secret** (Encrypt) for each.
Set for both Production and Preview (preview first if testing there; use a
*different* bootstrap password/token on preview if you like — but the same
D1 database is shared, so setup can only be run once total. Decide: run
setup on preview to test, that creates the real admin account.)

| Name | Value |
|---|---|
| `ADMIN_BOOTSTRAP_USERNAME` | the admin username Md wants (plain variable is fine) |
| `ADMIN_BOOTSTRAP_PASSWORD` | **Secret.** New strong password, at least 10 chars. Never reuse any password ever typed in a chat. |
| `ADMIN_SETUP_TOKEN` | **Secret.** Long random string (see below) |
| `SESSION_HMAC_KEY` | **Secret.** Long random string |
| `IP_ENCRYPTION_KEY` | **Secret.** Long random string. Without it, visitor IPs are simply not stored. |
| `TURNSTILE_SECRET_KEY` | **Secret, optional.** Only if Turnstile is set up (step 7) |
| `KNOWN_TOOLS` | Optional plain variable, comma-separated tool slugs, e.g. `pro-metadata,all-in-one,video,master-prompt` — used to list unused tools |

Generate random values on Md's own PC (PowerShell):
`[Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))`
or any password manager's generator, 32+ characters. Md types/pastes them
directly into Cloudflare. Muse never sees them.

### 5. Run one-time setup
Open `https://<preview-url>/admin/` → "Run one-time setup" → paste the
`ADMIN_SETUP_TOKEN` value → Create admin account.
The page shows **10 backup recovery codes once** — Md saves them offline
(paper / password manager). Only their hashes are stored.

### 6. Delete bootstrap secrets
Immediately after setup, delete `ADMIN_BOOTSTRAP_PASSWORD` and
`ADMIN_SETUP_TOKEN` in Cloudflare (both environments) and redeploy.
Setup is closed forever once the admin exists, but there is no reason to
keep a live password sitting in settings.
Keep `SESSION_HMAC_KEY` and `IP_ENCRYPTION_KEY` — changing
`IP_ENCRYPTION_KEY` later makes previously stored IPs undecryptable
(they auto-delete after 7 days anyway).

### 7. Turnstile (optional, recommended)
Cloudflare dashboard → Turnstile → Add site (`advancemicrostock.pages.dev`)
→ copy the **secret key** into `TURNSTILE_SECRET_KEY` and redeploy.
The API verifies the token on login only when this secret exists.
Note: the admin UI does not yet render the Turnstile widget — add the
widget + `turnstileToken` field before enabling the secret, or login will
be rejected. (Login is already protected by rate limiting + backoff.)

### 8. Add the tracker to site pages (separate, later change)
Homepage: `<script src="/analytics.js" defer></script>`
Each tool page: `<script src="/analytics.js" data-tool="pro-metadata" defer></script>`
(use each tool's slug; match `KNOWN_TOOLS`).
Tool pages can also call `window.amsTrack("tool_action")` after a real
action (e.g. metadata generated). The tracker sends only event type, tool
slug and page path — never prompts, file names, keys or user content.
Do this only after login/analytics are verified on preview, per the plan.

### 9. Test checklist (5 production conditions + basics)
On the preview deployment, then again after merging to `main`:
1. `/api/admin/summary` and `/api/admin/visitors` without login → 401.
2. View page source / browser devtools: no password, token or API key anywhere.
3. Use one backup code to reset the password → works once; same code again → refused.
4. Visitor IP visible only after admin login; raw IP never in the database (encrypted).
5. Homepage, 4-tool catalogue, all 4 ZIP downloads, GitHub Pages site and
   catalogue workflow still work exactly as before.
Plus: wrong password 5× → temporary lockout message; change password →
other sessions logged out; CSV export downloads; admin page usable on phone.
**Login speed/CPU check:** Workers Free allows ~10 ms CPU/request.
Password hashing is PBKDF2-HMAC-SHA-256 with **100,000 iterations**
(OWASP recommends 600k; that is not realistic on the free CPU budget).
100k via async WebCrypto is Cloudflare's own documented example value, and
the iteration count is stored per-admin so it can be raised later (e.g. on
a paid plan) without breaking the existing password. Verify on preview
that login succeeds reliably; if Cloudflare returns CPU-limit errors,
lower `PBKDF2_ITERATIONS` in `functions/api/[[path]].js` and re-run setup
on a fresh database — do not weaken anything else.

### 10. Merge to production
Only with Md's explicit permission after preview tests pass: merge
`feature/admin-panel` → `main`. Cloudflare auto-deploys. Re-run the
checklist on `advancemicrostock.pages.dev`.

## How security works here
- Password: PBKDF2-HMAC-SHA-256, 100k iterations, random 16-byte salt,
  stored only as hash in D1. Never in GitHub, chat, or browser.
- Session: random 32-byte token in a `Secure; HttpOnly; SameSite=Strict`
  cookie; only its SHA-256 hash is stored server-side. 7-day expiry.
- CSRF: cookie-authenticated POSTs require the `X-AMS-Admin: 1` header,
  which cross-site forms cannot set; the API grants no CORS.
- Rate limit: after 5 failed logins/recovery attempts in 15 minutes
  (per username or per IP), exponential backoff up to 30 minutes.
  Trade-off: an attacker who keeps failing can keep the username locked
  in windows — the backup-code path is throttled the same way, so keep
  codes safe and use the emergency procedure below if ever locked out.
- Backup codes: 10 single-use codes, hashes only, regenerating kills old ones.
- Email recovery: **disabled on purpose** — `pages.dev` cannot send mail
  and Resend free needs a verified own domain. The endpoint returns a
  clear 501; there is no fake button. Enable only with a real domain.
- Emergency recovery (password + all codes lost): in Cloudflare D1 console
  run `DELETE FROM admin_settings; DELETE FROM recovery_codes; DELETE FROM admin_sessions;`
  then set fresh bootstrap secrets and run setup again. Analytics data is
  kept. Only someone with Md's Cloudflare login can do this.
- All SQL uses prepared statements. API errors are generic JSON; internals
  are never returned. Admin responses send `Cache-Control: no-store`.

## Privacy / retention
- Visitor ID is a random first-party cookie, not derived from IP.
- Country comes from Cloudflare (`CF-IPCountry` / `request.cf`).
- IP is stored AES-GCM-encrypted, visible to admin only, **auto-deleted
  after 7 days** (opportunistic cleanup on dashboard summary load).
- Raw events kept 180 days, login attempts 30 days.
- CSV export contains no IPs.
- The site privacy policy should disclose visitor/country/IP analytics
  before the tracker goes on public pages.

## Free-plan limits to watch
- Workers/Pages Functions: 100,000 requests/day — only `/api/*` counts
  (thanks to `_routes.json`); static pages/tools/ZIPs are unlimited.
  Heartbeats are 1/min per active tool tab, so ~1,600 visitors with a
  tool open for a full hour ≈ 100k requests. Fine at current scale;
  monitor in Cloudflare dashboard.
- D1 free: 5M rows read/day, 100k rows written/day, 5 GB storage.
  Each event is 2 row writes; far above current traffic.
- If a limit is hit, the public site keeps working; only admin/analytics
  pause until the daily reset (midnight UTC / 06:00 Dhaka). No bill on free.

## Local test
`node test/mock-test.mjs` — runs the real API code against real SQLite
behind a D1-shaped shim: setup, login, lockout, events, reports, IP
encryption, recovery single-use, regenerate, CSV, audit, logout-all.
34 checks. This proves logic/SQL locally; it does **not** replace the
Cloudflare preview test (CPU limit, bindings, cookies on pages.dev).
