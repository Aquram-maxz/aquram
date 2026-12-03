/* ============================================================
   AQURAM — PDF upload, extraction review & registration routes
   ============================================================ */
import { Router } from "express";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { nowIso, withTransaction } from "../db.js";
import { audit } from "../services/auth.js";
import { extractPdfPages } from "../services/pdf-extract.js";
import { extractTickets } from "../services/auto-extract.js";

const ALLOWED_FIELDS = new Set([
  "event_name",
  "ticket_number",
  "ticket_id",
  "category",
  "holder_name"
]);

function defaultProfile(db) {
  const row = db
    .prepare("SELECT * FROM extraction_profiles WHERE is_default = 1 ORDER BY id LIMIT 1")
    .get();
  const any = row || db.prepare("SELECT * FROM extraction_profiles ORDER BY id LIMIT 1").get();
  return any;
}

function parseProfile(row) {
  if (!row) return null;
  let rules = {};
  try {
    rules = JSON.parse(row.rules_json);
  } catch {
    rules = {};
  }
  return { id: Number(row.id), name: row.name, isDefault: !!row.is_default, rules };
}

function validateRules(rules) {
  if (!rules || typeof rules !== "object") return "rules must be an object";
  if (rules.fieldRules !== undefined) {
    if (!Array.isArray(rules.fieldRules)) return "fieldRules must be an array";
    for (const r of rules.fieldRules) {
      if (!r || typeof r.pattern !== "string" || !r.pattern) return "every field rule needs a pattern";
      if (!ALLOWED_FIELDS.has(r.field)) return `unknown field "${r.field}"`;
      try {
        new RegExp(r.pattern, r.flags || "i");
      } catch (e) {
        return `invalid pattern "${r.pattern}": ${e.message}`;
      }
    }
  }
  if (rules.blockGapPx !== undefined && rules.blockGapPx !== null) {
    const n = Number(rules.blockGapPx);
    if (!Number.isFinite(n) || n < 0) return "blockGapPx must be a positive number";
  }
  if (rules.payloadFormat !== undefined && typeof rules.payloadFormat !== "string") {
    return "payloadFormat must be a string";
  }
  return null;
}

function uploadSummary(row, countFn) {
  let blob = {};
  try {
    blob = JSON.parse(row.pages_json);
  } catch {
    /* corrupted blob — surface empty */
  }
  const registered = countFn(Number(row.id));
  return {
    id: Number(row.id),
    filename: row.filename,
    pageCount: Number(row.page_count),
    createdAt: row.created_at,
    stats: blob.stats || null,
    ticketCount: (blob.tickets || []).length,
    registeredCount: registered
  };
}

function readUploadBlob(row) {
  try {
    const blob = JSON.parse(row.pages_json);
    return { pages: blob.pages || [], tickets: blob.tickets || [], stats: blob.stats || {}, unmatchedQrs: blob.unmatchedQrs || [], rules: blob.rules || {} };
  } catch {
    return { pages: [], tickets: [], stats: {}, unmatchedQrs: [], rules: {} };
  }
}

export default function uploadRoutes(db) {
  const router = Router();

  const countRegistered = (uploadId) => {
    try {
      const r = db
        .prepare("SELECT COUNT(*) AS n FROM tickets WHERE source_upload_id = ?")
        .get(uploadId);
      return Number(r.n);
    } catch {
      return 0;
    }
  };
  const summary = (row) => uploadSummary(row, countRegistered);

  /* ---------------- profiles (extraction rules) ---------------- */

  router.get("/profiles", (req, res) => {
    const rows = db.prepare("SELECT * FROM extraction_profiles ORDER BY is_default DESC, id").all();
    res.json({ profiles: rows.map(parseProfile) });
  });

  router.post("/profiles", (req, res) => {
    const { name, rules, makeDefault } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: "Profile name is required" });
    const err = validateRules(rules);
    if (err) return res.status(400).json({ error: err });

    const json = JSON.stringify({
      defaultEvent: rules.defaultEvent || "",
      blockGapPx: Number.isFinite(Number(rules.blockGapPx)) ? Number(rules.blockGapPx) : 0,
      payloadFormat: rules.payloadFormat || "AQURAM|{number}|{id}",
      fieldRules: rules.fieldRules || []
    });

    withTransaction(db, () => {
      if (makeDefault) db.prepare("UPDATE extraction_profiles SET is_default = 0").run();
      db.prepare(
        "INSERT INTO extraction_profiles (name, is_default, rules_json, updated_at) VALUES (?, ?, ?, ?)"
      ).run(String(name).trim(), makeDefault ? 1 : 0, json, nowIso());
    });
    audit(db, "profile_save", `name=${name} default=${!!makeDefault}`, req.admin.id, req.ip);
    const rows = db.prepare("SELECT * FROM extraction_profiles ORDER BY is_default DESC, id").all();
    res.status(201).json({ profiles: rows.map(parseProfile) });
  });

  router.put("/profiles/:id", (req, res) => {
    const id = Number(req.params.id);
    const row = db.prepare("SELECT * FROM extraction_profiles WHERE id = ?").get(id);
    if (!row) return res.status(404).json({ error: "Profile not found" });
    const { name, rules, makeDefault } = req.body || {};
    const err = validateRules(rules);
    if (err) return res.status(400).json({ error: err });

    const json = JSON.stringify({
      defaultEvent: rules.defaultEvent ?? JSON.parse(row.rules_json || "{}").defaultEvent ?? "",
      blockGapPx: Number.isFinite(Number(rules.blockGapPx)) ? Number(rules.blockGapPx) : 0,
      payloadFormat: rules.payloadFormat || "AQURAM|{number}|{id}",
      fieldRules: rules.fieldRules || []
    });

    withTransaction(db, () => {
      if (makeDefault) db.prepare("UPDATE extraction_profiles SET is_default = 0").run();
      db.prepare(
        "UPDATE extraction_profiles SET name = ?, rules_json = ?, is_default = ?, updated_at = ? WHERE id = ?"
      ).run(name ? String(name).trim() : row.name, json, makeDefault ? 1 : row.is_default, nowIso(), id);
    });
    audit(db, "profile_save", `id=${id}`, req.admin.id, req.ip);
    const rows = db.prepare("SELECT * FROM extraction_profiles ORDER BY is_default DESC, id").all();
    res.json({ profiles: rows.map(parseProfile) });
  });

  router.delete("/profiles/:id", (req, res) => {
    const id = Number(req.params.id);
    const row = db.prepare("SELECT * FROM extraction_profiles WHERE id = ?").get(id);
    if (!row) return res.status(404).json({ error: "Profile not found" });
    const count = db.prepare("SELECT COUNT(*) AS n FROM extraction_profiles").get();
    if (Number(count.n) <= 1) return res.status(400).json({ error: "Cannot delete the last profile" });
    db.prepare("DELETE FROM extraction_profiles WHERE id = ?").run(id);
    if (row.is_default) {
      const next = db.prepare("SELECT id FROM extraction_profiles ORDER BY id LIMIT 1").get();
      if (next) db.prepare("UPDATE extraction_profiles SET is_default = 1 WHERE id = ?").run(next.id);
    }
    audit(db, "profile_delete", `id=${id}`, req.admin.id, req.ip);
    res.json({ ok: true });
  });

  /* ---------------- upload + extract ---------------- */

  router.post(
    "/uploads",
    express.raw({ type: ["application/pdf", "application/octet-stream"], limit: config.maxPdfBytes }),
    async (req, res, next) => {
      try {
        const buf = req.body;
        if (!Buffer.isBuffer(buf) || buf.length === 0) {
          return res.status(400).json({ error: "No PDF received (send the file as the raw request body)" });
        }
        if (!buf.subarray(0, 1024).includes("%PDF-")) {
          return res.status(400).json({ error: "The uploaded file is not a PDF" });
        }

        const profileId = req.query.profileId ? Number(req.query.profileId) : null;
        const profile = profileId
          ? parseProfile(db.prepare("SELECT * FROM extraction_profiles WHERE id = ?").get(profileId))
          : parseProfile(defaultProfile(db));
        const rules = profile?.rules || {};

        const extraction = await extractPdfPages(buf, { maxPages: config.maxPdfPages });
        const result = extractTickets(extraction, rules);

        const filename = String(req.headers["x-filename"] || "tickets.pdf")
          .replace(/[^\w.\- ]+/g, "_")
          .slice(0, 120);

        /* persist the raw file for later re-extraction */
        fs.mkdirSync(config.dataDir, { recursive: true });
        const storedName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`;
        fs.writeFileSync(path.join(config.dataDir, storedName), buf);

        const blob = JSON.stringify({
          pages: extraction.pages,
          pageCount: extraction.pageCount,
          tickets: result.tickets,
          stats: result.stats,
          unmatchedQrs: result.unmatchedQrs,
          rules,
          storedFile: storedName
        });

        const info = db
          .prepare(
            "INSERT INTO pdf_uploads (filename, admin_id, page_count, pages_json, created_at) VALUES (?, ?, ?, ?, ?)"
          )
          .run(filename, req.admin.id, extraction.pageCount, blob, nowIso());

        const uploadId = Number(info.lastInsertRowid);
        audit(db, "pdf_upload", `id=${uploadId} file=${filename} pages=${extraction.pageCount} tickets=${result.tickets.length}`, req.admin.id, req.ip);

        res.status(201).json({
          id: uploadId,
          filename,
          pageCount: extraction.pageCount,
          tickets: result.tickets,
          stats: result.stats,
          unmatchedQrs: result.unmatchedQrs,
          rules,
          profile: profile ? { id: profile.id, name: profile.name } : null
        });
      } catch (e) {
        next(e);
      }
    }
  );

  router.get("/uploads", (req, res) => {
    const rows = db.prepare("SELECT * FROM pdf_uploads ORDER BY id DESC").all();
    res.json({ uploads: rows.map(summary) });
  });

  router.get("/uploads/:id", (req, res) => {
    const row = db.prepare("SELECT * FROM pdf_uploads WHERE id = ?").get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: "Upload not found" });
    const blob = readUploadBlob(row);
    res.json({
      id: Number(row.id),
      filename: row.filename,
      pageCount: Number(row.page_count),
      createdAt: row.created_at,
      ...blob,
      registeredCount: countRegistered(Number(row.id))
    });
  });

  /* Re-run extraction with different rules — no PDF re-render needed. */
  router.post("/uploads/:id/extract", (req, res) => {
    const row = db.prepare("SELECT * FROM pdf_uploads WHERE id = ?").get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: "Upload not found" });
    const blob = readUploadBlob(row);

    let rules = req.body?.rules;
    if (rules) {
      const err = validateRules(rules);
      if (err) return res.status(400).json({ error: err });
      rules = {
        defaultEvent: rules.defaultEvent || "",
        blockGapPx: Number(rules.blockGapPx) || 0,
        payloadFormat: rules.payloadFormat || "AQURAM|{number}|{id}",
        fieldRules: rules.fieldRules || []
      };
    } else {
      rules = blob.rules || {};
    }

    const result = extractTickets({ pages: blob.pages }, rules);
    const updated = { ...blob, tickets: result.tickets, stats: result.stats, unmatchedQrs: result.unmatchedQrs, rules };
    db.prepare("UPDATE pdf_uploads SET pages_json = ? WHERE id = ?").run(
      JSON.stringify(updated),
      Number(row.id)
    );
    audit(db, "pdf_reextract", `id=${row.id} tickets=${result.tickets.length}`, req.admin.id, req.ip);

    res.json({
      id: Number(row.id),
      tickets: result.tickets,
      stats: result.stats,
      unmatchedQrs: result.unmatchedQrs,
      rules
    });
  });

  /* ---------------- confirm registration ---------------- */

  router.post("/uploads/:id/register", (req, res) => {
    const uploadId = Number(req.params.id);
    const upload = db.prepare("SELECT * FROM pdf_uploads WHERE id = ?").get(uploadId);
    if (!upload) return res.status(404).json({ error: "Upload not found" });

    const body = req.body || {};
    const rowsIn = Array.isArray(body.tickets) ? body.tickets : [];
    if (rowsIn.length === 0) return res.status(400).json({ error: "No tickets to register" });

    /* ---- resolve target event ---- */
    let eventId = body.eventId ? Number(body.eventId) : null;
    let eventName = String(body.eventName || "").trim();
    if (!eventName) {
      const withEvent = rowsIn.find((t) => t.include !== false && t.event_name);
      eventName = withEvent ? String(withEvent.event_name).trim() : "";
    }

    if (!eventId && eventName) {
      const existing = db.prepare("SELECT id FROM events WHERE name = ?").get(eventName);
      if (existing) eventId = Number(existing.id);
    }
    if (!eventId && !eventName) {
      return res.status(400).json({ error: "Event name is required to register tickets" });
    }

    let registered = 0;
    let skipped = 0;
    const warnings = [];

    try {
      withTransaction(db, () => {
        if (!eventId) {
          const info = db
            .prepare("INSERT INTO events (name, created_at) VALUES (?, ?)")
            .run(eventName, nowIso());
          eventId = Number(info.lastInsertRowid);
        }
        const event = db.prepare("SELECT name FROM events WHERE id = ?").get(eventId);
        eventName = event.name;

        const insert = db.prepare(
          `INSERT INTO tickets
             (event_id, source_upload_id, ticket_number, ticket_id, qr_payload,
              category, holder_name, registered_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );

        for (const t of rowsIn) {
          if (t.include === false) {
            skipped++;
            continue;
          }
          const number = String(t.ticket_number || "").trim();
          const tid = String(t.ticket_id || "").trim();
          const payload = String(t.qr_payload || "").trim();
          if (!number && !tid && !payload) {
            skipped++;
            continue;
          }
          const info = insert.run(
            eventId,
            uploadId,
            number,
            tid,
            payload,
            String(t.category || "").trim(),
            String(t.holder_name || "").trim(),
            nowIso()
          );
          registered++;
          void info;
        }

        /* duplicate detection against the whole registry */
        const dups = db
          .prepare(
            `SELECT ticket_number, ticket_id, qr_payload, COUNT(*) AS n
               FROM tickets WHERE event_id = ?
              GROUP BY 1, 2, 3 HAVING COUNT(*) > 1`
          )
          .all(eventId);
        for (const d of dups) {
          if (d.ticket_number) warnings.push(`Ticket number ${d.ticket_number} appears ${d.n} times`);
          else if (d.ticket_id) warnings.push(`Ticket ID ${d.ticket_id} appears ${d.n} times`);
          else if (d.qr_payload) warnings.push(`A QR payload appears ${d.n} times`);
        }
      });
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }

    audit(db, "register_tickets", `upload=${uploadId} event=${eventName} registered=${registered} skipped=${skipped}`, req.admin.id, req.ip);

    res.status(201).json({ eventId, eventName, registered, skipped, warnings });
  });

  return router;
}
