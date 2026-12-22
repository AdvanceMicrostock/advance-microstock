-- Advance Microstock Public Analytics Dashboard — schema v2 (2026-12-22)
--
-- Md changed the design: the dashboard is public and read-only, with no
-- login/password/secret/recovery system. This migration removes the former
-- auth tables and the stored-IP columns from a database created by
-- 0001_admin.sql, while keeping aggregate analytics data.
--
-- IMPORTANT: run this ONCE, only on a database that already ran
-- 0001_admin.sql. SQLite/D1 does not support DROP COLUMN IF EXISTS, so
-- running it a second time (or on a fresh database without ip_encrypted)
-- will fail at the ALTER TABLE statements. See README-ADMIN.md for the
-- fresh-install schema instead.

DROP TABLE IF EXISTS admin_settings;
DROP TABLE IF EXISTS admin_sessions;
DROP TABLE IF EXISTS recovery_codes;
DROP TABLE IF EXISTS login_attempts;
DROP TABLE IF EXISTS audit_logs;

-- Remove stored IP data entirely. The public API never reads or stores
-- raw IP addresses; country is the only location field retained.
ALTER TABLE visitor_sessions DROP COLUMN ip_encrypted;
ALTER TABLE visitor_sessions DROP COLUMN ip_updated_at;

-- Kept tables:
--   visitor_sessions(visitor_id, first_seen_at, last_seen_at, country)
--   analytics_events(id, visitor_id, event_type, tool, path, country, created_at)
-- Visitor IDs are random first-party cookie IDs used only for unique
-- counting; they are never returned by the public API.
