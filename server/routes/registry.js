/* ============================================================
   AQURAM — events, ticket registry, audit trail
   ============================================================ */
import { Router } from "express";
import { nowIso } from "../db.js";
import { audit } from "../services/auth.js";

export default function registryRoutes(db) {
  const router = Router();

  /* ---------------- events ---------------- */

  router.get("/events", (req, res) => {
    const rows = db
      .prepare(
        `SELECT e.id, e.name, e.created_at,
                (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id) AS tickets,
                (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.scan_status = 'scanned') AS scanned,
                (SELECT COUNT(*) FROM scans s WHERE s.event_id = e.id) AS scans
           FROM events e ORDER BY e.id DESC`
      )
      .all()
      .map((r) => ({
        id: Number(r.id),
        name: r.name,
        createdAt: r.created_at,
        tickets: Number(r.tickets),
        scanned: Number(r.scanned),
        scans: Number(r.scans)
      }));
    res.json({ events: rows });
  });

  router.post("/events", (req, res) => {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "Event name is required" });
    const existing = db.prepare("SELECT id FROM events WHERE name = ?").get(name);
    if (existing) return res.status(200).json({ id: Number(existing.id), name, existing: true });
    try {
      const info = db
        .prepare("INSERT INTO events (name, created_at) VALUES (?, ?)")
        .run(name, nowIso());
      audit(db, "event_create", `name=${name}`, req.admin.id, req.ip);
      res.status(201).json({ id: Number(info.lastInsertRowid), name });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  /* ---------------- ticket registry (searchable) ---------------- */

  router.get("/tickets", (req, res) => {
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const q = String(req.query.q || "").trim();
    const status = String(req.query.status || "").trim();

    const where = [];
    const params = [];
    if (eventId) {
      where.push("t.event_id = ?");
      params.push(eventId);
    }
    if (q) {
      const like = `%${q.replace(/[%_]/g, (m) => "\\" + m)}%`;
      where.push(
        "(t.ticket_number LIKE ? ESCAPE '\\' OR t.ticket_id LIKE ? ESCAPE '\\' OR t.holder_name LIKE ? ESCAPE '\\' OR t.category LIKE ? ESCAPE '\\' OR t.qr_payload LIKE ? ESCAPE '\\')"
      );
      params.push(like, like, like, like, like);
    }
    if (status === "scanned" || status === "unscanned") {
      where.push("t.scan_status = ?");
      params.push(status);
    }
    const sql = `
      SELECT t.*, e.name AS event_name
        FROM tickets t JOIN events e ON e.id = t.event_id
       ${where.length ? "WHERE " + where.join(" AND ") : ""}
       ORDER BY t.id ASC
       LIMIT ${Math.min(2000, Number(req.query.limit) || 2000)}`;
    const rows = db.prepare(sql).all(...params);

    const counts = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN scan_status = 'scanned' THEN 1 ELSE 0 END) AS scanned
           FROM tickets t ${where.length ? "WHERE " + where.join(" AND ") : ""}`
      )
      .get(...params);

    res.json({
      tickets: rows.map((r) => ({
        id: Number(r.id),
        eventId: Number(r.event_id),
        eventName: r.event_name,
        ticket_number: r.ticket_number,
        ticket_id: r.ticket_id,
        qr_payload: r.qr_payload,
        category: r.category,
        holder_name: r.holder_name,
        registered_at: r.registered_at,
        scan_status: r.scan_status,
        first_scan_at: r.first_scan_at,
        last_scan_at: r.last_scan_at,
        source_upload_id: r.source_upload_id
      })),
      counts: {
        total: Number(counts.total || 0),
        scanned: Number(counts.scanned || 0),
        unscanned: Number(counts.total || 0) - Number(counts.scanned || 0)
      }
    });
  });

  router.get("/tickets/:id", (req, res) => {
    const r = db
      .prepare(
        `SELECT t.*, e.name AS event_name FROM tickets t
           JOIN events e ON e.id = t.event_id WHERE t.id = ?`
      )
      .get(Number(req.params.id));
    if (!r) return res.status(404).json({ error: "Ticket not found" });
    const scans = db
      .prepare("SELECT seq, result, scanned_at, station FROM scans WHERE ticket_ref = ? ORDER BY seq")
      .all(Number(r.id))
      .map((s) => ({ seq: Number(s.seq), result: s.result, scannedAt: s.scanned_at, station: s.station }));
    res.json({
      ticket: {
        id: Number(r.id),
        eventId: Number(r.event_id),
        eventName: r.event_name,
        ticket_number: r.ticket_number,
        ticket_id: r.ticket_id,
        qr_payload: r.qr_payload,
        category: r.category,
        holder_name: r.holder_name,
        registered_at: r.registered_at,
        scan_status: r.scan_status,
        first_scan_at: r.first_scan_at,
        last_scan_at: r.last_scan_at
      },
      scans
    });
  });

  /* ---------------- audit trail ---------------- */

  router.get("/audit", (req, res) => {
    const limit = Math.min(500, Number(req.query.limit) || 100);
    const rows = db
      .prepare(
        `SELECT a.id, a.action, a.detail, a.ip, a.created_at, d.username
           FROM audit_log a LEFT JOIN admins d ON d.id = a.admin_id
          ORDER BY a.id DESC LIMIT ?`
      )
      .all(limit)
      .map((r) => ({
        id: Number(r.id),
        action: r.action,
        detail: r.detail,
        ip: r.ip,
        at: r.created_at,
        admin: r.username || ""
      }));
    res.json({ audit: rows });
  });

  return router;
}
