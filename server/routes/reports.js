/* ============================================================
   AQURAM — CSV report exports
   ============================================================ */
import { Router } from "express";
import { audit } from "../services/auth.js";

function csvCell(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(headers, rows) {
  const lines = [headers.join(",")];
  for (const r of rows) lines.push(headers.map((h, i) => csvCell(r[i])).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n"; // BOM so Excel reads UTF-8
}

function sendCsv(res, filename, headers, rows) {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(toCsv(headers, rows));
}

export default function reportRoutes(db) {
  const router = Router();

  const stamp = () => new Date().toISOString().slice(0, 10);

  /* full scan history — every attempt, every outcome */
  router.get("/reports/scans.csv", (req, res) => {
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const rows = db
      .prepare(
        `SELECT s.seq, s.result, s.reason, s.ticket_number, s.ticket_id_value,
                s.qr_payload, s.station, s.scanned_at, e.name
           FROM scans s JOIN events e ON e.id = s.event_id
          ${eventId ? "WHERE s.event_id = ?" : ""}
          ORDER BY s.seq ASC`
      )
      .all(...(eventId ? [eventId] : []))
      .map((r) => [
        `SCAN ${String(r.seq).padStart(4, "0")}`,
        r.name,
        r.result,
        r.reason,
        r.ticket_number,
        r.ticket_id_value,
        r.qr_payload,
        r.station,
        r.scanned_at
      ]);
    audit(db, "export_scans", `rows=${rows.length}`, req.admin.id, req.ip);
    sendCsv(res, `aquram-scans-${stamp()}.csv`,
      ["scan_number", "event", "result", "reason", "ticket_number", "ticket_id", "qr_payload", "station", "scanned_at"],
      rows);
  });

  /* official registered ticket list */
  router.get("/reports/tickets.csv", (req, res) => {
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const rows = db
      .prepare(
        `SELECT t.ticket_number, t.ticket_id, t.qr_payload, t.category, t.holder_name,
                t.scan_status, t.first_scan_at, t.last_scan_at, t.registered_at, e.name
           FROM tickets t JOIN events e ON e.id = t.event_id
          ${eventId ? "WHERE t.event_id = ?" : ""}
          ORDER BY t.id ASC`
      )
      .all(...(eventId ? [eventId] : []))
      .map((r) => [
        r.name, r.ticket_number, r.ticket_id, r.qr_payload, r.category,
        r.holder_name, r.scan_status, r.first_scan_at, r.last_scan_at, r.registered_at
      ]);
    audit(db, "export_tickets", `rows=${rows.length}`, req.admin.id, req.ip);
    sendCsv(res, `aquram-tickets-${stamp()}.csv`,
      ["event", "ticket_number", "ticket_id", "qr_payload", "category", "holder",
        "scan_status", "first_scan_at", "last_scan_at", "registered_at"],
      rows);
  });

  /* duplicate / rejected attempts only */
  router.get("/reports/duplicates.csv", (req, res) => {
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const only = String(req.query.result || "duplicate,duplicate,suspicious,unregistered")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => ["valid", "duplicate", "unregistered", "suspicious"].includes(s));
    const list = [...new Set(only.length ? only : ["duplicate", "suspicious", "unregistered"])];
    const placeholders = list.map(() => "?").join(",");
    const params = [...(eventId ? [eventId] : []), ...list];
    const rows = db
      .prepare(
        `SELECT s.seq, s.result, s.reason, s.ticket_number, s.ticket_id_value,
                s.qr_payload, s.scanned_at, e.name
           FROM scans s JOIN events e ON e.id = s.event_id
          ${eventId ? "WHERE s.event_id = ? AND " : "WHERE "}${`s.result IN (${placeholders})`}
          ORDER BY s.seq ASC`
      )
      .all(...params)
      .map((r) => [
        `SCAN ${String(r.seq).padStart(4, "0")}`, r.name, r.result, r.reason,
        r.ticket_number, r.ticket_id_value, r.qr_payload, r.scanned_at
      ]);
    audit(db, "export_attempts", `rows=${rows.length}`, req.admin.id, req.ip);
    sendCsv(res, `aquram-attempts-${stamp()}.csv`,
      ["scan_number", "event", "result", "reason", "ticket_number", "ticket_id", "qr_payload", "scanned_at"],
      rows);
  });

  /* remaining unused (never scanned) tickets */
  router.get("/reports/unused.csv", (req, res) => {
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const rows = db
      .prepare(
        `SELECT t.ticket_number, t.ticket_id, t.category, t.holder_name, t.registered_at, e.name
           FROM tickets t JOIN events e ON e.id = t.event_id
          WHERE t.scan_status = 'unscanned' ${eventId ? "AND t.event_id = ?" : ""}
          ORDER BY t.id ASC`
      )
      .all(...(eventId ? [eventId] : []))
      .map((r) => [r.name, r.ticket_number, r.ticket_id, r.category, r.holder_name, r.registered_at]);
    audit(db, "export_unused", `rows=${rows.length}`, req.admin.id, req.ip);
    sendCsv(res, `aquram-unused-${stamp()}.csv`,
      ["event", "ticket_number", "ticket_id", "category", "holder", "registered_at"],
      rows);
  });

  /* event entry report — accepted admissions only */
  router.get("/reports/entries.csv", (req, res) => {
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const rows = db
      .prepare(
        `SELECT s.seq, s.ticket_number, s.ticket_id_value, t.category, t.holder_name,
                s.station, s.scanned_at, e.name
           FROM scans s
           JOIN events e ON e.id = s.event_id
           LEFT JOIN tickets t ON t.id = s.ticket_ref
          WHERE s.result = 'valid' ${eventId ? "AND s.event_id = ?" : ""}
          ORDER BY s.seq ASC`
      )
      .all(...(eventId ? [eventId] : []))
      .map((r) => [
        `SCAN ${String(r.seq).padStart(4, "0")}`, r.name, r.ticket_number,
        r.ticket_id_value, r.category, r.holder_name, r.station, r.scanned_at
      ]);
    audit(db, "export_entries", `rows=${rows.length}`, req.admin.id, req.ip);
    sendCsv(res, `aquram-entries-${stamp()}.csv`,
      ["scan_number", "event", "ticket_number", "ticket_id", "category", "holder", "station", "scanned_at"],
      rows);
  });

  return router;
}
