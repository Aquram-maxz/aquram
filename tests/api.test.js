/* ============================================================
   HTTP tests — in-process server on a temp DB & temp data dir.
   Covers the split-host contract: bearer auth, CORS, uploads,
   registration, atomic scans, history and authenticated CSV.
   ============================================================ */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 4391;
const ORIGIN = "https://demo-site.netlify.app";

let server;
let base;
let tmpDir;
let token;
let uploadId;
let eventId;
let firstPayload;
let dbHandle;

function req(pathname, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.json !== undefined) {
    headers["content-type"] = "application/json";
    opts.body = JSON.stringify(opts.json);
  }
  if (token && !headers.authorization && !opts.noAuth) headers.authorization = `Bearer ${token}`;
  return fetch(base + pathname, { ...opts, headers });
}

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aquram-api-test-"));
  /* environment must be in place BEFORE config.js is imported */
  process.env.DB_PATH = path.join(tmpDir, "test.db");
  process.env.DATA_DIR = path.join(tmpDir, "data");
  process.env.AQURAM_ADMIN_USER = "admin";
  process.env.AQURAM_ADMIN_PASSWORD = "test-pass-123";
  process.env.ALLOWED_ORIGINS = ORIGIN;

  const { openDatabase } = await import("../server/db.js");
  const { createApp } = await import("../server/app.js");
  const db = openDatabase(process.env.DB_PATH);
  dbHandle = db;
  const app = createApp(db);
  server = app.listen(PORT);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${PORT}`;
});

after(async () => {
  try {
    dbHandle?.close();
  } catch {
    /* already closed */
  }
  await Promise.race([
    new Promise((resolve) => (server ? server.close(resolve) : resolve())),
    new Promise((resolve) => setTimeout(resolve, 2000))
  ]);
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    /* Windows may still hold a file handle briefly — temp dir is disposable */
  }
});

test("health endpoint is public", async () => {
  const res = await req("/api/health", { noAuth: true });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).name, "AQURAM");
});

test("protected routes reject missing auth with 401", async () => {
  const res = await req("/api/scans", { noAuth: true });
  assert.equal(res.status, 401);
});

test("login with wrong password → 401", async () => {
  const res = await req("/api/auth/login", {
    method: "POST",
    json: { username: "admin", password: "wrong" },
    noAuth: true
  });
  assert.equal(res.status, 401);
});

test("login returns a bearer token", async () => {
  const res = await req("/api/auth/login", {
    method: "POST",
    json: { username: "admin", password: "test-pass-123" },
    noAuth: true
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.token, "token present");
  assert.equal(body.admin.username, "admin");
  token = body.token;
});

test("bearer token authenticates /api/auth/me", async () => {
  const res = await req("/api/auth/me");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).admin.username, "admin");
});

test("garbage bearer token is rejected", async () => {
  const res = await req("/api/auth/me", {
    headers: { authorization: "Bearer not-a-real-token" },
    noAuth: true
  });
  assert.equal(res.status, 401);
});

test("CORS preflight from allowed origin echoes the origin", async () => {
  const res = await req("/api/scans", {
    method: "OPTIONS",
    headers: {
      origin: ORIGIN,
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization"
    },
    noAuth: true
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), ORIGIN);
  assert.match(res.headers.get("access-control-allow-headers") || "", /authorization/i);
});

test("CORS preflight from unknown origin gets no allow header", async () => {
  const res = await req("/api/scans", {
    method: "OPTIONS",
    headers: { origin: "https://evil.example.com", "access-control-request-method": "GET" },
    noAuth: true
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), null);
});

test("non-PDF upload is rejected with 400", async () => {
  const res = await req("/api/uploads", {
    method: "POST",
    headers: { "content-type": "application/pdf", "x-filename": "fake.pdf" },
    body: Buffer.from("this is not a pdf at all")
  });
  assert.equal(res.status, 400);
});

test("empty registration is rejected", async () => {
  const res = await req("/api/uploads/9999/register", { method: "POST", json: { tickets: [] } });
  assert.equal(res.status, 404);
  const res2 = await req("/api/uploads/9999/register", {
    method: "POST",
    json: { tickets: [{ ticket_number: "X" }] }
  });
  assert.equal(res2.status, 404);
});

test("PDF upload → extract 6 tickets", async () => {
  const pdfPath = path.join(process.cwd(), "fixtures", "tickets-basic.pdf");
  assert.ok(fs.existsSync(pdfPath), "run `npm run fixtures` first");
  const res = await req("/api/uploads", {
    method: "POST",
    headers: { "content-type": "application/pdf", "x-filename": "tickets-basic.pdf" },
    body: fs.readFileSync(pdfPath)
  });
  assert.equal(res.status, 201, await res.clone().text());
  const body = await res.json();
  assert.equal(body.tickets.length, 6, `extracted ${body.tickets.length}`);
  assert.equal(body.pageCount > 0, true);
  uploadId = body.id;
  firstPayload = body.tickets.find((t) => t.qr_payload).qr_payload;
  assert.ok(firstPayload);
});

test("register tickets creates an event", async () => {
  const detail = await req(`/api/uploads/${uploadId}`);
  const tickets = (await detail.json()).tickets.map((t) => ({
    ticket_number: t.ticket_number,
    ticket_id: t.ticket_id,
    qr_payload: t.qr_payload,
    category: t.category || "GA",
    holder_name: t.holder_name || ""
  }));
  const res = await req(`/api/uploads/${uploadId}/register`, {
    method: "POST",
    json: { tickets, eventName: "API Test Night" }
  });
  assert.equal(res.status, 201, await res.clone().text());
  const body = await res.json();
  assert.equal(body.registered, 6);
  eventId = body.eventId;
  assert.ok(eventId);
});

test("first scan of registered ticket → valid, SCAN 0001", async () => {
  const res = await req("/api/scans", {
    method: "POST",
    json: { payload: firstPayload, eventId, station: "API-TEST" }
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.result, "valid");
  assert.equal(body.scanNumber, "SCAN 0001");
});

test("second scan → duplicate, original preserved, SCAN 0002", async () => {
  const res = await req("/api/scans", {
    method: "POST",
    json: { payload: firstPayload, eventId, station: "OTHER-GATE" }
  });
  const body = await res.json();
  assert.equal(body.result, "duplicate");
  assert.equal(body.scanNumber, "SCAN 0002");
  assert.equal(body.previousScan.seq, 1);
});

test("history: newest first, totals per outcome", async () => {
  const res = await req(`/api/scans?eventId=${eventId}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.scans.length, 2);
  assert.equal(body.scans[0].scanNumber, "SCAN 0002");
  assert.equal(body.totals.valid, 1);
  assert.equal(body.totals.duplicate, 1);
  assert.match(body.scans[0].scanNumber, /^SCAN \d{4}$/);
});

test("history filter by result", async () => {
  const res = await req(`/api/scans?eventId=${eventId}&result=duplicate`);
  const body = await res.json();
  assert.equal(body.scans.length, 1);
  assert.equal(body.scans[0].result, "duplicate");
});

test("history for unknown event returns an empty list", async () => {
  const res = await req("/api/scans?eventId=999999");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).scans.length, 0);
});

test("dashboard reflects the event", async () => {
  const res = await req(`/api/dashboard?eventId=${eventId}`);
  const body = await res.json();
  assert.equal(body.registeredTickets, 6);
  assert.equal(body.unusedTickets, 5);
  assert.equal(body.scans.valid, 1);
  assert.equal(body.scans.duplicate, 1);
});

test("CSV reports export with auth", async () => {
  for (const name of ["scans", "tickets", "duplicates", "unused", "entries"]) {
    const res = await req(`/api/reports/${name}.csv?eventId=${eventId}`);
    assert.equal(res.status, 200, name);
    const text = await res.text();
    assert.ok(text.length > 10, `${name} csv non-empty`);
    assert.match(res.headers.get("content-type") || "", /csv/, name);
  }
  const scans = await req(`/api/reports/scans.csv?eventId=${eventId}`);
  const text = await scans.text();
  assert.match(text, /SCAN 0001/);
});

test("CSV export requires auth", async () => {
  const res = await req(`/api/reports/scans.csv?eventId=${eventId}`, { noAuth: true });
  assert.equal(res.status, 401);
});

test("audit trail recorded login and actions", async () => {
  const res = await req("/api/audit");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.audit.length >= 4, `got ${body.audit.length}`);
  assert.ok(body.audit.some((a) => a.action === "login"));
});
