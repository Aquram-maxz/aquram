/* ============================================================
   AQURAM — ticket verification engine
   Every scan attempt:
     • gets a sequential scan number (SCAN 0001, 0002 …)
     • is checked against the OFFICIAL registry only
     • is recorded — including duplicates and unknowns
     • atomically flips a ticket to "scanned" exactly once

   Runs inside a BEGIN IMMEDIATE transaction, so two scanning
   stations can never both accept the same ticket, and an
   original successful scan is never overwritten.
   ============================================================ */
import { withTransaction, nowIso } from "../db.js";
import { parsePayload } from "./auto-extract.js";

export const RESULTS = {
  VALID: "valid",
  DUPLICATE: "duplicate",
  UNREGISTERED: "unregistered",
  SUSPICIOUS: "suspicious"
};

const MIN_ID_LEN = 6;
const MIN_NUMBER_LEN = 5;

function payloadTokens(payload) {
  return String(payload || "")
    .split(/[|;:,\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/** Allocate the next sequential scan number for an event. */
function nextSeq(db, eventId) {
  db.prepare(
    `INSERT INTO event_scan_counters (event_id, next_seq) VALUES (?, 2)
       ON CONFLICT(event_id) DO UPDATE SET next_seq = next_seq + 1`
  ).run(eventId);
  const row = db
    .prepare("SELECT next_seq FROM event_scan_counters WHERE event_id = ?")
    .get(eventId);
  /* next_seq has already been bumped: the value we own is one below. */
  return Number(row.next_seq) - 1;
}

function ticketView(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    ticket_number: row.ticket_number,
    ticket_id: row.ticket_id,
    event_name: row.event_name ?? "",
    category: row.category,
    holder_name: row.holder_name,
    scan_status: row.scan_status,
    first_scan_at: row.first_scan_at,
    last_scan_at: row.last_scan_at
  };
}

function findOriginalScan(db, ticketRow) {
  const row = db
    .prepare(
      `SELECT seq, scanned_at, station FROM scans
        WHERE event_id = ? AND ticket_ref = ? AND result = ?
        ORDER BY seq ASC LIMIT 1`
    )
    .get(ticketRow.event_id, ticketRow.id, RESULTS.VALID);
  if (!row) return null;
  return {
    seq: Number(row.seq),
    scanned_at: row.scanned_at,
    station: row.station
  };
}

/**
 * Verify one scanned QR payload against the registry.
 *
 * @param {object}   db
 * @param {object}   input { payload, eventId, station }
 * @returns {object} { seq, scanNumber, result, reason, message,
 *                     ticket, previousScan, scannedAt }
 */
export function verifyScan(db, input) {
  const payload = String(input.payload ?? "").trim();
  const eventId = Number(input.eventId);
  const station = String(input.station || "").slice(0, 60);

  if (!payload) {
    throw Object.assign(new Error("Empty QR payload"), { status: 400 });
  }
  const event = db.prepare("SELECT id, name FROM events WHERE id = ?").get(eventId);
  if (!event) {
    throw Object.assign(new Error("Unknown event"), { status: 400 });
  }

  return withTransaction(db, () => {
    const seq = nextSeq(db, eventId);
    const scannedAt = nowIso();
    const parsed = parsePayload(payload, "AQURAM|{number}|{id}") || null;

    let result;
    let reason;
    let ticketRow = null;
    let previousScan = null;

    /* ---- 1. exact payload match in the official registry ---- */
    const exact = db
      .prepare("SELECT * FROM tickets WHERE event_id = ? AND qr_payload = ?")
      .all(eventId, payload);

    if (exact.length > 1) {
      /* The same payload was registered more than once — the registry
         itself conflicts, so nobody can be trusted as valid. */
      result = RESULTS.SUSPICIOUS;
      reason = "conflicting_registration";
      ticketRow = exact[0];
    } else if (exact.length === 1) {
      ticketRow = exact[0];
      const numClash =
        parsed &&
        parsed.ticket_number &&
        ticketRow.ticket_number &&
        parsed.ticket_number !== ticketRow.ticket_number;
      const idClash =
        parsed && parsed.ticket_id && ticketRow.ticket_id && parsed.ticket_id !== ticketRow.ticket_id;

      if (numClash || idClash) {
        result = RESULTS.SUSPICIOUS;
        reason = "payload_field_mismatch";
      } else {
        /* Atomic claim: only flips "unscanned" -> "scanned". */
        const upd = db
          .prepare(
            `UPDATE tickets
                SET scan_status = 'scanned',
                    first_scan_at = COALESCE(first_scan_at, ?),
                    last_scan_at = ?
              WHERE id = ? AND scan_status = 'unscanned'`
          )
          .run(scannedAt, scannedAt, ticketRow.id);

        if (Number(upd.changes) === 1) {
          result = RESULTS.VALID;
          reason = "registered_first_use";
          ticketRow = db.prepare("SELECT * FROM tickets WHERE id = ?").get(ticketRow.id);
        } else {
          /* Already accepted earlier — never overwrite that record. */
          result = RESULTS.DUPLICATE;
          reason = "already_scanned";
          ticketRow = db.prepare("SELECT * FROM tickets WHERE id = ?").get(ticketRow.id);
          previousScan = findOriginalScan(db, ticketRow);
        }
      }
    } else {
      /* ---- 2. no exact match: compare identifiers ---- */
      const candidates = new Map();
      const addRows = (rows) => {
        for (const r of rows) candidates.set(Number(r.id), r);
      };

      if (parsed?.ticket_id && parsed.ticket_id.length >= MIN_ID_LEN) {
        addRows(
          db
            .prepare("SELECT * FROM tickets WHERE event_id = ? AND ticket_id = ?")
            .all(eventId, parsed.ticket_id)
        );
      }
      if (parsed?.ticket_number && parsed.ticket_number.length >= MIN_NUMBER_LEN) {
        addRows(
          db
            .prepare("SELECT * FROM tickets WHERE event_id = ? AND ticket_number = ?")
            .all(eventId, parsed.ticket_number)
        );
      }

      /* Token-bounded fallback for non-template payloads. */
      if (candidates.size === 0) {
        const tokens = payloadTokens(payload).filter(
          (t) => t.length >= MIN_ID_LEN && !/^aquram$/i.test(t)
        );
        if (tokens.length) {
          for (const t of tokens) {
            addRows(
              db
                .prepare("SELECT * FROM tickets WHERE event_id = ? AND ticket_id = ?")
                .all(eventId, t)
            );
            addRows(
              db
                .prepare("SELECT * FROM tickets WHERE event_id = ? AND ticket_number = ?")
                .all(eventId, t)
            );
          }
        }
      }

      if (candidates.size > 0) {
        /* Registered identifiers, but the QR payload itself is NOT the
           registered one → altered / mismatched / conflicting code. */
        result = RESULTS.SUSPICIOUS;
        reason = candidates.size > 1 ? "conflicting_identifiers" : "identifier_payload_mismatch";
        ticketRow = [...candidates.values()][0];
        if (ticketRow.scan_status === "scanned") {
          previousScan = findOriginalScan(db, ticketRow);
        }
      } else {
        result = RESULTS.UNREGISTERED;
        reason = "not_in_registry";
      }
    }

    /* ---- 3. record EVERY attempt with its sequential number ---- */
    db.prepare(
      `INSERT INTO scans
         (seq, event_id, ticket_ref, result, reason, ticket_number,
          ticket_id_value, qr_payload, station, scanned_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      seq,
      eventId,
      ticketRow ? ticketRow.id : null,
      result,
      reason,
      ticketRow ? ticketRow.ticket_number : extractNumberGuess(parsed, payload),
      ticketRow ? ticketRow.ticket_id : extractIdGuess(parsed, payload),
      payload,
      station,
      scannedAt
    );

    const message = humanMessage(result, reason, ticketRow, previousScan, seq);

    return {
      seq,
      scanNumber: `SCAN ${String(seq).padStart(4, "0")}`,
      result,
      reason,
      message,
      eventName: event.name,
      ticket: ticketRow ? { ...ticketView(ticketRow), event_name: event.name } : null,
      previousScan,
      scannedAt
    };
  });
}

function extractNumberGuess(parsed, payload) {
  if (parsed?.ticket_number) return parsed.ticket_number;
  const t = payloadTokens(payload).find((x) => x.length >= MIN_NUMBER_LEN);
  return t || "";
}

function extractIdGuess(parsed, payload) {
  if (parsed?.ticket_id) return parsed.ticket_id;
  const t = payloadTokens(payload).find((x) => x.length >= MIN_ID_LEN);
  return t || "";
}

function humanMessage(result, reason, ticketRow, previousScan, seq) {
  switch (result) {
    case RESULTS.VALID:
      return "TICKET VERIFIED — ACCESS APPROVED";
    case RESULTS.DUPLICATE: {
      const at = previousScan
        ? ` First accepted at ${previousScan.scanned_at} (SCAN ${String(previousScan.seq).padStart(4, "0")}).`
        : "";
      return `DUPLICATE TICKET — ALREADY SCANNED.${at}`;
    }
    case RESULTS.UNREGISTERED:
      return "TICKET NOT REGISTERED — ACCESS NOT APPROVED";
    case RESULTS.SUSPICIOUS:
    default:
      return "VERIFICATION WARNING — MANUAL INSPECTION REQUIRED";
  }
}
