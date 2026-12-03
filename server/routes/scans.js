/* ============================================================
   AQURAM — scanning, scan history & dashboard routes
   ============================================================ */
import { Router } from "express";
import { verifyScan, RESULTS } from "../services/verify.js";
import { audit } from "../services/auth.js";

export default function scanRoutes(db) {
  const router = Router();

  /* Resolve the event to operate on: explicit id, else the
     most recently used one with data. */
  function resolveEventId(req) {
    if (req.body?.eventId) return Number(req.body.eventId);
    if (req.query.eventId) return Number(req.query.eventId);
    const row = db.prepare("SELECT id FROM events ORDER BY id DESC LIMIT 1").get();
    return row ? Number(row.id) : null;
  }

  /* ---------------- verify one scan ---------------- */

  router.post("/scans", (req, res, next) => {
    try {
      const eventId = resolveEventId(req);
      if (!eventId) return res.status(400).json({ error: "No event exists yet — register tickets first" });
      const payload = req.body?.payload;
      if (payload === undefined || payload === null || payload === "") {
        return res.status(400).json({ error: "No QR payload received" });
      }
      const out = verifyScan(db, {
        payload,
        eventId,
        station: req.body?.station || ""
      });
      res.status(201).json(out);
    } catch (e) {
      next(e);
    }
  });

  /* ---------------- scan history ---------------- */

  router.get("/scans", (req, res) => {
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const result = String(req.query.result || "").trim();
    const limit = Math.min(500, Number(req.query.limit) || 100);
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const where = [];
    const params = [];
    if (eventId) {
      where.push("s.event_id = ?");
      params.push(eventId);
    }
    if (result && Object.values(RESULTS).includes(result)) {
      where.push("s.result = ?");
      params.push(result);
    }
    const whereSql = where.length ? "WHERE " + where.join(" AND ") : "";

    const rows = db
      .prepare(
        `SELECT s.*, e.name AS event_name, t.first_scan_at AS ticket_first_scan
           FROM scans s
           JOIN events e ON e.id = s.event_id
           LEFT JOIN tickets t ON t.id = s.ticket_ref
           ${whereSql}
          ORDER BY s.seq DESC, s.id DESC
          LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    /* totals per outcome on the current filter */
    const totals = { total: 0, valid: 0, duplicate: 0, unregistered: 0, suspicious: 0 };
    for (const r of db
      .prepare(`SELECT result, COUNT(*) AS n FROM scans s ${whereSql} GROUP BY result`)
      .all(...params)) {
      totals.total += Number(r.n);
      if (totals[r.result] !== undefined) totals[r.result] = Number(r.n);
    }

    res.json({
      scans: rows.map((r) => ({
        seq: Number(r.seq),
        scanNumber: `SCAN ${String(r.seq).padStart(4, "0")}`,
        eventId: Number(r.event_id),
        eventName: r.event_name,
        result: r.result,
        reason: r.reason,
        ticket_number: r.ticket_number,
        ticket_id: r.ticket_id_value,
        qr_payload: r.qr_payload,
        station: r.station,
        scannedAt: r.scanned_at,
        firstScanAt: r.ticket_first_scan || null
      })),
      totals,
      limit,
      offset
    });
  });

  /* ---------------- dashboard ---------------- */

  router.get("/dashboard", (req, res) => {
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const tParams = eventId ? [eventId] : [];
    const tWhere = eventId ? "WHERE event_id = ?" : "";

    const tickets = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN scan_status = 'scanned' THEN 1 ELSE 0 END) AS scanned
           FROM tickets ${tWhere}`
      )
      .get(...tParams);

    const scanRows = db
      .prepare(`SELECT result, COUNT(*) AS n FROM scans ${eventId ? "WHERE event_id = ?" : ""} GROUP BY result`)
      .all(...tParams);

    const totals = { total: 0, valid: 0, duplicate: 0, unregistered: 0, suspicious: 0 };
    for (const r of scanRows) {
      totals.total += Number(r.n);
      if (totals[r.result] !== undefined) totals[r.result] = Number(r.n);
    }

    const recent = db
      .prepare(
        `SELECT s.seq, s.result, s.ticket_number, s.scanned_at, e.name AS event_name
           FROM scans s JOIN events e ON e.id = s.event_id
           ${eventId ? "WHERE s.event_id = ?" : ""}
          ORDER BY s.id DESC LIMIT 5`
      )
      .all(...tParams)
      .map((r) => ({
        seq: Number(r.seq),
        scanNumber: `SCAN ${String(r.seq).padStart(4, "0")}`,
        result: r.result,
        ticket_number: r.ticket_number,
        scannedAt: r.scanned_at,
        eventName: r.event_name
      }));

    res.json({
      registeredTickets: Number(tickets.total || 0),
      unusedTickets: Number(tickets.total || 0) - Number(tickets.scanned || 0),
      usedTickets: Number(tickets.scanned || 0),
      scans: totals,
      recentScans: recent
    });
  });

  return router;
}
