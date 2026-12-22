-- Advance Microstock Admin Panel — schema v1 (2026-12-22)
-- Apply once to the D1 database `advance-microstock-admin`
-- (Cloudflare dashboard > D1 > advance-microstock-admin > Console, paste & run,
--  or: wrangler d1 execute advance-microstock-admin --remote --file=migrations/0001_admin.sql)
--
-- daily_stats / tool_usage are intentionally NOT tables: they are computed by
-- GROUP BY queries over analytics_events (see README-ADMIN.md). Fewer tables =
-- no summary rows to keep in sync, and D1 free limits are ample for this site.

CREATE TABLE IF NOT EXISTS admin_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,        -- base64 PBKDF2-HMAC-SHA-256 derived key
  password_salt TEXT NOT NULL,        -- base64 random salt
  password_iterations INTEGER NOT NULL,
  recovery_email TEXT,                -- reserved for future email recovery
  created_at INTEGER NOT NULL,        -- unix seconds
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,        -- SHA-256 hex of the cookie token (raw token never stored)
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  country TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions (expires_at);

CREATE TABLE IF NOT EXISTS visitor_sessions (
  visitor_id TEXT PRIMARY KEY,        -- random first-party ID (cookie), not derived from IP
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  country TEXT,
  ip_encrypted TEXT,                  -- AES-GCM ciphertext (base64), admin-only; NULL if no key / after retention
  ip_updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_visitor_last_seen ON visitor_sessions (last_seen_at);

CREATE TABLE IF NOT EXISTS analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,           -- page_view | tool_open | tool_action | download_click | heartbeat | session_end
  tool TEXT,
  path TEXT,
  country TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_created ON analytics_events (created_at);
CREATE INDEX IF NOT EXISTS idx_events_tool ON analytics_events (tool, event_type);
CREATE INDEX IF NOT EXISTS idx_events_visitor ON analytics_events (visitor_id, created_at);

CREATE TABLE IF NOT EXISTS recovery_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash TEXT NOT NULL UNIQUE,     -- SHA-256 hex of normalized code; plaintext shown once only
  created_at INTEGER NOT NULL,
  used_at INTEGER                     -- NULL = unused; single-use enforced by setting used_at
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  ip_hash TEXT,                       -- salted SHA-256 of IP, raw IP never stored here
  success INTEGER NOT NULL,           -- 1 / 0
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_user ON login_attempts (username, created_at);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts (ip_hash, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at);
