/* ============================================================
   AQURAM — SQLite persistence (Node built-in node:sqlite)
   Single-file, ACID database: survives restarts, supports
   atomic transactions for multi-scanner verification.
   ============================================================ */
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export function nowIso() {
  return new Date().toISOString();
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  admin_id   INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pdf_uploads (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  filename   TEXT NOT NULL,
  admin_id   INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  page_count INTEGER NOT NULL DEFAULT 0,
  pages_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS extraction_profiles (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  is_default INTEGER NOT NULL DEFAULT 0,
  rules_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id         INTEGER NOT NULL REFERENCES events(id),
  source_upload_id INTEGER REFERENCES pdf_uploads(id) ON DELETE SET NULL,
  ticket_number    TEXT NOT NULL DEFAULT '',
  ticket_id        TEXT NOT NULL DEFAULT '',
  qr_payload       TEXT NOT NULL DEFAULT '',
  category         TEXT NOT NULL DEFAULT '',
  holder_name      TEXT NOT NULL DEFAULT '',
  registered_at    TEXT NOT NULL,
  scan_status      TEXT NOT NULL DEFAULT 'unscanned',
  first_scan_at    TEXT,
  last_scan_at     TEXT
);

CREATE INDEX IF NOT EXISTS idx_tickets_event   ON tickets(event_id);
CREATE INDEX IF NOT EXISTS idx_tickets_payload ON tickets(qr_payload);
CREATE INDEX IF NOT EXISTS idx_tickets_tid     ON tickets(ticket_id);
CREATE INDEX IF NOT EXISTS idx_tickets_tnum    ON tickets(ticket_number);

CREATE TABLE IF NOT EXISTS event_scan_counters (
  event_id INTEGER PRIMARY KEY REFERENCES events(id),
  next_seq INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS scans (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  seq            INTEGER NOT NULL,
  event_id       INTEGER NOT NULL REFERENCES events(id),
  ticket_ref     INTEGER REFERENCES tickets(id) ON DELETE SET NULL,
  result         TEXT NOT NULL,
  reason         TEXT NOT NULL DEFAULT '',
  ticket_number  TEXT NOT NULL DEFAULT '',
  ticket_id_value TEXT NOT NULL DEFAULT '',
  qr_payload     TEXT NOT NULL DEFAULT '',
  station        TEXT NOT NULL DEFAULT '',
  scanned_at     TEXT NOT NULL,
  UNIQUE (event_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_scans_event ON scans(event_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_scans_result ON scans(event_id, result);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id   INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  ip         TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export const DEFAULT_PROFILE = {
  defaultEvent: "",
  blockGapPx: 0,
  payloadFormat: "AQURAM|{number}|{id}",
  blockSplitPattern: "",
  fieldRules: [
    { field: "event_name", pattern: "(?:event|show|conference|festival)\\s*[:\\-]\\s*(.+)", flags: "i" },
    { field: "ticket_number", pattern: "(?:ticket\\s*(?:no|number|#)\\.?)\\s*[:\\-]?\\s*([A-Za-z0-9\\-/]+)", flags: "i" },
    { field: "ticket_number", pattern: "\\b(?:no|number)\\.?\\s*[:#]\\s*([A-Za-z0-9\\-/]{3,})", flags: "i" },
    { field: "ticket_id", pattern: "(?:ticket\\s*id|id\\s*(?:no|number)|uuid|reference|ref)\\s*[:\\-]?\\s*([A-Za-z0-9\\-]{6,})", flags: "i" },
    { field: "ticket_id", pattern: "\\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\b", flags: "i" },
    { field: "holder_name", pattern: "(?:name|attendee|guest|holder|customer)\\s*[:\\-]\\s*(.+)", flags: "i" },
    { field: "category", pattern: "(?:category|ticket\\s*type|tier|class|pass)\\s*[:\\-]\\s*(.+)", flags: "i" }
  ]
};

export function openDatabase(dbPath) {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  try { db.exec("PRAGMA journal_mode = WAL;"); } catch { /* memory db */ }
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  seedDefaultProfile(db);
  return db;
}

function seedDefaultProfile(db) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM extraction_profiles").get();
  if (Number(row.n) === 0) {
    db.prepare(
      "INSERT INTO extraction_profiles (name, is_default, rules_json, updated_at) VALUES (?, 1, ?, ?)"
    ).run("Default rules", JSON.stringify(DEFAULT_PROFILE), nowIso());
  }
}

/* ---------------- settings ---------------- */

export function getSetting(db, key) {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row ? row.value : null;
}

export function setSetting(db, key, value) {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(key, String(value));
}

/* ---------------- transactions ---------------- */

let txDepth = 0;

/**
 * Run fn inside an IMMEDIATE transaction (writers are serialized —
 * this is what makes concurrent scan verification atomic).
 * Synchronous by design: node:sqlite is synchronous.
 */
export function withTransaction(db, fn) {
  if (txDepth > 0) return fn(); // already inside a transaction
  db.exec("BEGIN IMMEDIATE");
  txDepth++;
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch { /* already rolled back */ }
    throw err;
  } finally {
    txDepth--;
  }
}
