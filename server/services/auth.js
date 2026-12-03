/* ============================================================
   AQURAM — administrator authentication
   scrypt password hashing + DB-backed session tokens.
   Secrets stay server-side; the frontend only ever sees the
   session cookie and its own username.
   ============================================================ */
import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { nowIso } from "../db.js";

export function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(String(password), salt, 64).toString("hex");
  return `s2:${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [version, salt, hash] = String(stored || "").split(":");
  if (version !== "s2" || !salt || !hash) return false;
  let computed;
  try {
    computed = scryptSync(String(password), salt, 64);
  } catch {
    return false;
  }
  const expected = Buffer.from(hash, "hex");
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

/**
 * Ensure at least one admin exists. Password comes from
 * AQURAM_ADMIN_PASSWORD; otherwise a strong one is generated
 * and printed ONCE to the server console.
 */
export function ensureAdmin(db) {
  const row = db.prepare("SELECT id, username, password_hash FROM admins LIMIT 1").get();
  if (row) return { id: row.id, username: row.username, created: false };

  const username = config.adminUser || "admin";
  let password = config.adminPassword;
  let generated = false;
  if (!password) {
    password = randomBytes(9).toString("base64url");
    generated = true;
  }
  db.prepare(
    "INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)"
  ).run(username, hashPassword(password), nowIso());

  if (generated) {
    console.log("");
    console.log("  ┌──────────────────────────────────────────────────────┐");
    console.log("  │  AQURAM admin account created                        │");
    console.log("  │  Username: " + username.padEnd(43) + "│");
    console.log("  │  Password: " + password.padEnd(43) + "│");
    console.log("  │  Set AQURAM_ADMIN_PASSWORD in .env to choose it.     │");
    console.log("  └──────────────────────────────────────────────────────┘");
    console.log("");
  }
  return { id: Number(1), username, created: generated };
}

export function createSession(db, adminId) {
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const expires = new Date(now.getTime() + config.sessionTtlDays * 24 * 3600 * 1000);
  db.prepare(
    "INSERT INTO sessions (token, admin_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).run(token, adminId, now.toISOString(), expires.toISOString());
  return { token, expiresAt: expires.toISOString() };
}

export function getSessionAdmin(db, token) {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT a.id, a.username, s.expires_at
         FROM sessions s JOIN admins a ON a.id = s.admin_id
        WHERE s.token = ?`
    )
    .get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
    return null;
  }
  return { id: Number(row.id), username: row.username };
}

export function destroySession(db, token) {
  if (token) db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
}

/* ---------------- audit trail ---------------- */

export function audit(db, action, detail = "", adminId = null, ip = "") {
  try {
    db.prepare(
      "INSERT INTO audit_log (admin_id, action, detail, ip, created_at) VALUES (?, ?, ?, ?, ?)"
    ).run(adminId, action, String(detail).slice(0, 2000), String(ip).slice(0, 60), nowIso());
  } catch {
    /* auditing must never break the main flow */
  }
}
