/* ============================================================
   AQURAM — end-to-end API smoke test (stages 2-7 backend)
   Usage: node tools/smoke-api.mjs   (server must be running)
   ============================================================ */
import fs from "node:fs";

const BASE = process.env.BASE || "http://localhost:4310";
let cookie = "";
let failures = 0;
let passed = 0;

function check(label, cond, extra = "") {
  if (cond) {
    passed++;
    console.log(`  ok  ${label}`);
  } else {
    failures++;
    console.log(`FAIL  ${label} ${extra}`);
  }
}

async function api(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { ...(opts.headers || {}), ...(cookie ? { cookie } : {}) }
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  let body = null;
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("json")) body = await res.json();
  else body = await res.text();
  return { status: res.status, body, headers: res.headers };
}

console.log("== auth ==");
let r = await api("/api/health");
check("health", r.status === 200 && r.body.ok);

r = await api("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ username: "admin", password: "wrong-password" })
});
check("bad login rejected", r.status === 401);

r = await api("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ username: "admin", password: "aquram2026" })
});
check("login ok", r.status === 200 && r.body.admin?.username === "admin");

r = await api("/api/auth/me");
check("session works", r.status === 200 && r.body.admin?.username === "admin");

/* unauthenticated access must fail */
{
  const res = await fetch(BASE + "/api/tickets");
  check("registry protected", res.status === 401);
}

console.log("== stage 2: upload + extract ==");
const pdf = fs.readFileSync("fixtures/tickets-basic.pdf");
r = await api("/api/uploads", {
  method: "POST",
  headers: { "content-type": "application/pdf", "x-filename": "tickets-basic.pdf" },
  body: pdf
});
check("upload basic.pdf", r.status === 201, JSON.stringify(r.body).slice(0, 300));
check("6 tickets extracted", r.body.tickets?.length === 6, `got ${r.body.tickets?.length}`);
check(
  "all fields present",
  r.body.tickets?.every((t) => t.ticket_number && t.ticket_id && t.qr_payload && t.category && t.holder_name && t.event_name) === true
);
const uploadId = r.body.id;

/* invalid file rejected */
r = await api("/api/uploads", {
  method: "POST",
  headers: { "content-type": "application/pdf" },
  body: Buffer.from("this is not a pdf at all")
});
check("non-PDF rejected", r.status === 400);

/* unauthenticated upload blocked */
{
  const res = await fetch(BASE + "/api/uploads", {
    method: "POST",
    headers: { "content-type": "application/pdf" },
    body: pdf
  });
  check("upload protected", res.status === 401);
}

console.log("== stage 3: registration ==");
r = await api(`/api/uploads/${uploadId}/register`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ tickets: [] })
});
check("empty register rejected", r.status === 400);

/* fetch stored extraction, register it */
const stored = await api(`/api/uploads/${uploadId}`);
r = await api(`/api/uploads/${uploadId}/register`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ tickets: stored.body.tickets, eventName: "Aurora Festival 2026" })
});
check("register 6", r.status === 201 && r.body.registered === 6, JSON.stringify(r.body));
const eventId = r.body.eventId;

r = await api("/api/tickets?eventId=" + eventId);
check("registry lists 6", r.body.counts?.total === 6, JSON.stringify(r.body.counts));

r = await api("/api/tickets?eventId=" + eventId + "&q=VIP");
check("search VIP finds 2", r.body.counts?.total === 2, `got ${r.body.counts?.total}`);

r = await api("/api/tickets?eventId=" + eventId + "&q=amara");
check("search holder finds 1", r.body.counts?.total === 1);

r = await api("/api/events");
check("events listed", r.body.events?.some((e) => e.id === eventId && e.tickets === 6));

console.log("== stages 4+5: verification ==");
async function scan(payload) {
  const res = await api("/api/scans", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload, eventId, station: "GATE-1" })
  });
  return res.body;
}

const p1 = "AQURAM|TKT-1001|8f14e45f-1c2d-4e5a-9b7c-0d1e2f3a4b5c";
const p2 = "AQURAM|TKT-1002|2b7d1c93-5a4f-4c21-8e6a-77c9d0b1e2f4";
const pUnknown = "AQURAM|TKT-9999|00000000-0000-4000-8000-000000000000";
const pAltered = p1 + "|TAMPERED";

let s = await scan(p1);
check("valid scan", s.result === "valid", JSON.stringify(s));
check("SCAN 0001", s.scanNumber === "SCAN 0001", s.scanNumber);
check("valid message", /VERIFIED/.test(s.message || ""));

s = await scan(p1);
check("second scan = duplicate", s.result === "duplicate", JSON.stringify(s));
check("SCAN 0002", s.scanNumber === "SCAN 0002", s.scanNumber);
check("original preserved", s.previousScan?.seq === 1, JSON.stringify(s.previousScan));
check("duplicate message", /DUPLICATE/.test(s.message || ""));

s = await scan(pUnknown);
check("unknown = unregistered", s.result === "unregistered", JSON.stringify(s));
check("SCAN 0003", s.scanNumber === "SCAN 0003", s.scanNumber);

s = await scan(pAltered);
check("altered = suspicious", s.result === "suspicious", JSON.stringify(s));
check("SCAN 0004", s.scanNumber === "SCAN 0004", s.scanNumber);

/* payload with registered number but foreign id */
s = await scan("AQURAM|TKT-1003|ffffffff-0000-0000-0000-000000000000");
check("mismatched id = suspicious", s.result === "suspicious", JSON.stringify(s));

/* original first scan time must be intact */
{
  const t = await api("/api/tickets/" + (await api(`/api/tickets?eventId=${eventId}&q=TKT-1001`)).body.tickets[0].id);
  const scans = t.body.scans;
  /* valid + duplicate + altered-payload attempt all link to this ticket */
  check(
    "ticket scan history keeps every attempt, exactly one valid",
    scans.length === 3 && scans.filter((x) => x.result === "valid").length === 1 && scans[0].result === "valid",
    JSON.stringify(scans)
  );
}

console.log("== stage 6: scan history ==");
r = await api(`/api/scans?eventId=${eventId}`);
check("5 recorded attempts", r.body.totals?.total === 5, JSON.stringify(r.body.totals));
check("totals breakdown", r.body.totals?.valid === 1 && r.body.totals?.duplicate === 1 && r.body.totals?.unregistered === 1 && r.body.totals?.suspicious === 2, JSON.stringify(r.body.totals));
check("newest first", r.body.scans?.[0]?.scanNumber === "SCAN 0005", r.body.scans?.[0]?.scanNumber);
check("sequence numbers present", r.body.scans?.every((x) => /^SCAN \d{4}$/.test(x.scanNumber)));

r = await api(`/api/scans?eventId=${eventId}&result=duplicate`);
check("filter by duplicate", r.body.scans?.length === 1 && r.body.scans[0].result === "duplicate");

console.log("== stage 7: dashboard + reports ==");
r = await api(`/api/dashboard?eventId=${eventId}`);
check("dashboard registered", r.body.registeredTickets === 6, JSON.stringify(r.body));
check("dashboard unused", r.body.unusedTickets === 5, `got ${r.body.unusedTickets}`);
check("dashboard scans", r.body.scans?.total === 5 && r.body.scans?.valid === 1);

for (const name of ["scans", "tickets", "duplicates", "unused", "entries"]) {
  const res = await fetch(`${BASE}/api/reports/${name}.csv?eventId=${eventId}`, { headers: { cookie } });
  const text = await res.text();
  check(
    `csv ${name}`,
    res.status === 200 && (text.includes("scan_number") || text.includes("ticket_number")),
    `${res.status} ${text.slice(0, 80)}`
  );
}

console.log("== conflict upload (fraud case) ==");
const conflictPdf = fs.readFileSync("fixtures/tickets-conflict.pdf");
r = await api("/api/uploads", {
  method: "POST",
  headers: { "content-type": "application/pdf" },
  body: conflictPdf
});
const conflictId = r.body.id;
r = await api(`/api/uploads/${conflictId}/register`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ eventId, tickets: (await api(`/api/uploads/${conflictId}`)).body.tickets })
});
check("conflict registered", r.status === 201 && r.body.registered === 1, JSON.stringify(r.body));
check("duplicate warning surfaced", r.body.warnings?.some((w) => /appears 2 times/.test(w)), JSON.stringify(r.body.warnings));

s = await scan(p1);
check("reissue scan = suspicious", s.result === "suspicious", JSON.stringify(s));
check("conflicting registration reason", s.reason === "conflicting_registration", s.reason);

console.log("== audit trail ==");
r = await api("/api/audit");
check("audit has entries", r.body.audit?.length >= 4, `got ${r.body.audit?.length}`);
check(
  "audit includes register + login",
  r.body.audit.some((a) => a.action === "register_tickets") && r.body.audit.some((a) => a.action === "login")
);

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
