/* ============================================================
   Unit tests — verification engine (the core guarantee)
   ============================================================ */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { openDatabase, nowIso } from "../server/db.js";
import { verifyScan, RESULTS } from "../server/services/verify.js";

const P1 = "AQURAM|TKT-1001|aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const P2 = "AQURAM|TKT-1002|11111111-2222-4333-8444-555555555555";

let db;
let eventId;

beforeEach(() => {
  db = openDatabase(":memory:");
  const ev = db.prepare("INSERT INTO events (name, created_at) VALUES (?, ?)").run("Test Night", nowIso());
  eventId = Number(ev.lastInsertRowid);
  const ins = db.prepare(
    `INSERT INTO tickets (event_id, ticket_number, ticket_id, qr_payload, category, holder_name, registered_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  ins.run(eventId, "TKT-1001", "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", P1, "VIP", "Alice", nowIso());
  ins.run(eventId, "TKT-1002", "11111111-2222-4333-8444-555555555555", P2, "GA", "Bob", nowIso());
});

test("registered first use → valid, SCAN 0001", () => {
  const out = verifyScan(db, { payload: P1, eventId, station: "G1" });
  assert.equal(out.result, RESULTS.VALID);
  assert.equal(out.scanNumber, "SCAN 0001");
  const t = db.prepare("SELECT scan_status, first_scan_at FROM tickets WHERE ticket_number = 'TKT-1001'").get();
  assert.equal(t.scan_status, "scanned");
  assert.ok(t.first_scan_at);
});

test("second presentation → duplicate, original scan untouched, SCAN 0002", () => {
  verifyScan(db, { payload: P1, eventId, station: "G1" });
  const first = db.prepare("SELECT * FROM scans WHERE seq = 1").get();

  const out = verifyScan(db, { payload: P1, eventId, station: "G2" });
  assert.equal(out.result, RESULTS.DUPLICATE);
  assert.equal(out.scanNumber, "SCAN 0002");
  assert.equal(out.previousScan.seq, 1);

  /* the original successful scan must still exist, unchanged */
  const after = db.prepare("SELECT * FROM scans WHERE seq = 1").get();
  assert.equal(after.result, RESULTS.VALID);
  assert.equal(after.scanned_at, first.scanned_at);
  /* only ONE valid scan exists for this ticket */
  const valids = db
    .prepare("SELECT COUNT(*) AS n FROM scans WHERE result = 'valid' AND ticket_ref IS NOT NULL")
    .get();
  assert.equal(Number(valids.n), 1);
});

test("sequential numbers increment across mixed outcomes", () => {
  assert.equal(verifyScan(db, { payload: P1, eventId }).seq, 1);
  assert.equal(verifyScan(db, { payload: P1, eventId }).seq, 2);
  assert.equal(verifyScan(db, { payload: "nope", eventId }).seq, 3);
  assert.equal(verifyScan(db, { payload: P2, eventId }).seq, 4);
  const rows = db.prepare("SELECT seq FROM scans ORDER BY seq").all();
  assert.deepEqual(rows.map((r) => r.seq), [1, 2, 3, 4]);
});

test("unknown payload → unregistered and recorded", () => {
  const out = verifyScan(db, { payload: "AQURAM|TKT-9999|00000000-0000-4000-8000-000000000000", eventId });
  assert.equal(out.result, RESULTS.UNREGISTERED);
  const row = db.prepare("SELECT * FROM scans WHERE seq = 1").get();
  assert.equal(row.result, RESULTS.UNREGISTERED);
  assert.equal(row.ticket_ref, null);
});

test("appended/tampered payload containing registered id → suspicious", () => {
  const out = verifyScan(db, { payload: `${P1}|TAMPERED`, eventId });
  assert.equal(out.result, RESULTS.SUSPICIOUS);
  assert.equal(out.reason, "identifier_payload_mismatch");
});

test("registered number with foreign id → suspicious", () => {
  const out = verifyScan(db, { payload: "AQURAM|TKT-1001|ffffffff-0000-4000-8000-000000000000", eventId });
  assert.equal(out.result, RESULTS.SUSPICIOUS);
});

test("same payload registered twice → suspicious conflicting registration", () => {
  db.prepare(
    `INSERT INTO tickets (event_id, ticket_number, ticket_id, qr_payload, registered_at)
     VALUES (?, 'TKT-1001', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', ?, ?)`
  ).run(eventId, P1, nowIso());

  const out = verifyScan(db, { payload: P1, eventId });
  assert.equal(out.result, RESULTS.SUSPICIOUS);
  assert.equal(out.reason, "conflicting_registration");
});

test("empty payload and unknown event are rejected", () => {
  assert.throws(() => verifyScan(db, { payload: "", eventId }), /Empty QR payload/);
  assert.throws(() => verifyScan(db, { payload: P1, eventId: 999 }), /Unknown event/);
});

test("every attempt is recorded, including suspicious ones", () => {
  verifyScan(db, { payload: P1, eventId });
  verifyScan(db, { payload: `${P1}|X`, eventId });
  verifyScan(db, { payload: "garbage", eventId });
  const n = db.prepare("SELECT COUNT(*) AS n FROM scans").get();
  assert.equal(Number(n.n), 3);
});
